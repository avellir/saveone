import youtubeMapRaw from "@/data/youtubeMap.json";
import { allowedVideo } from "./youtubePolicy.mjs";

export interface YouTubeClip {
  videoId: string;
  title: string;
  channel: string;
  startSec: number;
}

export interface ResolvedYouTubeVideo extends YouTubeClip {
  songId: string;
  fallbackVideoIds: string[];
  fallbackStarts: Record<string, number>;
}

const entries: Record<string, YouTubeClip & { backups?: YouTubeClip[] }> = youtubeMapRaw;

function usable(clip: YouTubeClip) {
  return allowedVideo(clip) && Number.isInteger(clip.startSec) && clip.startSec > 0;
}

export function curatedVideo(songId: string): ResolvedYouTubeVideo | null {
  const entry = entries[songId];
  if (!entry) return null;
  const [first, ...rest] = [entry, ...(entry.backups ?? [])].filter(usable);
  if (!first) return null;
  return {
    songId,
    videoId: first.videoId,
    title: first.title,
    channel: first.channel,
    startSec: first.startSec,
    fallbackVideoIds: rest.map((v) => v.videoId),
    fallbackStarts: Object.fromEntries(rest.map((v) => [v.videoId, v.startSec])),
  };
}
