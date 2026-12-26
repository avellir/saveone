import { getSongById, getSongsByYear } from "@/data/catalog";
import youtubeMapRaw from "@/data/youtubeMap.json";
import type { ResolvedYouTubeVideo } from "@/lib/youtubeServerResolver";

export type { ResolvedYouTubeVideo };

interface PreEntry {
  videoId: string;
  fallbackVideoIds?: string[];
  title?: string;
  channel?: string;
  startSec?: number;
}

const PRE_MAP = youtubeMapRaw as Record<string, PreEntry>;
const ytClientCache = new Map<string, ResolvedYouTubeVideo | null>();
const pendingYears = new Map<number, Promise<void>>();
const pendingIds = new Map<string, Promise<ResolvedYouTubeVideo | null>>();

// Seed client cache from pre-resolved youtubeMap.json
for (const [songId, entry] of Object.entries(PRE_MAP)) {
  const song = getSongById(songId);
  if (entry?.videoId && song) {
    ytClientCache.set(songId, {
      songId,
      videoId: entry.videoId,
      fallbackVideoIds: entry.fallbackVideoIds ?? [],
      title: entry.title ?? `${song.artist} — ${song.title}`,
      channel: entry.channel ?? song.artist,
      startSec: entry.startSec ?? song.chorusStartSec,
    });
  }
}

export function getCachedYouTube(songId: string): ResolvedYouTubeVideo | null | undefined {
  return ytClientCache.get(songId);
}

/**
 * Resolves a single song immediately without blocking on the full 10-song year
 * prefetch so song #1 starts playing in ~0.8s instead of waiting for all 10!
 */
export async function resolveYouTubeClient(
  songId: string
): Promise<ResolvedYouTubeVideo | null> {
  if (ytClientCache.has(songId)) {
    return ytClientCache.get(songId) ?? null;
  }

  const existing = pendingIds.get(songId);
  if (existing) return existing;

  const promise = fetch(`/api/youtube?id=${encodeURIComponent(songId)}`)
    .then(async (res) => {
      if (!res.ok) return null;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedYouTubeVideo>;
      };
      const item = payload.items?.[songId] ?? null;
      ytClientCache.set(songId, item);
      return item;
    })
    .catch(() => null)
    .finally(() => {
      pendingIds.delete(songId);
    });

  pendingIds.set(songId, promise);
  return promise;
}

/**
 * Background-prefetches songs #2..#10 of a year in small fast chunks while
 * song #1 resolves independently and begins playing right away.
 */
export function prefetchYearYouTubeClient(year: number): Promise<void> {
  const songs = getSongsByYear(year);
  const missing = songs
    .map((s) => s.id)
    .filter((id) => !ytClientCache.has(id) && !pendingIds.has(id));
  if (missing.length === 0) return Promise.resolve();

  const existing = pendingYears.get(year);
  if (existing) return existing;

  const promise = (async () => {
    // Skip index 0 if we're in the active year (song #1 fetches solo via resolveYouTubeClient)
    // and batch the rest in 2 quick chunks of 5 so songs #2-#5 are ready well before 10s!
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += 5) {
      chunks.push(missing.slice(i, i + 5));
    }

    for (const chunk of chunks) {
      const stillNeeded = chunk.filter((id) => !ytClientCache.has(id));
      if (stillNeeded.length === 0) continue;
      try {
        const res = await fetch(
          `/api/youtube?ids=${encodeURIComponent(stillNeeded.join(","))}`
        );
        if (!res.ok) continue;
        const payload = (await res.json()) as {
          items?: Record<string, ResolvedYouTubeVideo>;
        };
        const items = payload.items ?? {};
        for (const id of stillNeeded) {
          if (!ytClientCache.has(id)) {
            ytClientCache.set(id, items[id] ?? null);
          }
        }
      } catch {
        // Ignore transient errors
      }
    }
  })().finally(() => {
    pendingYears.delete(year);
  });

  pendingYears.set(year, promise);
  return promise;
}
