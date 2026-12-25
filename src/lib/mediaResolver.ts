import { useEffect, useState } from "react";
import { getSongsByYear } from "@/data/catalog";
import preResolvedRaw from "@/data/preResolvedMedia.json";
import type { ResolvedSongMedia } from "@/lib/mediaServerResolver";

export type { ResolvedSongMedia };

type MediaListener = () => void;

interface PreResolvedEntry {
  coverUrl: string | null;
  previewUrl: string | null;
  source?: "itunes" | "deezer";
}

const PRE_RESOLVED = preResolvedRaw as Record<string, PreResolvedEntry>;

const clientCache = new Map<string, ResolvedSongMedia>();
const pendingYears = new Map<number, Promise<void>>();
const pendingIds = new Map<string, Promise<ResolvedSongMedia | null>>();
const listeners = new Set<MediaListener>();

// Seed client cache immediately from permanent pre-resolved iTunes hook manifest (0ms load!)
for (const [songId, entry] of Object.entries(PRE_RESOLVED)) {
  if (entry?.previewUrl) {
    const src = entry.source ?? "itunes";
    clientCache.set(songId, {
      songId,
      coverUrl: entry.coverUrl,
      previewUrl: entry.previewUrl,
      coverSource: entry.coverUrl ? src : "none",
      previewSource: src,
      resolvedAt: 0,
    });
  }
}

function notify(): void {
  for (const fn of listeners) {
    fn();
  }
}

export function subscribeMediaCache(listener: MediaListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedSongMedia(songId: string): ResolvedSongMedia | undefined {
  return clientCache.get(songId);
}

export function resolveYearMediaClient(year: number): Promise<void> {
  // Only hit /api/media for songs in this year that aren't already pre-resolved
  const songs = getSongsByYear(year);
  const missingIds = songs
    .map((s) => s.id)
    .filter((id) => !clientCache.has(id));

  if (missingIds.length === 0) {
    return Promise.resolve();
  }

  const existing = pendingYears.get(year);
  if (existing) return existing;

  const queryUrl =
    missingIds.length === songs.length
      ? `/api/media?year=${year}`
      : `/api/media?ids=${encodeURIComponent(missingIds.join(","))}`;

  const promise = fetch(queryUrl)
    .then(async (res) => {
      if (!res.ok) return;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedSongMedia>;
      };
      if (payload.items) {
        for (const [id, item] of Object.entries(payload.items)) {
          clientCache.set(id, item);
        }
        notify();
      }
    })
    .catch(() => {
      // Fall back gracefully to local / vinyl / synth
    })
    .finally(() => {
      pendingYears.delete(year);
    });

  pendingYears.set(year, promise);
  return promise;
}

export async function resolveSongMediaClient(
  songId: string
): Promise<ResolvedSongMedia | null> {
  const cached = clientCache.get(songId);
  if (cached) return cached;

  // If the song's year batch request is already in flight, wait for it instead of duplicating
  const yearPrefix = Number(songId.slice(0, 4));
  const pendingYear = Number.isInteger(yearPrefix)
    ? pendingYears.get(yearPrefix)
    : undefined;
  if (pendingYear) {
    await pendingYear;
    const afterBatch = clientCache.get(songId);
    if (afterBatch) return afterBatch;
  }

  const existing = pendingIds.get(songId);
  if (existing) return existing;

  const promise = fetch(`/api/media?id=${encodeURIComponent(songId)}`)
    .then(async (res) => {
      if (!res.ok) return null;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedSongMedia>;
      };
      const item = payload.items?.[songId] ?? null;
      if (item) {
        clientCache.set(songId, item);
        notify();
      }
      return item;
    })
    .catch(() => null)
    .finally(() => {
      pendingIds.delete(songId);
    });

  pendingIds.set(songId, promise);
  return promise;
}

export async function resolveSongsBatchClient(songIds: string[]): Promise<void> {
  const missing = Array.from(new Set(songIds)).filter((id) => !clientCache.has(id));
  if (missing.length === 0) return;

  for (let i = 0; i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20);
    try {
      const res = await fetch(
        `/api/media?ids=${encodeURIComponent(chunk.join(","))}`
      );
      if (!res.ok) continue;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedSongMedia>;
      };
      if (payload.items) {
        for (const [id, item] of Object.entries(payload.items)) {
          clientCache.set(id, item);
        }
        notify();
      }
    } catch {
      // Ignore transient errors
    }
  }
}

export function useResolvedSongMedia(songId: string): ResolvedSongMedia | undefined {
  const [, setTick] = useState(0);

  useEffect(() => {
    return subscribeMediaCache(() => setTick((t) => t + 1));
  }, []);

  return clientCache.get(songId);
}
