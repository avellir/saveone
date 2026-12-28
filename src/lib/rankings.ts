import { DECADES, YEARS, getSongsByYear } from "@/data/catalog";
import type { DecadeWinner, YearRanking } from "@/types/game";

// Only recorded selections count toward votes. The forecast is display-only.
export function buildYearRanking(year: number, votes: Record<string, number>): YearRanking {
  const counts = getSongsByYear(year).map(({ id }) => ({
    songId: id,
    votes: Math.max(0, votes[id] ?? 0),
  }));
  const totalVotes = counts.reduce((sum, row) => sum + row.votes, 0);
  const songs = counts.sort((a, b) => b.votes - a.votes).map((row) => ({
    ...row,
    percentage: totalVotes ? Number(((row.votes / totalVotes) * 100).toFixed(1)) : 0,
  }));
  return { year, totalVotes, songs };
}

export function forecastYear(year: number): YearRanking {
  const songs = getSongsByYear(year).map(({ id, forecastTenths }) => ({
    songId: id,
    votes: 0,
    percentage: forecastTenths / 10,
  })).sort((a, b) => b.percentage - a.percentage);
  return { year, totalVotes: 0, songs };
}

export function decadeLeaders(years: YearRanking[], forecast = false): DecadeWinner[] {
  return DECADES.flatMap(({ label, startYear, endYear }) => {
    const leaders = years
      .filter(({ year }) => year >= startYear && year <= endYear)
      .map((yr) => yr.songs[0])
      .filter((song) => song && (forecast || song.votes > 0));
    const score = forecast ? "percentage" : "votes";
    const best = leaders.sort((a, b) => b[score] - a[score])[0];
    return best ? [{ decade: label, startYear, endYear, songId: best.songId, votes: best.votes }] : [];
  });
}

export function forecastRankings() {
  const years = YEARS.map(forecastYear);
  return { years, decades: decadeLeaders(years, true) };
}
