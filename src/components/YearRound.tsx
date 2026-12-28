"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { END_YEAR, START_YEAR, getSongsByYear } from "@/data/catalog";
import { audioEngine, type AudioStateSnapshot } from "@/lib/audioEngine";
import type { Copy } from "@/lib/i18n";
import { resolveYearMediaClient } from "@/lib/mediaResolver";
import { prefetchYearYouTubeClient } from "@/lib/youtubeResolver";
import type { Song, SongVoteStat } from "@/types/game";
import { forecastYear } from "@/lib/rankings";
import { RankingSwitch } from "./RankingSwitch";
import { SeekBar } from "./SeekBar";
import { SongCover } from "./SongCover";

const REVEAL_PREVIEW_SEC = 15;

interface YearRoundProps {
  year: number;
  copy: Copy;
  fastMode: boolean;
  onToggleFastMode: () => void;
  existingPickId?: string;
  volume: number;
  muted: boolean;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  audioState: AudioStateSnapshot;
  onSaveSong: (year: number, songId: string) => Promise<SongVoteStat[]>;
  onNextYear: () => void;
  onPrevYear: () => void;
}

type RoundPhase = "revealing" | "picking" | "results" | "intermission";

export function YearRound({
  year,
  copy,
  fastMode,
  onToggleFastMode,
  existingPickId,
  volume,
  muted,
  onVolumeChange,
  onToggleMute,
  audioState,
  onSaveSong,
  onNextYear,
  onPrevYear,
}: YearRoundProps) {
  const songs: Song[] = useMemo(() => getSongsByYear(year), [year]);
  const [phase, setPhase] = useState<RoundPhase>(fastMode ? "picking" : "revealing");
  const [revealedCount, setRevealedCount] = useState<number>(fastMode ? songs.length : 1);
  const [savedSongId, setSavedSongId] = useState<string | null>(existingPickId ?? null);
  const [resultsStats, setResultsStats] = useState<SongVoteStat[] | null>(null);
  const [live, setLive] = useState(false);
  const forecast = useMemo(() => forecastYear(year).songs, [year]);
  const total = resultsStats?.reduce((sum, row) => sum + row.votes, 0) ?? 0;
  const [saving, setSaving] = useState(false);
  const [countdown, setCountdown] = useState(3);

  const holdTimerRef = useRef<number | null>(null);
  const didHoldSkipRef = useRef(false);

  // Resolve hybrid covers, audio previews, and YouTube IDs for current & next year
  useEffect(() => {
    void resolveYearMediaClient(year).then(() => {
      if (year < END_YEAR) {
        void resolveYearMediaClient(year + 1);
      }
    });
    // Small 350ms stagger so song #1's solo /api/youtube?id=... request finishes first
    const ytPrefetchTimer = window.setTimeout(() => {
      void prefetchYearYouTubeClient(year).then(() => {
        if (year < END_YEAR) {
          void prefetchYearYouTubeClient(year + 1);
        }
      });
    }, 350);
    return () => window.clearTimeout(ytPrefetchTimer);
  }, [year]);

  // Stop any playing preview on unmount
  useEffect(() => {
    return () => {
      audioEngine.stop();
    };
  }, []);

  // Sequential audition reveal loop (15-second hook preview per song)
  useEffect(() => {
    if (phase !== "revealing" || songs.length === 0) return;

    const currentIndex = revealedCount - 1;
    const song = songs[currentIndex];
    if (!song) return;

    const nextSong = songs[currentIndex + 1];
    if (nextSong) {
      audioEngine.preload(nextSong.id);
    }

    void audioEngine.play(song.id, {
      maxDurationSec: REVEAL_PREVIEW_SEC,
      skipDeezerIntro: true,
      demoDurationMs: 3600,
      onEnded: () => {
        if (currentIndex + 1 < songs.length) {
          setRevealedCount((c) => Math.min(songs.length, c + 1));
        } else {
          setPhase("picking");
        }
      },
    });
  }, [phase, revealedCount, songs]);

  // Intermission 3-2-1 countdown
  useEffect(() => {
    if (phase !== "intermission") return;
    if (countdown <= 1) {
      const done = window.setTimeout(() => {
        onNextYear();
      }, 650);
      return () => window.clearTimeout(done);
    }
    const tick = window.setTimeout(() => setCountdown((c) => c - 1), 650);
    return () => window.clearTimeout(tick);
  }, [phase, countdown, onNextYear]);

  const advanceRevealOne = useCallback(() => {
    if (phase !== "revealing") return;
    audioEngine.stop();
    if (revealedCount < songs.length) {
      setRevealedCount((c) => c + 1);
    } else {
      setPhase("picking");
    }
  }, [phase, revealedCount, songs.length]);

  const skipRevealSilently = useCallback(() => {
    if (phase !== "revealing") return;
    audioEngine.stop();
    setRevealedCount(songs.length);
    setPhase("picking");
  }, [phase, songs.length]);

  const handleOverlayPointerDown = () => {
    didHoldSkipRef.current = false;
    holdTimerRef.current = window.setTimeout(() => {
      didHoldSkipRef.current = true;
      skipRevealSilently();
    }, 360);
  };

  const handleOverlayPointerUp = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    if (!didHoldSkipRef.current) {
      advanceRevealOne();
    }
  };

  const handleOverlayPointerCancel = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  };

  const handleSave = async (songId: string) => {
    if (saving) return;
    setSaving(true);
    setSavedSongId(songId);
    try {
      const stats = await onSaveSong(year, songId);
      setResultsStats(stats);
      setPhase("results");
      const leader = forecast[0];
      if (leader) {
        void audioEngine.play(leader.songId);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleContinueAfterResults = () => {
    audioEngine.stop();
    if (fastMode || year >= END_YEAR) {
      onNextYear();
    } else {
      setCountdown(3);
      setPhase("intermission");
    }
  };

  const statsMap = useMemo(() => {
    const map = new Map<string, { stat: SongVoteStat; rank: number }>();
    if (resultsStats) {
      const shown = live ? resultsStats : forecast;
      let rank = 1;
      shown.forEach((stat, idx) => {
        const score = live ? "votes" : "percentage";
        if (idx && stat[score] !== shown[idx - 1][score]) rank = idx + 1;
        map.set(stat.songId, { stat, rank });
      });
    }
    return map;
  }, [resultsStats, forecast, live]);

  if (phase === "intermission") {
    return (
      <main className="intermission-screen">
        <p className="round-sub-caption">{copy.intermission}</p>
        <h1 className="display-title display-title--year">{year + 1}</h1>
        <div className="intermission-count" aria-live="polite">
          {countdown}
        </div>
        <p className="page-subtitle">{copy.nextYearIn}</p>
      </main>
    );
  }

  return (
    <main className="round-screen" aria-busy={phase === "revealing"}>
      <header className="round-header">
        <div className="round-header-left">
          <button
            id="btn-fast-mode"
            type="button"
            className="fast-toggle"
            aria-pressed={fastMode}
            title={copy.fastModeHint}
            onClick={() => {
              if (!fastMode && phase === "revealing") {
                audioEngine.stop();
                setRevealedCount(songs.length);
                setPhase("picking");
              }
              onToggleFastMode();
            }}
          >
            <span className="fast-toggle-switch" aria-hidden="true" />
            <span>{copy.fastMode}</span>
          </button>
        </div>

        <div className="round-header-center">
          <h1 className="display-title display-title--year">{year}</h1>
          {phase === "results" && (
            total ? (
              <RankingSwitch copy={copy} live={live} onChange={setLive} total={total} />
            ) : (
              <p className="round-sub-caption">{copy.forecast}</p>
            )
          )}
        </div>

        <div className="round-header-right">
          {phase === "results" && (
            <button
              id="btn-round-continue-top"
              type="button"
              className="menu-btn menu-btn--primary"
              style={{ width: "auto", minHeight: 40, padding: "8px 20px" }}
              onClick={handleContinueAfterResults}
            >
              {copy.continueBtn}
            </button>
          )}
        </div>
      </header>

      <section className="songs-grid" aria-label={`Songs from ${year}`}>
        {songs.map((song, idx) => {
          const isRevealed = phase !== "revealing" || idx < revealedCount;
          const isEntering = phase === "revealing" && idx === revealedCount - 1;
          const isPlaying =
            audioState.playingSongId === song.id && !audioState.isPaused;
          const isCurrentAudio = audioState.playingSongId === song.id;
          const isPicked = savedSongId === song.id;
          const rankInfo = statsMap.get(song.id);
          const isLeader = phase === "results" && rankInfo?.rank === 1;
          const fullTrackUrl = `https://music.youtube.com/search?q=${encodeURIComponent(
            `${song.artist} ${song.title}`
          )}`;

          return (
            <article
              key={song.id}
              className={[
                "song-card",
                !isRevealed ? "song-card--hidden" : "",
                isEntering ? "song-card--entering" : "",
                isPlaying ? "song-card--playing" : "",
                isPicked ? "song-card--picked" : "",
                isLeader ? "song-card--leader" : "",
              ]
                .filter(Boolean)
                .join(" ")}
            >
              <button
                id={`btn-play-${song.id}`}
                type="button"
                className="cover-btn"
                disabled={phase === "revealing"}
                aria-label={`${isPlaying ? "Pause" : "Play"} ${song.title} by ${song.artist}`}
                onClick={() => audioEngine.toggle(song.id, { maxDurationSec: null })}
              >
                <SongCover song={song} />

                {phase === "results" && rankInfo && (
                  <div className="cover-percent-overlay">
                    {isPicked && (
                      <span className="cover-your-pick-tag">{copy.yourPick}</span>
                    )}
                    <span className="cover-percent-value">
                      {rankInfo.stat.percentage.toFixed(1)}%
                    </span>
                    {(!live || rankInfo.stat.votes > 0) && (
                      <span className="cover-rank-tag">#{rankInfo.rank}</span>
                    )}
                  </div>
                )}

                <span className="cover-play-badge" aria-hidden="true">
                  {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                </span>

                {isCurrentAudio && phase === "revealing" && (
                  <span className="cover-progress-bar" aria-hidden="true">
                    <span
                      className="cover-progress-fill"
                      style={{ width: `${Math.round(audioState.progress * 100)}%` }}
                    />
                  </span>
                )}
              </button>

              {isCurrentAudio && phase !== "revealing" && (
                <SeekBar
                  progress={audioState.progress}
                  label={`Seek ${song.title}`}
                />
              )}

              <div className="song-meta">
                <h2 className="song-title" title={song.title}>
                  {song.title}
                </h2>
                <div className="song-artist-row">
                  <p className="song-artist" title={song.artist}>
                    {song.artist}
                  </p>
                  {phase !== "revealing" && (
                    <a
                      href={fullTrackUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="full-song-link"
                      title={`${copy.fullSongLabel}: ${song.artist} — ${song.title}`}
                      onClick={() => audioEngine.pause()}
                    >
                      {copy.fullSongLabel}
                      <ExternalLink size={10} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>

              <button
                id={`btn-save-${song.id}`}
                type="button"
                className={`save-song-btn ${isPicked ? "save-song-btn--active" : ""}`}
                disabled={phase === "revealing" || saving}
                onClick={() => handleSave(song.id)}
              >
                {isPicked && phase === "results" ? copy.savedBadge : copy.saveBtn}
              </button>
            </article>
          );
        })}
      </section>

      {phase === "results" && (
        <div className="continue-round-bar">
          <button
            id="btn-round-continue"
            type="button"
            className="menu-btn menu-btn--primary"
            onClick={handleContinueAfterResults}
          >
            {copy.continueBtn}
          </button>
        </div>
      )}

      {phase === "revealing" && (
        <div
          id="reveal-capture-overlay"
          className="reveal-capture-overlay"
          role="button"
          tabIndex={0}
          aria-label={copy.auditionHint}
          onPointerDown={handleOverlayPointerDown}
          onPointerUp={handleOverlayPointerUp}
          onPointerLeave={handleOverlayPointerCancel}
          onPointerCancel={handleOverlayPointerCancel}
          onKeyDown={(e) => {
            if (e.key === "Enter") advanceRevealOne();
          }}
        >
          <span className="audition-banner">
            {revealedCount} / {songs.length} · {copy.auditionHint}
          </span>
        </div>
      )}

      <div className="bottom-dock">
        <div className="dock-left">
          {year > START_YEAR && (
            <button
              id="btn-prev-year"
              type="button"
              className="menu-btn menu-btn--ghost"
              onClick={onPrevYear}
            >
              <ArrowLeft size={15} />
              {copy.previousYear}
            </button>
          )}
          <span className="dock-credit">{copy.creditLine}</span>
        </div>

        <div className="dock-right">
          {audioState.isDemoFallback && audioState.playingSongId && (
            <span className="demo-audio-pill">{copy.demoAudioBadge}</span>
          )}
          <div className="volume-control">
            <button
              id="btn-toggle-mute"
              type="button"
              className="icon-btn"
              aria-label={muted ? copy.unmuteMusic : copy.muteMusic}
              title={muted ? copy.unmuteMusic : copy.muteMusic}
              onClick={onToggleMute}
            >
              {muted || volume === 0 ? <VolumeX size={18} /> : <Volume2 size={18} />}
            </button>
            <input
              id="slider-volume"
              type="range"
              min={0}
              max={100}
              step={0.5}
              value={muted ? 0 : volume}
              aria-label={copy.songVolume}
              className="volume-slider"
              onChange={(e) => onVolumeChange(Number(e.target.value))}
            />
          </div>
        </div>
      </div>
    </main>
  );
}
