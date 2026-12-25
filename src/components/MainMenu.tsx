"use client";

import { Calendar, Flame, ListMusic, Play, RotateCcw, Trophy } from "lucide-react";
import { YEARS } from "@/data/catalog";
import type { Copy } from "@/lib/i18n";

interface MainMenuProps {
  copy: Copy;
  picksCount: number;
  hasDeathmatchResult: boolean;
  onContinue: () => void;
  onNewGame: () => void;
  onOpenDeathmatch: () => void;
  onOpenSkipToYear: () => void;
  onOpenRankings: () => void;
  onOpenYourPicks: () => void;
}

export function MainMenu({
  copy,
  picksCount,
  hasDeathmatchResult,
  onContinue,
  onNewGame,
  onOpenDeathmatch,
  onOpenSkipToYear,
  onOpenRankings,
  onOpenYourPicks,
}: MainMenuProps) {
  const hasProgress = picksCount > 0;

  return (
    <main className="home-screen">
      <h1 className="display-title display-title--hero">{copy.heroTitle}</h1>
      <p className="home-subtitle">{copy.heroSubtitle}</p>

      <nav className="home-menu-stack" aria-label="Main menu">
        {hasProgress && (
          <button
            id="btn-menu-continue"
            type="button"
            className="menu-btn menu-btn--primary"
            onClick={onContinue}
          >
            <Play size={18} />
            {copy.menuContinue}
          </button>
        )}

        <button
          id="btn-menu-new"
          type="button"
          className={`menu-btn ${hasProgress ? "menu-btn--secondary" : "menu-btn--primary"}`}
          onClick={onNewGame}
        >
          {hasProgress ? <RotateCcw size={17} /> : <Play size={18} />}
          {copy.menuNew}
        </button>

        <button
          id="btn-menu-deathmatch"
          type="button"
          className="menu-btn menu-btn--secondary"
          onClick={onOpenDeathmatch}
        >
          <Flame size={17} />
          {hasDeathmatchResult ? copy.menuDeathmatchResults : copy.menuDeathmatch}
        </button>

        <button
          id="btn-menu-skip-year"
          type="button"
          className="menu-btn menu-btn--secondary"
          onClick={onOpenSkipToYear}
        >
          <Calendar size={17} />
          {copy.menuSkipToYear}
        </button>

        <button
          id="btn-menu-rankings"
          type="button"
          className="menu-btn menu-btn--secondary"
          onClick={onOpenRankings}
        >
          <Trophy size={17} />
          {copy.menuRankings}
        </button>

        {hasProgress && (
          <button
            id="btn-menu-your-picks"
            type="button"
            className="menu-btn menu-btn--secondary"
            onClick={onOpenYourPicks}
          >
            <ListMusic size={17} />
            {copy.menuYourPicks}
          </button>
        )}
      </nav>

      {hasProgress && (
        <p className="home-progress-note">
          {copy.picksCount(picksCount, YEARS.length)}
        </p>
      )}
    </main>
  );
}
