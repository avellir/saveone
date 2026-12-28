export type Language = "ru" | "ua" | "en";

export type CountryCode =
  | "RU"
  | "UA"
  | "BY"
  | "KZ"
  | "MD"
  | "AM"
  | "AZ"
  | "GE"
  | "LV"
  | "UZ"
  | "CIS";

export interface Song {
  id: string;
  year: number;
  title: string;
  artist: string;
  country: CountryCode;
  chorusStartSec: number;
  forecastTenths: number;
}

export type UserPicks = Record<number, string>; // year -> songId

export interface SongVoteStat {
  songId: string;
  votes: number;
  percentage: number;
}

export interface YearRanking {
  year: number;
  totalVotes: number;
  songs: SongVoteStat[];
}

export interface DecadeWinner {
  decade: string;
  startYear: number;
  endYear: number;
  songId: string;
  votes: number;
}

export interface DeathmatchGlobalEntry {
  songId: string;
  wins: number;
  winRate: number;
}

export interface RankingsPayload {
  decades: DecadeWinner[];
  years: YearRanking[];
  deathmatch: {
    totalCompleted: number;
    entries: DeathmatchGlobalEntry[];
  };
}

export interface DeathmatchMatchRecord {
  round: number;
  keptId: string;
  eliminatedId: string;
}

export interface DeathmatchState {
  queue: string[];
  nextRound: string[];
  currentPair: [string, string] | null;
  history: DeathmatchMatchRecord[];
  winnerId: string | null;
  completedAt: string | null;
}

export type AppView =
  | "menu"
  | "tutorial"
  | "round"
  | "skip"
  | "picks"
  | "rankings"
  | "deathmatch";
