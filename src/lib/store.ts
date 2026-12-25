import { promises as fs } from "node:fs";
import path from "node:path";
import {
  CATALOG,
  DECADES,
  YEARS,
  getSongById,
  getSongsByYear,
} from "@/data/catalog";
import type {
  DeathmatchGlobalEntry,
  DecadeWinner,
  RankingsPayload,
  SongVoteStat,
  YearRanking,
} from "@/types/game";

interface VoteDeltaStore {
  yearVotes: Record<string, number>;
  deathmatchWins: Record<string, number>;
  deathmatchCompleted: number;
}

const LOCAL_STORE_PATH = path.join(process.cwd(), ".data", "votes.json");

// In-memory cache used when running on a read-only filesystem without Redis configured
let memoryStore: VoteDeltaStore = {
  yearVotes: {},
  deathmatchWins: {},
  deathmatchCompleted: 0,
};

function getRedisConfig(): { url: string; token: string } | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || "";
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || "";
  if (url && token) {
    return { url: url.replace(/\/+$/, ""), token };
  }
  return null;
}

async function redisCommand<T = unknown>(args: (string | number)[]): Promise<T | null> {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: T };
    return data.result ?? null;
  } catch {
    return null;
  }
}

async function readLocalDelta(): Promise<VoteDeltaStore> {
  try {
    const raw = await fs.readFile(LOCAL_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<VoteDeltaStore>;
    memoryStore = {
      yearVotes: parsed.yearVotes ?? {},
      deathmatchWins: parsed.deathmatchWins ?? {},
      deathmatchCompleted: parsed.deathmatchCompleted ?? 0,
    };
  } catch {
    // First run or read-only filesystem: use in-memory store
  }
  return memoryStore;
}

async function writeLocalDelta(next: VoteDeltaStore): Promise<void> {
  memoryStore = next;
  try {
    await fs.mkdir(path.dirname(LOCAL_STORE_PATH), { recursive: true });
    await fs.writeFile(LOCAL_STORE_PATH, JSON.stringify(next, null, 2), "utf8");
  } catch {
    // On read-only serverless environments without Redis, keep in-memory state cleanly
  }
}

function parseRedisHash(raw: unknown): Record<string, number> {
  const map: Record<string, number> = {};
  if (Array.isArray(raw)) {
    for (let i = 0; i < raw.length - 1; i += 2) {
      map[String(raw[i])] = Number(raw[i + 1]) || 0;
    }
  } else if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      map[k] = Number(v) || 0;
    }
  }
  return map;
}

async function loadDeltaStore(): Promise<VoteDeltaStore> {
  const cfg = getRedisConfig();
  if (cfg) {
    const [rawVotes, rawDmWins, rawDmTotal] = await Promise.all([
      redisCommand(["HGETALL", "saveone:sng:votes"]),
      redisCommand(["HGETALL", "saveone:sng:dm_wins"]),
      redisCommand<string | number>(["GET", "saveone:sng:dm_completed"]),
    ]);
    return {
      yearVotes: parseRedisHash(rawVotes),
      deathmatchWins: parseRedisHash(rawDmWins),
      deathmatchCompleted: Number(rawDmTotal) || 0,
    };
  }
  return readLocalDelta();
}

function seedVotesForSong(seedWeight: number): number {
  return Math.max(10, Math.round(seedWeight * 12));
}

export function buildYearRanking(
  year: number,
  voteDeltas: Record<string, number>
): YearRanking {
  const songs = getSongsByYear(year);
  const counts = songs.map((song) => {
    const base = seedVotesForSong(song.seedWeight);
    const delta = voteDeltas[song.id] ?? 0;
    return {
      songId: song.id,
      votes: Math.max(0, base + delta),
    };
  });
  const totalVotes = counts.reduce((acc, c) => acc + c.votes, 0) || 1;
  const stats: SongVoteStat[] = counts
    .map((c) => ({
      songId: c.songId,
      votes: c.votes,
      percentage: Number(((c.votes / totalVotes) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.votes - a.votes);

  return { year, totalVotes, songs: stats };
}

export async function recordYearVote(
  year: number,
  songId: string,
  previousSongId?: string
): Promise<YearRanking> {
  const song = getSongById(songId);
  if (!song || song.year !== year) {
    throw new Error("Invalid songId or year");
  }

  const prevValid =
    previousSongId &&
    previousSongId !== songId &&
    getSongById(previousSongId)?.year === year
      ? previousSongId
      : undefined;

  const cfg = getRedisConfig();
  if (cfg) {
    if (previousSongId !== songId) {
      await redisCommand(["HINCRBY", "saveone:sng:votes", songId, 1]);
      if (prevValid) {
        await redisCommand(["HINCRBY", "saveone:sng:votes", prevValid, -1]);
      }
    }
    const delta = await loadDeltaStore();
    return buildYearRanking(year, delta.yearVotes);
  }

  const delta = await readLocalDelta();
  if (previousSongId !== songId) {
    delta.yearVotes[songId] = (delta.yearVotes[songId] ?? 0) + 1;
    if (prevValid) {
      delta.yearVotes[prevValid] = (delta.yearVotes[prevValid] ?? 0) - 1;
    }
    await writeLocalDelta(delta);
  }
  return buildYearRanking(year, delta.yearVotes);
}

export async function recordDeathmatchResult(
  winnerId: string,
  matchWins: string[]
): Promise<void> {
  if (!getSongById(winnerId)) {
    throw new Error("Invalid winnerId");
  }

  const uniqueWins = Array.from(
    new Set([winnerId, ...matchWins.filter((id) => Boolean(getSongById(id)))])
  );

  const cfg = getRedisConfig();
  if (cfg) {
    await Promise.all([
      redisCommand(["INCR", "saveone:sng:dm_completed"]),
      redisCommand(["HINCRBY", "saveone:sng:dm_wins", winnerId, 3]),
      ...uniqueWins
        .filter((id) => id !== winnerId)
        .map((id) => redisCommand(["HINCRBY", "saveone:sng:dm_wins", id, 1])),
    ]);
    return;
  }

  const delta = await readLocalDelta();
  delta.deathmatchCompleted += 1;
  delta.deathmatchWins[winnerId] = (delta.deathmatchWins[winnerId] ?? 0) + 3;
  for (const id of uniqueWins) {
    if (id !== winnerId) {
      delta.deathmatchWins[id] = (delta.deathmatchWins[id] ?? 0) + 1;
    }
  }
  await writeLocalDelta(delta);
}

export async function getFullRankings(): Promise<RankingsPayload> {
  const delta = await loadDeltaStore();

  const years: YearRanking[] = YEARS.map((year) =>
    buildYearRanking(year, delta.yearVotes)
  );

  const decades: DecadeWinner[] = DECADES.map((d) => {
    let bestSongId = "";
    let bestVotes = -1;
    for (const yr of years) {
      if (yr.year >= d.startYear && yr.year <= d.endYear) {
        const leader = yr.songs[0];
        if (leader && leader.votes > bestVotes) {
          bestVotes = leader.votes;
          bestSongId = leader.songId;
        }
      }
    }
    return {
      decade: d.label,
      startYear: d.startYear,
      endYear: d.endYear,
      songId: bestSongId,
      votes: Math.max(0, bestVotes),
    };
  });

  // Baseline deathmatch leaderboard from top iconic anthems + live recorded wins
  const baseCompleted = 1420;
  const totalCompleted = baseCompleted + delta.deathmatchCompleted;
  const scored = CATALOG.map((song) => {
    const seedDm = song.seedWeight >= 34 ? Math.round((song.seedWeight - 28) * 14) : 0;
    const live = delta.deathmatchWins[song.id] ?? 0;
    const wins = seedDm + live;
    return { songId: song.id, wins };
  })
    .filter((item) => item.wins > 0)
    .sort((a, b) => b.wins - a.wins)
    .slice(0, 20);

  const maxWins = scored[0]?.wins || 1;
  const entries: DeathmatchGlobalEntry[] = scored.map((item) => ({
    songId: item.songId,
    wins: item.wins,
    winRate: Number(Math.min(96, 48 + (item.wins / maxWins) * 44).toFixed(1)),
  }));

  return {
    decades,
    years,
    deathmatch: {
      totalCompleted,
      entries,
    },
  };
}
