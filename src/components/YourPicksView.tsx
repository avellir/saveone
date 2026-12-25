"use client";

import { useEffect, useMemo, useState } from "react";
import { Download, Flame, Pause, Play, Trophy } from "lucide-react";
import { YEARS, getSongById } from "@/data/catalog";
import { audioEngine, type AudioStateSnapshot } from "@/lib/audioEngine";
import type { Copy } from "@/lib/i18n";
import { resolveSongsBatchClient } from "@/lib/mediaResolver";
import { exportPicksPoster } from "@/lib/posterGenerator";
import type { Song, UserPicks } from "@/types/game";
import { SeekBar } from "./SeekBar";
import { SongCover } from "./SongCover";

interface YourPicksViewProps {
  copy: Copy;
  picks: UserPicks;
  audioState: AudioStateSnapshot;
  onStartDeathmatch: () => void;
  onOpenRankings: () => void;
  onJumpToYear: (year: number) => void;
}

export function YourPicksView({
  copy,
  picks,
  audioState,
  onStartDeathmatch,
  onOpenRankings,
  onJumpToYear,
}: YourPicksViewProps) {
  const [exporting, setExporting] = useState(false);

  const savedEntries = useMemo(
    () =>
      YEARS.map((year) => {
        const id = picks[year];
        const song = id ? getSongById(id) : undefined;
        return song ? { year, song } : null;
      }).filter((item): item is { year: number; song: Song } => item !== null),
    [picks]
  );

  useEffect(() => {
    if (savedEntries.length > 0) {
      void resolveSongsBatchClient(savedEntries.map((e) => e.song.id));
    }
  }, [savedEntries]);

  const canDeathmatch = savedEntries.length >= 2;

  const handleDownload = async () => {
    if (exporting || savedEntries.length === 0) return;
    setExporting(true);
    try {
      await exportPicksPoster(picks);
    } finally {
      setExporting(false);
    }
  };

  return (
    <main className="page-container">
      <header className="page-header">
        <h1 className="display-title display-title--section">{copy.yourPicksTitle}</h1>
        <p className="page-subtitle">
          {copy.yourPicksSubtitle} · {copy.picksCount(savedEntries.length, YEARS.length)}
        </p>
      </header>

      <section className="cta-banner" aria-label="Deathmatch and sharing actions">
        <div>
          <h2 className="cta-banner__title">{copy.deathmatchCtaTitle}</h2>
          <p className="cta-banner__desc">
            {canDeathmatch ? copy.deathmatchCtaDesc : copy.needMorePicks}
          </p>
        </div>
        <div className="cta-banner__actions">
          <button
            id="btn-picks-start-deathmatch"
            type="button"
            className="menu-btn menu-btn--primary"
            disabled={!canDeathmatch}
            onClick={onStartDeathmatch}
          >
            <Flame size={17} />
            {copy.startDeathmatch}
          </button>
          <button
            id="btn-picks-export-poster"
            type="button"
            className="menu-btn menu-btn--secondary"
            disabled={savedEntries.length === 0 || exporting}
            onClick={handleDownload}
          >
            <Download size={17} />
            {exporting ? copy.exportingPoster : copy.saveMyResults}
          </button>
          <button
            id="btn-picks-open-rankings"
            type="button"
            className="menu-btn menu-btn--secondary"
            onClick={onOpenRankings}
          >
            <Trophy size={17} />
            {copy.menuRankings}
          </button>
        </div>
      </section>

      <section className="picks-grid" aria-label="Saved songs by year">
        {savedEntries.map(({ year, song }) => {
          const isPlaying =
            audioState.playingSongId === song.id && !audioState.isPaused;
          const isCurrent = audioState.playingSongId === song.id;
          return (
            <article key={year} className="pick-card">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span className="pick-card__year">{year}</span>
                <button
                  type="button"
                  className="expand-btn"
                  style={{ margin: 0, fontSize: "0.72rem" }}
                  onClick={() => onJumpToYear(year)}
                >
                  ✎
                </button>
              </div>
              <button
                id={`btn-pick-play-${song.id}`}
                type="button"
                className="cover-btn"
                onClick={() => audioEngine.toggle(song.id)}
              >
                <SongCover song={song} />
                <span className="cover-play-badge" aria-hidden="true">
                  {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                </span>
              </button>
              {isCurrent && (
                <SeekBar
                  progress={audioState.progress}
                  label={`Seek ${song.title}`}
                />
              )}
              <div className="song-meta" style={{ padding: "4px 2px 2px", minHeight: 42 }}>
                <h3 className="song-title">{song.title}</h3>
                <p className="song-artist">{song.artist}</p>
              </div>
            </article>
          );
        })}
      </section>
    </main>
  );
}
