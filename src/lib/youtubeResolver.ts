import { sharedLookup } from "./sharedLookup";
import { getSongById } from "@/data/catalog";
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

const requestVideo = sharedLookup<ResolvedYouTubeVideo>(async (songId, signal) => {
  const res = await fetch(`/api/youtube?id=${encodeURIComponent(songId)}`, { signal });
  if (!res.ok) return null;
  const payload = (await res.json()) as { items?: Record<string, ResolvedYouTubeVideo> };
  const item = payload.items?.[songId] ?? null;
  if (!signal.aborted) ytClientCache.set(songId, item);
  return item;
});

export async function resolveYouTubeClient(songId: string, signal?: AbortSignal) {
  if (ytClientCache.has(songId)) return ytClientCache.get(songId) ?? null;
  return requestVideo(songId, signal);
}
