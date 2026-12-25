"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, Download, Pause, Play, RotateCcw, Trophy } from "lucide-react";
import { getSongById } from "@/data/catalog";
import { audioEngine, type AudioStateSnapshot } from "@/lib/audioEngine";
import type { Copy } from "@/lib/i18n";
import { resolveSongsBatchClient } from "@/lib/mediaResolver";
import { exportDeathmatchPoster } from "@/lib/posterGenerator";
import type {
  DeathmatchGlobalEntry,
  DeathmatchState,
  Song,
} from "@/types/game";
import { SongCover } from "./SongCover";

interface DeathmatchViewProps {
  copy: Copy;
  state: DeathmatchState | null;
  availablePickIds: string[];
  audioState: AudioStateSnapshot;
  globalDeathmatch: {
    totalCompleted: number;
    entries: DeathmatchGlobalEntry[];
  };
  onCreateNew: () => void;
  onChoose: (keptId: string, eliminatedId: string) => void;
  onUndo: () => void;
  onClear: () => void;
  onBackToMenu: () => void;
}

export function DeathmatchView({
  copy,
  state,
  availablePickIds,
  audioState,
  globalDeathmatch,
  onCreateNew,
  onChoose,
  onUndo,
  onClear,
  onBackToMenu,
}: DeathmatchViewProps) {
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (!state && availablePickIds.length >= 2) {
      onCreateNew();
    }
  }, [state, availablePickIds.length, onCreateNew]);

  useEffect(() => {
    const ids = [
      ...(state?.currentPair ?? []),
      ...(state?.winnerId ? [state.winnerId] : []),
      ...availablePickIds,
    ];
    if (ids.length > 0) {
      void resolveSongsBatchClient(ids);
    }
  }, [state?.currentPair, state?.winnerId, availablePickIds]);

  if (availablePickIds.length < 2 && !state?.winnerId) {
    return (
      <main className="page-container">
        <header className="page-header">
          <h1 className="display-title display-title--section">{copy.deathmatchTitle}</h1>
          <p className="page-subtitle">{copy.needMorePicks}</p>
        </header>
        <div className="deathmatch-controls">
          <button
            id="btn-dm-back"
            type="button"
            className="menu-btn menu-btn--primary"
            style={{ maxWidth: 280 }}
            onClick={onBackToMenu}
          >
            {copy.backToMenu}
          </button>
        </div>
      </main>
    );
  }

  if (!state) return null;

  // Winner Results Screen
  if (state.winnerId) {
    const winner = getSongById(state.winnerId);
    const isPlayingWinner =
      winner &&
      audioState.playingSongId === winner.id &&
      !audioState.isPaused;

    const handleDownload = async () => {
      if (!state.winnerId || exporting) return;
      setExporting(true);
      try {
        await exportDeathmatchPoster(state.winnerId, state.history);
      } finally {
        setExporting(false);
      }
    };

    return (
      <main className="page-container">
        <header className="page-header">
          <h1 className="display-title display-title--section">{copy.deathmatchTitle}</h1>
        </header>

        {winner && (
          <section className="winner-showcase" aria-label="Deathmatch Winner">
            <div className="winner-showcase__label">
              <Trophy size={16} style={{ verticalAlign: "-3px", marginRight: 6 }} />
              {copy.winnerLabel}
            </div>
            <button
              id={`btn-dm-winner-play-${winner.id}`}
              type="button"
              className="cover-btn"
              onClick={() => audioEngine.toggle(winner.id)}
            >
              <SongCover song={winner} />
              <span className="cover-play-badge" aria-hidden="true">
                {isPlayingWinner ? <Pause size={16} /> : <Play size={16} />}
              </span>
            </button>
            <div style={{ marginTop: 14 }}>
              <div className="duel-year">{winner.year}</div>
              <h2 className="song-title" style={{ fontSize: "1.35rem", marginTop: 4 }}>
                {winner.title}
              </h2>
              <p className="song-artist" style={{ fontSize: "0.95rem", marginTop: 2 }}>
                {winner.artist}
              </p>
            </div>
            <div className="deathmatch-controls" style={{ marginTop: 20 }}>
              <button
                id="btn-dm-export"
                type="button"
                className="menu-btn menu-btn--primary"
                disabled={exporting}
                onClick={handleDownload}
              >
                <Download size={17} />
                {exporting ? copy.exportingPoster : copy.saveMyResults}
              </button>
              <button
                id="btn-dm-replay"
                type="button"
                className="menu-btn menu-btn--secondary"
                onClick={onClear}
              >
                <RotateCcw size={16} />
                {copy.playAgain}
              </button>
            </div>
          </section>
        )}

        {globalDeathmatch.entries.length > 0 && (
          <section className="year-ranking-block" aria-label={copy.globalDeathmatchRankings}>
            <div className="year-ranking-head">
              <h2 className="year-ranking-year" style={{ fontSize: "1.45rem", margin: 0 }}>
                {copy.globalDeathmatchRankings}
              </h2>
              <span className="page-subtitle">
                {globalDeathmatch.totalCompleted.toLocaleString()} {copy.completedDeathmatches}
              </span>
            </div>
            {globalDeathmatch.entries.slice(0, 12).map((entry, idx) => {
              const s = getSongById(entry.songId);
              if (!s) return null;
              return (
                <div key={entry.songId} className="ranking-bar-row">
                  <span className="ranking-rank-num">#{idx + 1}</span>
                  <div className="ranking-song-info">
                    <div className="ranking-song-line">
                      <span>{s.title}</span>
                      <span className="ranking-artist-inline">
                        {s.artist} ({s.year})
                      </span>
                    </div>
                    <div className="ranking-track-bar">
                      <div
                        className="ranking-track-fill"
                        style={{ width: `${Math.min(100, entry.winRate)}%` }}
                      />
                    </div>
                  </div>
                  <span className="ranking-pct">{entry.winRate.toFixed(1)}%</span>
                </div>
              );
            })}
          </section>
        )}

        <section className="year-ranking-block" aria-label={copy.yourResults}>
          <div className="year-ranking-head">
            <h2 className="year-ranking-year" style={{ fontSize: "1.45rem", margin: 0 }}>
              {copy.yourResults}
            </h2>
            <span className="page-subtitle">{state.history.length}</span>
          </div>
          <div className="match-log-grid">
            {[...state.history].reverse().map((rec, idx) => {
              const kept = getSongById(rec.keptId);
              const elim = getSongById(rec.eliminatedId);
              return (
                <div key={`${rec.round}-${idx}`} className="match-log-row">
                  <span className="match-log-kept">
                    ✓ {copy.keptLabel}: {kept?.title ?? rec.keptId} ({kept?.year})
                  </span>
                  <span className="match-log-elim">
                    ✕ {copy.eliminatedLabel}: {elim?.title ?? rec.eliminatedId} ({elim?.year})
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    );
  }

  // Active Head-to-Head Matchup
  const pairSongs: [Song | undefined, Song | undefined] = state.currentPair
    ? [getSongById(state.currentPair[0]), getSongById(state.currentPair[1])]
    : [undefined, undefined];

  const left = pairSongs[0];
  const right = pairSongs[1];
  const remaining = state.queue.length + state.nextRound.length + (state.currentPair ? 2 : 0);
  const currentRoundNum = state.history.length + 1;

  return (
    <main className="page-container">
      <header className="page-header">
        <h1 className="display-title display-title--section">{copy.deathmatchTitle}</h1>
        <p className="round-sub-caption">
          {copy.roundLabel} {currentRoundNum} · {remaining} {copy.leftStanding}
        </p>
      </header>

      {left && right && (
        <section className="deathmatch-arena" aria-label="Head-to-head song matchup">
          {[
            { song: left, opponent: right, side: "left" },
            { song: right, opponent: left, side: "right" },
          ].map(({ song, opponent, side }, index) => {
            const isPlaying =
              audioState.playingSongId === song.id && !audioState.isPaused;
            const isCurrent = audioState.playingSongId === song.id;

            return (
              <div key={song.id} style={{ display: "contents" }}>
                {index === 1 && <div className="vs-badge">VS</div>}
                <article
                  className={`duel-card ${isPlaying ? "duel-card--playing" : ""}`}
                >
                  <div className="duel-year">{song.year}</div>
                  <button
                    id={`btn-dm-play-${side}`}
                    type="button"
                    className="cover-btn"
                    onClick={() => audioEngine.toggle(song.id)}
                  >
                    <SongCover song={song} />
                    <span className="cover-play-badge" aria-hidden="true">
                      {isPlaying ? <Pause size={16} /> : <Play size={16} />}
                    </span>
                    {isCurrent && (
                      <span className="cover-progress-bar" aria-hidden="true">
                        <span
                          className="cover-progress-fill"
                          style={{ width: `${Math.round(audioState.progress * 100)}%` }}
                        />
                      </span>
                    )}
                  </button>
                  <div>
                    <h2 className="song-title" style={{ fontSize: "1.15rem" }}>
                      {song.title}
                    </h2>
                    <p className="song-artist" style={{ fontSize: "0.88rem", marginTop: 2 }}>
                      {song.artist}
                    </p>
                  </div>
                  <button
                    id={`btn-dm-keep-${side}`}
                    type="button"
                    className="menu-btn menu-btn--primary"
                    onClick={() => {
                      audioEngine.stop();
                      onChoose(song.id, opponent.id);
                    }}
                  >
                    {copy.keepThisSong}
                  </button>
                </article>
              </div>
            );
          })}
        </section>
      )}

      <div className="deathmatch-controls">
        <button
          id="btn-dm-prev"
          type="button"
          className="menu-btn menu-btn--ghost"
          disabled={state.history.length === 0}
          onClick={() => {
            audioEngine.stop();
            onUndo();
          }}
        >
          <ArrowLeft size={15} />
          {copy.previousMatchup}
        </button>
        <button
          id="btn-dm-clear"
          type="button"
          className="menu-btn menu-btn--ghost"
          onClick={() => {
            audioEngine.stop();
            onClear();
          }}
        >
          <RotateCcw size={15} />
          {copy.clearAll}
        </button>
      </div>
    </main>
  );
}
