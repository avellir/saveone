import { sharedLookup } from "./sharedLookup";
import { curatedVideo, type ResolvedYouTubeVideo } from "./youtubeCatalog";

export type { ResolvedYouTubeVideo };

const ytClientCache = new Map<string, ResolvedYouTubeVideo | null>();

export function getCachedYouTube(songId: string): ResolvedYouTubeVideo | null | undefined {
  if (!ytClientCache.has(songId)) {
    const clip = curatedVideo(songId);
    if (clip) ytClientCache.set(songId, clip);
  }
  return ytClientCache.get(songId);
}

const requestVideo = sharedLookup<ResolvedYouTubeVideo>(async (songId, signal) => {
  const res = await fetch(`/api/youtube?v=studio2&id=${encodeURIComponent(songId)}`, { signal });
  if (!res.ok) return null;
  const payload = (await res.json()) as { items?: Record<string, ResolvedYouTubeVideo> };
  const item = payload.items?.[songId] ?? null;
  if (!signal.aborted) ytClientCache.set(songId, item);
  return item;
});

export async function resolveYouTubeClient(songId: string, signal?: AbortSignal) {
  const cached = getCachedYouTube(songId);
  if (cached !== undefined) return cached;
  return requestVideo(songId, signal);
}
