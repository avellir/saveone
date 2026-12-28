import { useCallback, useSyncExternalStore } from "react";
import { sharedLookup } from "./sharedLookup";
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
const listeners = new Map<string, Set<MediaListener>>();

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
  listeners.get(songId)?.forEach((notify) => notify());
}

export function getCachedSongMedia(songId: string): ResolvedSongMedia | undefined {
  const entry = clientCache.get(songId);
  if (!entry) return undefined;
  return entry.data;
}

export function isCachedAudioFresh(songId: string): boolean {
  return !isStale(clientCache.get(songId));
}

const requestMedia = sharedLookup<ResolvedSongMedia>(async (key, signal) => {
  const fresh = key.endsWith(":fresh");
  const songId = fresh ? key.slice(0, -6) : key;
  const url = `/api/media?id=${encodeURIComponent(songId)}${fresh ? "&fresh=1" : ""}`;
  const res = await fetch(url, { signal, cache: fresh ? "no-store" : "default" });
  if (!res.ok) return null;
  const payload = (await res.json()) as { items?: Record<string, ResolvedSongMedia> };
  const item = payload.items?.[songId] ?? null;
  if (item && !signal.aborted) setCached(songId, item);
  return item;
});

export async function resolveSongMediaClient(
  songId: string,
  options?: { forceFresh?: boolean; signal?: AbortSignal }
): Promise<ResolvedSongMedia | null> {
  const entry = clientCache.get(songId);
  if (!options?.forceFresh && entry && !isStale(entry)) return entry.data;
  return requestMedia(options?.forceFresh ? `${songId}:fresh` : songId, options?.signal);
}

export async function resolveSongsBatchClient(songIds: string[], signal?: AbortSignal): Promise<void> {
  const missing = Array.from(new Set(songIds)).filter((id) =>
    isStale(clientCache.get(id))
  );
  if (missing.length === 0) return;

  for (let i = 0; i < missing.length; i += 20) {
    const chunk = missing.slice(i, i + 20);
    try {
      const res = await fetch(
        `/api/media?ids=${encodeURIComponent(chunk.join(","))}`, { signal }
      );
      if (!res.ok) continue;
      const payload = (await res.json()) as {
        items?: Record<string, ResolvedSongMedia>;
      };
      if (payload.items) {
        for (const [id, item] of Object.entries(payload.items)) {
          setCached(id, item);
        }
      }
    } catch {
      if (signal?.aborted) return;
    }
  }
}

export function useResolvedSongMedia(songId: string): ResolvedSongMedia | undefined {
  const subscribe = useCallback((notify: MediaListener) => {
    const set = listeners.get(songId) ?? new Set<MediaListener>();
    listeners.set(songId, set);
    set.add(notify);
    return () => {
      set.delete(notify);
      if (!set.size) listeners.delete(songId);
    };
  }, [songId]);
  return useSyncExternalStore(subscribe, () => getCachedSongMedia(songId), () => undefined);
}
