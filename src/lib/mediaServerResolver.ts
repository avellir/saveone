import { existsSync } from "node:fs";
import path from "node:path";
import { getMediaBaseUrl, getSongById } from "@/data/catalog";
import preResolvedRaw from "@/data/preResolvedMedia.json";
import type { Song } from "@/types/game";

interface PreResolvedEntry {
  coverUrl: string | null;
  previewUrl: string | null;
  source?: "itunes" | "deezer";
}

const PRE_RESOLVED = preResolvedRaw as Record<string, PreResolvedEntry>;

export type MediaSource = "local" | "deezer" | "itunes" | "none";

export interface ResolvedSongMedia {
  songId: string;
  coverUrl: string | null;
  previewUrl: string | null;
  coverSource: MediaSource;
  previewSource: MediaSource;
  resolvedAt: number;
}

interface CacheEntry {
  data: ResolvedSongMedia;
  expiresAt: number;
}

const CACHE_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours (safe for signed Deezer URLs)
const MISS_TTL_MS = 15 * 60 * 1000; // 15 minutes for misses so transient blips recover
const FETCH_TIMEOUT_MS = 5000;

const mediaCache = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<ResolvedSongMedia>>();

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "e", ё: "e",
  ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h",
  ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e",
  ю: "yu", я: "ya",
};

function transliterate(input: string): string {
  let out = "";
  for (const ch of input.toLowerCase()) {
    out += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  return out;
}

function normalizeText(input: string): string {
  return transliterate(input)
    .replace(/\((?:feat|ft)\.?\s*[^)]+\)/gi, " ")
    .replace(/\b(?:feat|ft)\.?\b/gi, " ")
    .replace(/['’`"]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenize(input: string): string[] {
  return normalizeText(input)
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

const PENALTY_TERMS = [
  "karaoke",
  "instrumental",
  "tribute",
  "cover",
  "ringtone",
  "lullaby",
  "8d",
  "sped up",
  "slowed",
  "nightcore",
  "remix",
  "acoustic",
  "piano version",
  "made famous",
];

function scoreCandidate(
  song: Song,
  candTitle: string,
  candArtist: string,
  hasPreview: boolean
): number {
  const targetTitleNorm = normalizeText(song.title);
  const candTitleNorm = normalizeText(candTitle);
  const targetTitleTokens = tokenize(song.title);
  const candTitleTokens = tokenize(candTitle);

  const targetArtistTokens = tokenize(song.artist);
  const candArtistTokens = tokenize(candArtist);

  let score = 0;

  // Title matching
  if (candTitleNorm === targetTitleNorm) {
    score += 55;
  } else if (
    candTitleNorm.includes(targetTitleNorm) ||
    targetTitleNorm.includes(candTitleNorm)
  ) {
    score += 38;
  } else if (targetTitleTokens.length > 0) {
    const matched = targetTitleTokens.filter((t) =>
      candTitleTokens.some((ct) => ct === t || (t.length >= 4 && ct.startsWith(t)))
    );
    const ratio = matched.length / targetTitleTokens.length;
    score += Math.round(ratio * 42);
  }

  // Artist matching
  if (targetArtistTokens.length > 0 && candArtistTokens.length > 0) {
    const matched = targetArtistTokens.filter((t) =>
      candArtistTokens.some((ca) => ca === t || (t.length >= 4 && ca.includes(t)))
    );
    const ratio = matched.length / targetArtistTokens.length;
    score += Math.round(ratio * 40);
    if (matched.length === 0) {
      score -= 35;
    }
  }

  // Penalize karaoke/remix/cover versions unless the target song itself includes the word
  const lowerCand = `${candTitle} ${candArtist}`.toLowerCase();
  const lowerTarget = `${song.title} ${song.artist}`.toLowerCase();
  for (const bad of PENALTY_TERMS) {
    if (lowerCand.includes(bad) && !lowerTarget.includes(bad)) {
      score -= 30;
    }
  }

  if (hasPreview) {
    score += 10;
  }

  return score;
}

async function fetchJsonWithTimeout<T>(url: string): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface DeezerTrack {
  title?: string;
  preview?: string;
  artist?: { name?: string };
  album?: { cover_xl?: string; cover_big?: string; cover_medium?: string };
}

interface DeezerResponse {
  data?: DeezerTrack[];
  error?: { code?: number; message?: string };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchDeezerSearch(q: string): Promise<DeezerTrack[]> {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=8`;
  for (let attempt = 0; attempt < 3; attempt++) {
    const json = await fetchJsonWithTimeout<DeezerResponse>(url);
    if (json?.error?.code === 4) {
      // Deezer Quota limit exceeded — back off politely and retry
      await sleep(550 * (attempt + 1));
      continue;
    }
    return json?.data ?? [];
  }
  return [];
}

async function searchDeezer(
  song: Song
): Promise<{ coverUrl: string | null; previewUrl: string | null; score: number } | null> {
  const cleanArtist = song.artist.split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0].trim();
  const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const queries = Array.from(
    new Set([
      `${cleanArtist} ${cleanTitle}`,
      `${cleanTitle} ${cleanArtist}`,
      `${transliterate(cleanArtist)} ${transliterate(cleanTitle)}`,
    ])
  );

  let best: { coverUrl: string | null; previewUrl: string | null; score: number } | null = null;

  for (const q of queries) {
    const items = await fetchDeezerSearch(q);
    if (items.length === 0) continue;

    for (const item of items) {
      const title = item.title ?? "";
      const artist = item.artist?.name ?? "";
      const previewUrl = item.preview && item.preview.startsWith("http") ? item.preview : null;
      const coverUrl =
        item.album?.cover_big ||
        item.album?.cover_xl ||
        item.album?.cover_medium ||
        null;

      const score = scoreCandidate(song, title, artist, Boolean(previewUrl));
      if (!best || score > best.score) {
        best = { coverUrl, previewUrl, score };
      }
    }

    if (best && best.score >= 64 && best.previewUrl && best.coverUrl) {
      break;
    }
  }

  return best && best.score >= 34 ? best : null;
}

interface ItunesTrack {
  trackName?: string;
  artistName?: string;
  previewUrl?: string;
  artworkUrl100?: string;
}

interface ItunesResponse {
  results?: ItunesTrack[];
}

function upscaleItunesArtwork(url?: string): string | null {
  if (!url) return null;
  return url.replace(/\/\d+x\d+bb\./i, "/600x600bb.");
}

async function searchItunes(
  song: Song
): Promise<{ coverUrl: string | null; previewUrl: string | null; score: number } | null> {
  const cleanArtist = song.artist.split(/\b(?:feat\.?|ft\.?|&|и)\b/i)[0].trim();
  const term = `${cleanArtist} ${song.title}`;
  // Query UA first (broad CIS + Ukrainian catalog), then KZ if needed
  const storefronts = song.country === "KZ" ? ["KZ", "UA"] : ["UA", "KZ"];

  let best: { coverUrl: string | null; previewUrl: string | null; score: number } | null = null;

  for (const country of storefronts) {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
      term
    )}&media=music&entity=song&country=${country}&limit=8`;
    const json = await fetchJsonWithTimeout<ItunesResponse>(url);
    const items = json?.results;
    if (!items || items.length === 0) continue;

    for (const item of items) {
      const title = item.trackName ?? "";
      const artist = item.artistName ?? "";
      const previewUrl =
        item.previewUrl && item.previewUrl.startsWith("http")
          ? item.previewUrl
          : null;
      const coverUrl = upscaleItunesArtwork(item.artworkUrl100);

      const score = scoreCandidate(song, title, artist, Boolean(previewUrl));
      if (!best || score > best.score) {
        best = { coverUrl, previewUrl, score };
      }
    }

    if (best && best.score >= 70 && best.previewUrl && best.coverUrl) {
      break;
    }
  }

  return best && best.score >= 38 ? best : null;
}

function checkLocalMedia(songId: string): {
  localCoverUrl: string | null;
  localClipUrl: string | null;
} {
  const customBase = process.env.NEXT_PUBLIC_MEDIA_BASE_URL?.trim();
  // When using an external CDN base, check local public/ files only if no external base is set
  if (customBase) {
    return { localCoverUrl: null, localClipUrl: null };
  }

  const base = getMediaBaseUrl();
  const coverFs = path.join(process.cwd(), "public", "media", "covers", `${songId}.webp`);
  const clipFs = path.join(process.cwd(), "public", "media", "clips", `${songId}.mp3`);

  return {
    localCoverUrl: existsSync(coverFs) ? `${base}/covers/${songId}.webp` : null,
    localClipUrl: existsSync(clipFs) ? `${base}/clips/${songId}.mp3` : null,
  };
}

async function resolveSongInternal(song: Song): Promise<ResolvedSongMedia> {
  const { localCoverUrl, localClipUrl } = checkLocalMedia(song.id);

  // 1. Self-hosted local files always win
  if (localCoverUrl && localClipUrl) {
    return {
      songId: song.id,
      coverUrl: localCoverUrl,
      previewUrl: localClipUrl,
      coverSource: "local",
      previewSource: "local",
      resolvedAt: Date.now(),
    };
  }

  // 2. Permanent pre-resolved iTunes hook preview + cover manifest (0ms, zero rate limits)
  const manifestHit = PRE_RESOLVED[song.id];
  if (manifestHit?.previewUrl && (localCoverUrl || manifestHit.coverUrl)) {
    return {
      songId: song.id,
      coverUrl: localCoverUrl ?? manifestHit.coverUrl,
      previewUrl: localClipUrl ?? manifestHit.previewUrl,
      coverSource: localCoverUrl ? "local" : (manifestHit.source ?? "itunes"),
      previewSource: localClipUrl ? "local" : (manifestHit.source ?? "itunes"),
      resolvedAt: Date.now(),
    };
  }

  // 3. Live hybrid lookup: prefer iTunes (hook/chorus previews), fall back to Deezer (intro-skipped client-side)
  let itunes: { coverUrl: string | null; previewUrl: string | null; score: number } | null = null;
  if (!manifestHit?.previewUrl) {
    itunes = await searchItunes(song);
  }

  let deezer: { coverUrl: string | null; previewUrl: string | null; score: number } | null = null;
  const needPreviewFromDeezer = !localClipUrl && !manifestHit?.previewUrl && !itunes?.previewUrl;
  const needCoverFromDeezer = !localCoverUrl && !manifestHit?.coverUrl && !itunes?.coverUrl;

  if (needPreviewFromDeezer || needCoverFromDeezer) {
    deezer = await searchDeezer(song);
  }

  let previewUrl: string | null = localClipUrl ?? manifestHit?.previewUrl ?? null;
  let previewSource: MediaSource = localClipUrl
    ? "local"
    : manifestHit?.previewUrl
      ? (manifestHit.source ?? "itunes")
      : "none";

  if (!previewUrl) {
    if (itunes?.previewUrl) {
      previewUrl = itunes.previewUrl;
      previewSource = "itunes";
    } else if (deezer?.previewUrl) {
      previewUrl = deezer.previewUrl;
      previewSource = "deezer";
    }
  }

  let coverUrl: string | null = localCoverUrl ?? manifestHit?.coverUrl ?? null;
  let coverSource: MediaSource = localCoverUrl
    ? "local"
    : manifestHit?.coverUrl
      ? (manifestHit.source ?? "itunes")
      : "none";

  if (!coverUrl) {
    if (itunes?.coverUrl) {
      coverUrl = itunes.coverUrl;
      coverSource = "itunes";
    } else if (deezer?.coverUrl) {
      coverUrl = deezer.coverUrl;
      coverSource = "deezer";
    }
  }

  return {
    songId: song.id,
    coverUrl,
    previewUrl,
    coverSource,
    previewSource,
    resolvedAt: Date.now(),
  };
}

export async function resolveSongMedia(songId: string): Promise<ResolvedSongMedia | null> {
  const song = getSongById(songId);
  if (!song) return null;

  const now = Date.now();
  const cached = mediaCache.get(songId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const pending = inflight.get(songId);
  if (pending) {
    return pending;
  }

  const promise = resolveSongInternal(song)
    .then((data) => {
      const hasAny = Boolean(data.coverUrl || data.previewUrl);
      mediaCache.set(songId, {
        data,
        expiresAt: Date.now() + (hasAny ? CACHE_TTL_MS : MISS_TTL_MS),
      });
      return data;
    })
    .finally(() => {
      inflight.delete(songId);
    });

  inflight.set(songId, promise);
  return promise;
}

/**
 * Resolves a batch of song IDs with bounded concurrency to stay polite to
 * Deezer & iTunes rate limits while still loading a full 10-song year rapidly.
 */
export async function resolveSongsBatch(
  songIds: string[],
  concurrency = 4
): Promise<Record<string, ResolvedSongMedia>> {
  const uniqueIds = Array.from(new Set(songIds)).slice(0, 40);
  const results: Record<string, ResolvedSongMedia> = {};
  let cursor = 0;

  async function worker() {
    while (cursor < uniqueIds.length) {
      const id = uniqueIds[cursor++];
      const resolved = await resolveSongMedia(id);
      if (resolved) {
        results[id] = resolved;
      }
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, uniqueIds.length) },
    () => worker()
  );
  await Promise.all(workers);
  return results;
}
