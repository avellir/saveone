import { getSongById } from "@/data/catalog";
import youtubeMapRaw from "@/data/youtubeMap.json";
import type { Song } from "@/types/game";

export interface ResolvedYouTubeVideo {
  songId: string;
  videoId: string;
  fallbackVideoIds: string[];
  title: string;
  channel: string;
  startSec: number;
}

interface PreResolvedYouTubeEntry {
  videoId: string;
  fallbackVideoIds?: string[];
  title?: string;
  channel?: string;
  startSec?: number;
}

const PRE_RESOLVED_YT = youtubeMapRaw as Record<string, PreResolvedYouTubeEntry>;

const YT_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const YT_MISS_TTL_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 6000;

interface CacheEntry {
  data: ResolvedYouTubeVideo | null;
  expiresAt: number;
}

const ytCache = new Map<string, CacheEntry>();
const ytInflight = new Map<string, Promise<ResolvedYouTubeVideo | null>>();

const BAD_TITLE_RE =
  /\b(karaoke|караоке|instrumental|минус|минусовка|cover|кавер|slowed|sped up|nightcore|8d|reverb|1 hour|10 hours|час|reaction|реакция|tutorial|разбор|аккорды|guitar lesson|piano tutorial|ringtone|remix|ремикс)\b/i;

const GOOD_AUDIO_RE = /\b(topic|official audio|audio|премьера трека|lyric)\b/i;

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Accept-Language": "ru-RU,ru;q=0.9,uk;q=0.8,en;q=0.7",
      },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

interface OEmbedResult {
  title: string;
  author_name: string;
}

async function checkEmbeddable(videoId: string): Promise<OEmbedResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`,
      { signal: controller.signal, cache: "no-store" }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as Partial<OEmbedResult>;
    return {
      title: json.title ?? "",
      author_name: json.author_name ?? "",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function scoreVideo(song: Song, title: string, channel: string): number {
  const combined = `${title} ${channel}`.toLowerCase();
  const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim().toLowerCase();
  const cleanArtist = song.artist
    .split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0]
    .trim()
    .toLowerCase();

  let score = 0;
  if (cleanTitle && combined.includes(cleanTitle)) score += 45;
  if (cleanArtist && combined.includes(cleanArtist)) score += 35;

  // Strongly prefer studio Topic / Official Audio tracks (no long video intros!)
  if (channel.toLowerCase().endsWith("- topic")) score += 38;
  else if (GOOD_AUDIO_RE.test(combined)) score += 20;

  if (BAD_TITLE_RE.test(combined) && !BAD_TITLE_RE.test(song.title)) {
    score -= 60;
  }
  return score;
}

async function extractCandidateIdsViaDataApi(query: string): Promise<string[] | null> {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=6&q=${encodeURIComponent(
      query
    )}&key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return null;
    const json = (await res.json()) as {
      items?: { id?: { videoId?: string } }[];
    };
    const ids = (json.items ?? [])
      .map((item) => item.id?.videoId)
      .filter((id): id is string => Boolean(id));
    return ids.length > 0 ? ids : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function extractCandidateIds(query: string): Promise<string[]> {
  const apiIds = await extractCandidateIdsViaDataApi(query);
  if (apiIds) return apiIds;

  const html = await fetchTextWithTimeout(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
  );
  if (!html) return [];
  const matches = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map(
    (m) => m[1]
  );
  return Array.from(new Set(matches)).slice(0, 7);
}

async function searchYouTubeEmbeddable(
  song: Song
): Promise<ResolvedYouTubeVideo | null> {
  const cleanArtist = song.artist
    .split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0]
    .trim();
  const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim();

  // First try studio audio / Topic track so chorusStartSec aligns accurately
  const queries = [
    `${cleanArtist} ${cleanTitle} Topic audio`,
    `${cleanArtist} ${cleanTitle}`,
  ];

  const scored: {
    videoId: string;
    title: string;
    channel: string;
    score: number;
  }[] = [];
  const seen = new Set<string>();

  for (const q of queries) {
    const ids = await extractCandidateIds(q);
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const oe = await checkEmbeddable(id);
      if (!oe) continue;
      const score = scoreVideo(song, oe.title, oe.author_name);
      if (score >= 25) {
        scored.push({
          videoId: id,
          title: oe.title,
          channel: oe.author_name,
          score,
        });
      }
      if (scored.length >= 3 && scored.some((c) => c.score >= 85)) {
        break;
      }
    }
    if (scored.some((c) => c.score >= 70)) break;
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  return {
    songId: song.id,
    videoId: top.videoId,
    fallbackVideoIds: scored.slice(1, 3).map((s) => s.videoId),
    title: top.title,
    channel: top.channel,
    startSec: song.chorusStartSec,
  };
}

export async function resolveYouTubeForSong(
  songId: string
): Promise<ResolvedYouTubeVideo | null> {
  const song = getSongById(songId);
  if (!song) return null;

  const pre = PRE_RESOLVED_YT[songId];
  if (pre?.videoId) {
    return {
      songId,
      videoId: pre.videoId,
      fallbackVideoIds: pre.fallbackVideoIds ?? [],
      title: pre.title ?? `${song.artist} — ${song.title}`,
      channel: pre.channel ?? song.artist,
      startSec: pre.startSec ?? song.chorusStartSec,
    };
  }

  const now = Date.now();
  const cached = ytCache.get(songId);
  if (cached && cached.expiresAt > now) {
    return cached.data;
  }

  const pending = ytInflight.get(songId);
  if (pending) return pending;

  const promise = searchYouTubeEmbeddable(song)
    .then((data) => {
      ytCache.set(songId, {
        data,
        expiresAt: Date.now() + (data ? YT_CACHE_TTL_MS : YT_MISS_TTL_MS),
      });
      return data;
    })
    .finally(() => {
      ytInflight.delete(songId);
    });

  ytInflight.set(songId, promise);
  return promise;
}

export async function resolveYouTubeBatch(
  songIds: string[],
  concurrency = 3
): Promise<Record<string, ResolvedYouTubeVideo>> {
  const uniqueIds = Array.from(new Set(songIds)).slice(0, 20);
  const out: Record<string, ResolvedYouTubeVideo> = {};
  let idx = 0;

  async function worker() {
    while (idx < uniqueIds.length) {
      const id = uniqueIds[idx++];
      const res = await resolveYouTubeForSong(id);
      if (res) out[id] = res;
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, uniqueIds.length) }, () => worker())
  );
  return out;
}
