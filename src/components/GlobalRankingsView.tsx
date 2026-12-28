"use client";

import { useEffect, useMemo, useState } from "react";
import { Pause, Play } from "lucide-react";
import { getSongById } from "@/data/catalog";
import { audioEngine, type AudioStateSnapshot } from "@/lib/audioEngine";
import type { Copy } from "@/lib/i18n";
import { resolveSongsBatchClient } from "@/lib/mediaResolver";
import type { RankingsPayload, UserPicks } from "@/types/game";
import { forecastRankings } from "@/lib/rankings";
import { RankingSwitch } from "./RankingSwitch";
import { SongCover } from "./SongCover";

interface GlobalRankingsViewProps {
  copy: Copy;
  rankings: RankingsPayload | null;
  picks: UserPicks;
  audioState: AudioStateSnapshot;
}

export function GlobalRankingsView({
  copy,
  rankings,
  picks,
  audioState,
}: GlobalRankingsViewProps) {
  const [live, setLive] = useState(false);
  const forecast = useMemo(() => forecastRankings(), []);
  const shownRankings = live ? rankings : forecast;
  const [expandedYears, setExpandedYears] = useState<Record<number, boolean>>({});

  useEffect(() => {
    if (!shownRankings) return;
    const decadeIds = shownRankings.decades.map((d) => d.songId).filter(Boolean);
    if (decadeIds.length > 0) {
      void resolveSongsBatchClient(decadeIds);
    }
  }, [shownRankings]);

  if (!shownRankings) {
    return (
      <main className="page-container">
        <header className="page-header">
          <h1 className="display-title display-title--section">{copy.globalRankings}</h1>
          <p className="page-subtitle">...</p>
        </header>
      </main>
    );
  }

  return (
    <main className="page-container">
      <header className="page-header">
        <h1 className="display-title display-title--section">{copy.globalRankings}</h1>
        {rankings?.years.length ? (
          <RankingSwitch copy={copy} live={live} onChange={setLive} />
        ) : (
          <p className="page-subtitle">{copy.forecast}</p>
        )}
      </header>

      {shownRankings.decades.length > 0 && <section aria-label={copy.bestOfEachDecade}>
        <h2
          className="round-sub-caption"
          style={{ marginBottom: 14, fontSize: "0.95rem" }}
        >
          {copy.bestOfEachDecade}
        </h2>
        <div className="decades-grid">
          {shownRankings.decades.map((d) => {
            const song = getSongById(d.songId);
            if (!song) return null;
            const isPlaying =
              audioState.playingSongId === song.id && !audioState.isPaused;
            return (
              <article key={d.decade} className="decade-card">
                <div className="decade-card__header">
                  <span className="decade-card__title">{d.decade}</span>
                  <span className="page-subtitle" style={{ fontSize: "0.78rem" }}>
                    {live ? `${d.votes.toLocaleString()} ${copy.totalPicks}` : `${(song.forecastTenths / 10).toFixed(1)}%`}
                  </span>
                </div>
                <button
                  id={`btn-decade-play-${d.decade}`}
                  type="button"
                  className="cover-btn"
                  onClick={() => audioEngine.toggle(song.id)}
                >
                  <SongCover song={song} />
                  <span className="cover-play-badge" aria-hidden="true">
                    {isPlaying ? <Pause size={15} /> : <Play size={15} />}
                  </span>
                </button>
                <div className="song-meta" style={{ padding: "4px 2px 0", minHeight: 40 }}>
                  <h3 className="song-title">
                    {song.title} ({song.year})
                  </h3>
                  <p className="song-artist">{song.artist}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>}

      <section aria-label={copy.yearByYear}>
        <h2
          className="round-sub-caption"
          style={{ marginBottom: 14, fontSize: "0.95rem" }}
        >
          {copy.yearByYear}
        </h2>

        {shownRankings.years.map((yr) => {
          if (live && !yr.totalVotes) {
            return (
              <div className="year-ranking-head" key={yr.year}>
                <h3>{yr.year}</h3>
                <span className="page-subtitle">{copy.noVotes}</span>
              </div>
            );
          }
          const isExpanded = Boolean(expandedYears[yr.year]);
          const shown = isExpanded ? yr.songs : yr.songs.slice(0, 7);
          const userPickId = picks[yr.year];

          return (
            <article key={yr.year} className="year-ranking-block">
              <div className="year-ranking-head">
                <h3 className="year-ranking-year" style={{ margin: 0 }}>
                  {yr.year}
                </h3>
                <span className="page-subtitle">
                  {live ? `${yr.totalVotes.toLocaleString()} ${copy.totalPicks}` : copy.forecast}
                </span>
              </div>

              {shown.map((stat) => {
                const song = getSongById(stat.songId);
                if (!song) return null;
                const score = live ? "votes" : "percentage";
                const rank = yr.songs.findIndex((s) => s[score] === stat[score]) + 1;
                const isUserVote = userPickId === song.id;
                const isPlaying =
                  audioState.playingSongId === song.id && !audioState.isPaused;
                return (
                  <div key={stat.songId} className="ranking-bar-row">
                    <span className="ranking-rank-num">
                      {stat[score] ? `#${rank}` : "–"}
                    </span>
                    <div className="ranking-song-info">
                      <div className="ranking-song-line">
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label={`Play ${song.title}`}
                          onClick={() => audioEngine.toggle(song.id)}
                        >
                          {isPlaying ? <Pause size={14} /> : <Play size={14} />}
                        </button>
                        <span>{song.title}</span>
                        <span className="ranking-artist-inline">— {song.artist}</span>
                        {isUserVote && (
                          <span className="ranking-your-tag">{copy.yourVoteTag}</span>
                        )}
                      </div>
                      <div className="ranking-track-bar">
                        <div
                          className="ranking-track-fill"
                          style={{ width: `${stat.percentage}%` }}
                        />
                      </div>
                    </div>
                    <span className="ranking-pct">{stat.percentage.toFixed(1)}%</span>
                  </div>
                );
              })}

              {yr.songs.length > 7 && (
                <button
                  type="button"
                  className="expand-btn"
                  onClick={() =>
                    setExpandedYears((prev) => ({
                      ...prev,
                      [yr.year]: !prev[yr.year],
                    }))
                  }
                >
                  {isExpanded ? copy.hideExtraSongs : copy.showMoreSongs}
                </button>
              )}
            </article>
          );
        })}
      </section>
    </main>
  );
}
