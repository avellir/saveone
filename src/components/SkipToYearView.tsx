"use client";

import { Check } from "lucide-react";
import { YEARS } from "@/data/catalog";
import type { Copy } from "@/lib/i18n";
import type { UserPicks } from "@/types/game";

interface SkipToYearViewProps {
  copy: Copy;
  picks: UserPicks;
  onSelectYear: (year: number) => void;
}

export function SkipToYearView({ copy, picks, onSelectYear }: SkipToYearViewProps) {
  return (
    <main className="page-container">
      <header className="page-header">
        <h1 className="display-title display-title--section">{copy.skipToYearTitle}</h1>
        <p className="page-subtitle">{copy.skipToYearSubtitle}</p>
      </header>

      <div className="years-grid" role="list">
        {YEARS.map((year) => {
          const isSaved = Boolean(picks[year]);
          return (
            <button
              key={year}
              id={`btn-year-${year}`}
              type="button"
              className={`year-tile ${isSaved ? "year-tile--saved" : ""}`}
              onClick={() => onSelectYear(year)}
            >
              <span>{year}</span>
              {isSaved && <Check size={16} className="year-tile__check" aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </main>
  );
}
