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

interface ClientCacheEntry {
  data: ResolvedSongMedia;
  fetchedAt: number;
}

const DEEZER_CLIENT_TTL_MS = 8 * 60 * 1000; // Refresh Deezer URLs before their 15m HMAC expires
const PRE_RESOLVED = preResolvedRaw as Record<string, PreResolvedEntry>;

const clientCache = new Map<string, ClientCacheEntry>();
const pendingYears = new Map<number, Promise<void>>();
const pendingIds = new Map<string, Promise<ResolvedSongMedia | null>>();
const listeners = new Set<MediaListener>();

// Seed client cache immediately from permanent pre-resolved iTunes hook manifest (0ms load!)
for (const [songId, entry] of Object.entries(PRE_RESOLVED)) {
  if (entry?.previewUrl) {
    const src = entry.source ?? "itunes";
    clientCache.set(songId, {
      data: {
        songId,
        coverUrl: entry.coverUrl,
        previewUrl: entry.previewUrl,
        coverSource: entry.coverUrl ? src : "none",
        previewSource: src,
        resolvedAt: 0,
      },
      fetchedAt: 0, // permanent
    });
  }
}

function isStale(entry: ClientCacheEntry | undefined): boolean {
  if (!entry) return true;
  if (entry.data.previewSource === "deezer") {
    return Date.now() - entry.fetchedAt > DEEZER_CLIENT_TTL_MS;
  }
  return false;
}

function setCached(songId: string, data: ResolvedSongMedia): void {
  clientCache.set(songId, { data, fetchedAt: Date.now() });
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
  const entry = clientCache.get(songId);
  if (!entry) return undefined;
  return entry.data;
}

export function isCachedAudioFresh(songId: string): boolean {
  return !isStale(clientCache.get(songId));
}

export function resolveYearMediaClient(year: number): Promise<void> {
  const songs = getSongsByYear(year);
  const missingIds = songs
    .map((s) => s.id)
    .filter((id) => isStale(clientCache.get(id)));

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
          setCached(id, item);
        }
        notify();
      }
    })
    .catch(() => {
      // Fall back gracefully
    })
    .finally(() => {
      pendingYears.delete(year);
    });

  pendingYears.set(year, promise);
  return promise;
}

export async function resolveSongMediaClient(
  songId: string,
  options?: { forceFresh?: boolean }
): Promise<ResolvedSongMedia | null> {
  const forceFresh = options?.forceFresh ?? false;
  const entry = clientCache.get(songId);
  if (!forceFresh && entry && !isStale(entry)) {
    return entry.data;
  }

  if (!forceFresh) {
    const yearPrefix = Number(songId.slice(0, 4));
    const pendingYear = Number.isInteger(yearPrefix)
      ? pendingYears.get(yearPrefix)
      : undefined;
    if (pendingYear) {
      await pendingYear;
      const afterBatch = clientCache.get(songId);
      if (afterBatch && !isStale(afterBatch)) return afterBatch.data;
    }
  }

  const key = forceFresh ? `${songId}:fresh` : songId;
  const existing = pendingIds.get(key);
  if (existing) return existing;

  const url = `/api/media?id=${encodeURIComponent(songId)}${forceFresh ? "&fresh=1" : ""}`;
  const promise = fetch(url, { cache: forceFresh ? "no-store" : "default" })
    .then(async (res) => {
      if (!res.ok) return null;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedSongMedia>;
      };
      const item = payload.items?.[songId] ?? null;
      if (item) {
        setCached(songId, item);
        notify();
      }
      return item;
    })
    .catch(() => null)
    .finally(() => {
      pendingIds.delete(key);
    });

  pendingIds.set(key, promise);
  return promise;
}

export async function resolveSongsBatchClient(songIds: string[]): Promise<void> {
  const missing = Array.from(new Set(songIds)).filter((id) =>
    isStale(clientCache.get(id))
  );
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
          setCached(id, item);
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

  return clientCache.get(songId)?.data;
}
