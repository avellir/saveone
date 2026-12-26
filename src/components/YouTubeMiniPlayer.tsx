"use client";

import { useEffect, useRef } from "react";
import { RotateCcw, Sparkles, X } from "lucide-react";
import { getSongById } from "@/data/catalog";
import { audioEngine, type AudioStateSnapshot } from "@/lib/audioEngine";
import { youtubeBridge } from "@/lib/youtubeBridge";

interface YouTubeMiniPlayerProps {
  audioState: AudioStateSnapshot;
  enabled: boolean;
}

export function YouTubeMiniPlayer({
  audioState,
  enabled,
}: YouTubeMiniPlayerProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = hostRef.current;
    if (el) {
      youtubeBridge.attachHost(el);
    }
    return () => {
      youtubeBridge.detachHost();
    };
  }, []);

  useEffect(() => {
    if (enabled) {
      youtubeBridge.prewarm();
    }
  }, [enabled]);

  const isActive =
    enabled &&
    audioState.source === "youtube" &&
    Boolean(audioState.playingSongId);
  const song = audioState.playingSongId
    ? getSongById(audioState.playingSongId)
    : undefined;
  const meta = audioState.youtubeMeta;

  return (
    <aside
      id="yt-mini-player"
      className={`yt-mini-player ${isActive ? "yt-mini-player--visible" : ""}`}
      aria-label="YouTube Mini-Player"
      aria-hidden={!isActive}
    >
      <div className="yt-mini-player__header">
        <div className="yt-mini-player__meta">
          <span className="yt-mini-player__badge">
            {meta?.isRevealHook
              ? `YT HOOK · ${meta.startSec}s`
              : "YT FULL SONG"}
          </span>
          <span className="yt-mini-player__title" title={song ? `${song.artist} — ${song.title}` : ""}>
            {song ? `${song.title} — ${song.artist}` : ""}
          </span>
        </div>

        <div className="yt-mini-player__actions">
          {meta && !meta.isRevealHook && (
            <>
              <button
                id="btn-yt-jump-start"
                type="button"
                className="yt-mini-chip"
                title="Start from 0:00"
                onClick={() => youtubeBridge.seekToSeconds(0)}
              >
                <RotateCcw size={11} />
                0:00
              </button>
              <button
                id="btn-yt-jump-hook"
                type="button"
                className="yt-mini-chip"
                title={`Jump to hook (${meta.startSec}s)`}
                onClick={() => youtubeBridge.seekToSeconds(meta.startSec)}
              >
                <Sparkles size={11} />
                {meta.startSec}s
              </button>
            </>
          )}
          <button
            id="btn-yt-close"
            type="button"
            className="icon-btn"
            aria-label="Stop YouTube playback"
            onClick={() => audioEngine.stop()}
          >
            <X size={15} />
          </button>
        </div>
      </div>

      <div ref={hostRef} className="yt-mini-player__viewport" />
    </aside>
  );
}
