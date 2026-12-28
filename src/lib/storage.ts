import { getSongById } from "@/data/catalog";
import type { DeathmatchState, Language, UserPicks } from "@/types/game";

const KEYS = {
  picks: "saveone_sng_picks_v1",
  fastMode: "saveone_sng_fast_mode_v1",
  volume: "saveone_sng_volume_v1",
  muted: "saveone_sng_muted_v1",
  lang: "saveone_sng_lang_v1",
  tutorialSeen: "saveone_sng_tutorial_seen_v1",
  deathmatch: "saveone_sng_deathmatch_v1",
} as const;

function safeGet(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore quota errors
  }
}

function safeRemove(key: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function loadPicks(): UserPicks {
  const raw = safeGet(KEYS.picks);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    const out: UserPicks = {};
    for (const [k, v] of Object.entries(parsed)) {
      const year = Number(k);
      if (Number.isInteger(year) && typeof v === "string" && getSongById(v)?.year === year) {
        out[year] = v;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function savePicks(picks: UserPicks): void {
  safeSet(KEYS.picks, JSON.stringify(picks));
}

export function clearPicks(): void {
  safeRemove(KEYS.picks);
}

export function loadFastMode(): boolean {
  return safeGet(KEYS.fastMode) === "true";
}

export function saveFastMode(enabled: boolean): void {
  safeSet(KEYS.fastMode, String(enabled));
}

export function loadVolume(): number {
  const raw = safeGet(KEYS.volume);
  if (!raw) return 62.5;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : 62.5;
}

export function saveVolume(volume: number): void {
  safeSet(KEYS.volume, String(volume));
}

export function loadMuted(): boolean {
  return safeGet(KEYS.muted) === "true";
}

export function saveMuted(muted: boolean): void {
  safeSet(KEYS.muted, String(muted));
}

export function loadLanguage(): Language {
  const raw = safeGet(KEYS.lang);
  if (raw === "ru" || raw === "ua" || raw === "en") return raw;
  if (typeof navigator !== "undefined") {
    const nav = navigator.language.toLowerCase();
    if (nav.startsWith("uk")) return "ua";
    if (nav.startsWith("ru")) return "ru";
  }
  return "ru";
}

export function saveLanguage(lang: Language): void {
  safeSet(KEYS.lang, lang);
}

export function loadTutorialSeen(): boolean {
  return safeGet(KEYS.tutorialSeen) === "true";
}

export function saveTutorialSeen(): void {
  safeSet(KEYS.tutorialSeen, "true");
}

export function loadDeathmatch(): DeathmatchState | null {
  const raw = safeGet(KEYS.deathmatch);
  if (!raw) return null;
  try {
    const state = JSON.parse(raw) as DeathmatchState;
    const ids = [
      ...state.queue, ...state.nextRound, ...(state.currentPair ?? []),
      ...state.history.flatMap((match) => [match.keptId, match.eliminatedId]),
      ...(state.winnerId ? [state.winnerId] : []),
    ];
    return ids.every((id) => getSongById(id)) ? state : null;
  } catch {
    return null;
  }
}

export function saveDeathmatch(state: DeathmatchState | null): void {
  if (!state) {
    safeRemove(KEYS.deathmatch);
    return;
  }
  safeSet(KEYS.deathmatch, JSON.stringify(state));
}

export function loadYouTubeMode(): boolean {
  const raw = safeGet("saveone_sng_yt_mode_v1");
  return raw === null ? true : raw === "true";
}

export function saveYouTubeMode(enabled: boolean): void {
  safeSet("saveone_sng_yt_mode_v1", String(enabled));
}
