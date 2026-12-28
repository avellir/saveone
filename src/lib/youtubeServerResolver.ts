import { getSongById } from "@/data/catalog";
import { curatedVideo, type ResolvedYouTubeVideo } from "./youtubeCatalog";
import { scoreVideo, hookTime } from "./youtubePolicy.mjs";
export type { ResolvedYouTubeVideo } from "./youtubeCatalog";
import type { Song } from "@/types/game";

const YT_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const YT_MISS_TTL_MS = 10 * 60 * 1000;
const SEARCH_TIMEOUT_MS = 3500;
const OEMBED_TIMEOUT_MS = 2200;

interface CacheEntry {
  data: ResolvedYouTubeVideo | null;
  expiresAt: number;
}

const ytCache = new Map<string, CacheEntry>();
const ytInflight = new Map<string, Promise<ResolvedYouTubeVideo | null>>();

async function fetchTextWithTimeout(url: string): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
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
  videoId: string;
  title: string;
  author_name: string;
}

async function checkEmbeddable(videoId: string): Promise<OEmbedResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), OEMBED_TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`,
      { signal: controller.signal, cache: "no-store" }
    );
    if (!res.ok) return null;
    const json = (await res.json()) as { title?: string; author_name?: string };
    return {
      videoId,
      title: json.title ?? "",
      author_name: json.author_name ?? "",
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function extractCandidateIdsViaDataApi(query: string): Promise<string[] | null> {
  const apiKey = process.env.YOUTUBE_API_KEY?.trim();
  if (!apiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&maxResults=5&q=${encodeURIComponent(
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

  // Use InnerTube JSON search endpoint (immune to youtube.com/results consent redirect loops on Vercel!)
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const res = await fetch(
      "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0",
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: "WEB",
              clientVersion: "2.20240501.00.00",
              hl: "ru",
              gl: "RU",
            },
          },
          query,
        }),
        cache: "no-store",
      }
    );
    if (res.ok) {
      const raw = await res.text();
      const ids = Array.from(
        new Set([...raw.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map((m) => m[1]))
      ).slice(0, 6);
      if (ids.length > 0) return ids;
    }
  } catch {
    // Fall through to HTML fallback
  } finally {
    clearTimeout(timer);
  }

  const html = await fetchTextWithTimeout(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`
  );
  if (!html) return [];
  const matches = [...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map(
    (m) => m[1]
  );
  return Array.from(new Set(matches)).slice(0, 6);
}

async function detectMostReplayedHookSec(
  videoId: string,
  fallbackSec: number
): Promise<number> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2400);
  try {
    const res = await fetch(
      "https://www.youtube.com/youtubei/v1/next?prettyPrint=false",
      {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Mozilla/5.0",
        },
        body: JSON.stringify({
          context: {
            client: {
              clientName: "WEB",
              clientVersion: "2.20240501.00.00",
              hl: "en",
              gl: "US",
            },
          },
          videoId,
        }),
        cache: "no-store",
      }
    );
    if (!res.ok) return fallbackSec;
    const raw = await res.text();

    const m1 = [
      ...raw.matchAll(
        /"startMillis":"(\d+)","durationMillis":"(\d+)","intensityScoreNormalized":([0-9.]+)/g
      ),
    ];
    const m2 =
      m1.length > 0
        ? m1
        : [
            ...raw.matchAll(
              /"timeRangeStartMillis":(\d+),"markerDurationMillis":(\d+),"intensityScoreNormalized":([0-9.]+)/g
            ),
          ];

    if (m2.length < 10) return fallbackSec;

    const markers = m2.map((m) => ({
      startSec: Math.round(Number(m[1]) / 1000),
      score: Number(m[3]),
    }));

    return hookTime(markers, fallbackSec);
  } catch {
    return fallbackSec;
  } finally {
    clearTimeout(timer);
  }
}

async function searchYouTubeEmbeddable(
  song: Song
): Promise<ResolvedYouTubeVideo | null> {
  const cleanArtist = song.artist
    .split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0]
    .trim();
  const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim();

  // Fast 1-query studio lookup first; only issue fallback query if 0 valid studio matches
  const queries = [
    `${cleanArtist} ${cleanTitle} официальный клип`,
    `${cleanArtist} ${cleanTitle} official audio`,
  ];

  const scored: {
    videoId: string;
    title: string;
    channel: string;
    score: number;
  }[] = [];
  const seen = new Set<string>();

  for (const q of queries) {
    const ids = (await extractCandidateIds(q)).filter((id) => !seen.has(id));
    for (const id of ids) seen.add(id);
    if (ids.length === 0) continue;

    // Verify all 5 candidate oEmbed checks IN PARALLEL (~250ms total instead of ~2s!)
    const oembeds = await Promise.all(ids.map((id) => checkEmbeddable(id)));
    for (const oe of oembeds) {
      if (!oe) continue;
      const score = scoreVideo(song, { videoId: oe.videoId, title: oe.title, channel: oe.author_name });
      if (score >= 60) {
        scored.push({
          videoId: oe.videoId,
          title: oe.title,
          channel: oe.author_name,
          score,
        });
      }
    }

    // Stop immediately as soon as we have at least one valid studio candidate
    if (scored.length > 0) break;
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  const hookStartSec = await detectMostReplayedHookSec(
    top.videoId,
    song.chorusStartSec
  );

  return {
    songId: song.id,
    videoId: top.videoId,
    fallbackVideoIds: [],
    fallbackStarts: {},
    title: top.title,
    channel: top.channel,
    startSec: hookStartSec,
  };
}

export async function resolveYouTubeForSong(
  songId: string
): Promise<ResolvedYouTubeVideo | null> {
  const song = getSongById(songId);
  if (!song) return null;

  const pre = curatedVideo(songId);
  if (pre) return pre;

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
  concurrency = 5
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
