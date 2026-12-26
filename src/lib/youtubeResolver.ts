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

export function prefetchYearYouTubeClient(year: number): Promise<void> {
  const songs = getSongsByYear(year);
  const needsFetch = songs.some((s) => !ytClientCache.has(s.id));
  if (!needsFetch) return Promise.resolve();

  const existing = pendingYears.get(year);
  if (existing) return existing;

  const promise = fetch(`/api/youtube?year=${year}`)
    .then(async (res) => {
      if (!res.ok) return;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedYouTubeVideo>;
      };
      const items = payload.items ?? {};
      for (const s of songs) {
        if (!ytClientCache.has(s.id)) {
          ytClientCache.set(s.id, items[s.id] ?? null);
        }
      }
    })
    .catch(() => {
      // Ignore transient errors
    })
    .finally(() => {
      pendingYears.delete(year);
    });

  pendingYears.set(year, promise);
  return promise;
}

export async function resolveYouTubeClient(
  songId: string
): Promise<ResolvedYouTubeVideo | null> {
  if (ytClientCache.has(songId)) {
    return ytClientCache.get(songId) ?? null;
  }

  const yearPrefix = Number(songId.slice(0, 4));
  const pendingYear = Number.isInteger(yearPrefix)
    ? pendingYears.get(yearPrefix)
    : undefined;
  if (pendingYear) {
    await pendingYear;
    if (ytClientCache.has(songId)) {
      return ytClientCache.get(songId) ?? null;
    }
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
