"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft } from "lucide-react";
import { END_YEAR, START_YEAR, YEARS, getSongsByYear } from "@/data/catalog";
import { audioEngine, type AudioStateSnapshot } from "@/lib/audioEngine";
import { DICTIONARY } from "@/lib/i18n";
import {
  clearPicks,
  loadDeathmatch,
  loadFastMode,
  loadLanguage,
  loadMuted,
  loadPicks,
  loadTutorialSeen,
  loadVolume,
  loadYouTubeMode,
  saveDeathmatch,
  saveFastMode,
  saveLanguage,
  saveMuted,
  savePicks,
  saveTutorialSeen,
  saveVolume,
  saveYouTubeMode,
} from "@/lib/storage";
import type {
  AppView,
  DeathmatchState,
  Language,
  RankingsPayload,
  SongVoteStat,
  UserPicks,
} from "@/types/game";
import { DeathmatchView } from "./DeathmatchView";
import { GlobalRankingsView } from "./GlobalRankingsView";
import { MainMenu } from "./MainMenu";
import { SkipToYearView } from "./SkipToYearView";
import { TutorialModal } from "./TutorialModal";
import { VinylBackdrop } from "./VinylBackdrop";
import { YearRound } from "./YearRound";
import { YourPicksView } from "./YourPicksView";
import { YouTubeMiniPlayer } from "./YouTubeMiniPlayer";

function shuffle<T>(items: T[]): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function createInitialDeathmatch(songIds: string[]): DeathmatchState {
  const shuffled = shuffle(Array.from(new Set(songIds)));
  if (shuffled.length === 1) {
    return {
      queue: [],
      nextRound: [],
      currentPair: null,
      history: [],
      winnerId: shuffled[0],
      completedAt: new Date().toISOString(),
    };
  }
  const [first, second, ...rest] = shuffled;
  return {
    queue: rest,
    nextRound: [],
    currentPair: [first, second],
    history: [],
    winnerId: null,
    completedAt: null,
  };
}

function advanceDeathmatchState(
  prev: DeathmatchState,
  keptId: string,
  eliminatedId: string
): DeathmatchState {
  const history = [
    ...prev.history,
    { round: prev.history.length + 1, keptId, eliminatedId },
  ];
  let queue = [...prev.queue];
  let nextRound = [...prev.nextRound, keptId];

  if (queue.length === 1) {
    nextRound = [...nextRound, queue[0]];
    queue = [];
  }

  if (queue.length >= 2) {
    const [a, b, ...rest] = queue;
    return {
      queue: rest,
      nextRound,
      currentPair: [a, b],
      history,
      winnerId: null,
      completedAt: null,
    };
  }

  if (nextRound.length === 1) {
    return {
      queue: [],
      nextRound: [],
      currentPair: null,
      history,
      winnerId: nextRound[0],
      completedAt: new Date().toISOString(),
    };
  }

  const promoted = shuffle(nextRound);
  const [a, b, ...rest] = promoted;
  return {
    queue: rest,
    nextRound: [],
    currentPair: [a, b],
    history,
    winnerId: null,
    completedAt: null,
  };
}

function computeLocalFallbackStats(year: number, pickedSongId: string): SongVoteStat[] {
  const songs = getSongsByYear(year);
  const weighted = songs.map((s) => ({
    songId: s.id,
    votes: s.seedWeight * 12 + (s.id === pickedSongId ? 1 : 0),
  }));
  const total = weighted.reduce((acc, item) => acc + item.votes, 0) || 1;
  return weighted
    .map((item) => ({
      songId: item.songId,
      votes: item.votes,
      percentage: Number(((item.votes / total) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.votes - a.votes);
}

const emptySubscribe = () => () => {};

function SaveOneAppInner() {
  const [view, setView] = useState<AppView>("menu");
  const [activeYear, setActiveYear] = useState<number>(START_YEAR);
  const [lang, setLang] = useState<Language>(() => loadLanguage());
  const [picks, setPicks] = useState<UserPicks>(() => loadPicks());
  const [fastMode, setFastMode] = useState<boolean>(() => loadFastMode());
  const [volume, setVolume] = useState<number>(() => loadVolume());
  const [muted, setMuted] = useState<boolean>(() => loadMuted());
  const [youtubeMode, setYoutubeMode] = useState<boolean>(() => loadYouTubeMode());
  const [tutorialSeen, setTutorialSeen] = useState<boolean>(() => loadTutorialSeen());
  const [deathmatch, setDeathmatch] = useState<DeathmatchState | null>(() => loadDeathmatch());
  const [deathmatchStack, setDeathmatchStack] = useState<DeathmatchState[]>([]);
  const [rankings, setRankings] = useState<RankingsPayload | null>(null);
  const [audioState, setAudioState] = useState<AudioStateSnapshot>({
    playingSongId: null,
    isPaused: false,
    progress: 0,
    isDemoFallback: false,
    source: "none",
    youtubeMeta: null,
  });

  // Sync audio volume, mute, and YouTube Hook Mode with audio engine
  useEffect(() => {
    audioEngine.setVolume(volume);
    audioEngine.setMuted(muted);
    audioEngine.setYouTubeMode(youtubeMode);
  }, [volume, muted, youtubeMode]);

  // Subscribe to audio engine updates
  useEffect(() => {
    return audioEngine.subscribe(setAudioState);
  }, []);

  // Unlock persistent HTMLAudioElement on first tap/click for iPad/iOS Safari continuation
  useEffect(() => {
    const unlock = () => {
      audioEngine.unlockFromUserGesture();
    };
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("touchstart", unlock, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("touchstart", unlock);
    };
  }, []);

  // Global Spacebar pause/resume shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== "Space") return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "BUTTON")
      ) {
        return;
      }
      if (audioEngine.getSnapshot().playingSongId) {
        e.preventDefault();
        audioEngine.toggleCurrent();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const fetchRankings = useCallback(async () => {
    try {
      const res = await fetch("/api/rankings", { cache: "no-store" });
      if (res.ok) {
        const data = (await res.json()) as RankingsPayload;
        setRankings(data);
        return;
      }
    } catch {
      // Fall through to deterministic local fallback
    }
    const years = YEARS.map((year) => {
      const songs = computeLocalFallbackStats(year, "");
      const totalVotes = songs.reduce((sum, s) => sum + s.votes, 0);
      return { year, totalVotes, songs };
    });
    const decades = [
      { decade: "1990s", startYear: 1990, endYear: 1999 },
      { decade: "2000s", startYear: 2000, endYear: 2009 },
      { decade: "2010s", startYear: 2010, endYear: 2019 },
      { decade: "2020s", startYear: 2020, endYear: 2026 },
    ].map((d) => {
      let bestId = "";
      let bestVotes = -1;
      for (const yr of years) {
        if (yr.year >= d.startYear && yr.year <= d.endYear && yr.songs[0]) {
          if (yr.songs[0].votes > bestVotes) {
            bestVotes = yr.songs[0].votes;
            bestId = yr.songs[0].songId;
          }
        }
      }
      return { ...d, songId: bestId, votes: Math.max(0, bestVotes) };
    });
    setRankings({
      decades,
      years,
      deathmatch: { totalCompleted: 1420, entries: [] },
    });
  }, []);

  const openRankings = useCallback(() => {
    audioEngine.stop();
    setView("rankings");
    void fetchRankings();
  }, [fetchRankings]);

  const openDeathmatch = useCallback(() => {
    audioEngine.stop();
    setView("deathmatch");
    void fetchRankings();
  }, [fetchRankings]);

  const copy = DICTIONARY[lang];
  const picksCount = useMemo(() => Object.keys(picks).length, [picks]);
  const pickSongIds = useMemo(
    () => YEARS.map((y) => picks[y]).filter((id): id is string => Boolean(id)),
    [picks]
  );

  const goToMenu = useCallback(() => {
    audioEngine.stop();
    setView("menu");
  }, []);

  const handleLanguageChange = (next: Language) => {
    setLang(next);
    saveLanguage(next);
  };

  const handleToggleFastMode = () => {
    setFastMode((prev) => {
      const next = !prev;
      saveFastMode(next);
      return next;
    });
  };

  const handleVolumeChange = (val: number) => {
    setVolume(val);
    saveVolume(val);
    if (val > 0 && muted) {
      setMuted(false);
      saveMuted(false);
    }
  };

  const handleToggleMute = () => {
    setMuted((prev) => {
      const next = !prev;
      saveMuted(next);
      return next;
    });
  };

  const findNextUnpickedYear = useCallback(
    (currentPicks: UserPicks): number => {
      const next = YEARS.find((y) => !currentPicks[y]);
      return next ?? END_YEAR;
    },
    []
  );

  const handleContinue = () => {
    const nextYear = findNextUnpickedYear(picks);
    if (picksCount >= YEARS.length) {
      setView("picks");
      return;
    }
    setActiveYear(nextYear);
    setView("round");
  };

  const handleNewGame = () => {
    if (picksCount > 0 && !window.confirm(copy.confirmNewRun)) {
      return;
    }
    audioEngine.stop();
    clearPicks();
    saveDeathmatch(null);
    setPicks({});
    setDeathmatch(null);
    setDeathmatchStack([]);
    setActiveYear(START_YEAR);
    if (!tutorialSeen) {
      setView("tutorial");
    } else {
      setView("round");
    }
  };

  const handleTutorialContinue = () => {
    setTutorialSeen(true);
    saveTutorialSeen();
    setView("round");
  };

  const handleSaveSong = async (
    year: number,
    songId: string
  ): Promise<SongVoteStat[]> => {
    const previousSongId = picks[year];
    const nextPicks = { ...picks, [year]: songId };
    setPicks(nextPicks);
    savePicks(nextPicks);

    try {
      const res = await fetch("/api/votes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ year, songId, previousSongId }),
      });
      if (res.ok) {
        const data = (await res.json()) as { songs: SongVoteStat[] };
        return data.songs;
      }
    } catch {
      // Fall back locally if API unreachable
    }
    return computeLocalFallbackStats(year, songId);
  };

  const handleNextYear = useCallback(() => {
    audioEngine.stop();
    if (activeYear < END_YEAR) {
      setActiveYear((y) => y + 1);
    } else {
      setView("picks");
    }
  }, [activeYear]);

  const handlePrevYear = useCallback(() => {
    audioEngine.stop();
    if (activeYear > START_YEAR) {
      setActiveYear((y) => y - 1);
    }
  }, [activeYear]);

  const handleCreateDeathmatch = useCallback(() => {
    if (pickSongIds.length < 2) return;
    const fresh = createInitialDeathmatch(pickSongIds);
    setDeathmatch(fresh);
    setDeathmatchStack([]);
    saveDeathmatch(fresh);
  }, [pickSongIds]);

  const handleChooseDeathmatch = (keptId: string, eliminatedId: string) => {
    if (!deathmatch) return;
    setDeathmatchStack((stack) => [...stack, deathmatch]);
    const next = advanceDeathmatchState(deathmatch, keptId, eliminatedId);
    setDeathmatch(next);
    saveDeathmatch(next);

    if (next.winnerId) {
      void fetch("/api/deathmatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          winnerId: next.winnerId,
          matchWins: next.history.map((h) => h.keptId),
        }),
      }).then(() => fetchRankings());
    }
  };

  const handleUndoDeathmatch = () => {
    if (deathmatchStack.length === 0) return;
    const prev = deathmatchStack[deathmatchStack.length - 1];
    setDeathmatchStack((stack) => stack.slice(0, -1));
    setDeathmatch(prev);
    saveDeathmatch(prev);
  };

  const handleClearDeathmatch = () => {
    setDeathmatchStack([]);
    if (pickSongIds.length >= 2) {
      const fresh = createInitialDeathmatch(pickSongIds);
      setDeathmatch(fresh);
      saveDeathmatch(fresh);
    } else {
      setDeathmatch(null);
      saveDeathmatch(null);
    }
  };

  return (
    <div className="site-shell">
      <VinylBackdrop />

      <header className="top-bar">
        <div className="top-bar-left">
          {view !== "menu" ? (
            <button
              id="btn-top-back-menu"
              type="button"
              className="menu-btn menu-btn--ghost"
              onClick={goToMenu}
            >
              <ArrowLeft size={15} />
              {copy.backToMenu}
            </button>
          ) : (
            <div className="edition-pill">
              <span className="edition-pill__highlight">SNG</span>
              <span>{copy.editionBadge}</span>
            </div>
          )}
        </div>

        <div className="top-bar-right">
          <button
            id="btn-toggle-yt-hooks"
            type="button"
            className="yt-mode-toggle"
            aria-pressed={youtubeMode}
            title="Toggle YouTube IFrame Hook & Full-Song Mode vs Classic Audio"
            onClick={() => {
              setYoutubeMode((prev) => {
                const next = !prev;
                saveYouTubeMode(next);
                return next;
              });
            }}
          >
            <span className="yt-mode-dot" aria-hidden="true" />
            <span>YT HOOKS</span>
          </button>

          <div className="lang-switcher" role="group" aria-label="Language">
            {(["ru", "ua", "en"] as Language[]).map((code) => (
              <button
                key={code}
                id={`btn-lang-${code}`}
                type="button"
                className={`lang-btn ${lang === code ? "lang-btn--active" : ""}`}
                onClick={() => handleLanguageChange(code)}
              >
                {code.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      </header>

      {view === "menu" && (
        <MainMenu
          copy={copy}
          picksCount={picksCount}
          hasDeathmatchResult={Boolean(deathmatch?.winnerId)}
          onContinue={handleContinue}
          onNewGame={handleNewGame}
          onOpenDeathmatch={openDeathmatch}
          onOpenSkipToYear={() => setView("skip")}
          onOpenRankings={openRankings}
          onOpenYourPicks={() => setView("picks")}
        />
      )}

      {view === "tutorial" && (
        <>
          <MainMenu
            copy={copy}
            picksCount={picksCount}
            hasDeathmatchResult={Boolean(deathmatch?.winnerId)}
            onContinue={handleContinue}
            onNewGame={handleNewGame}
            onOpenDeathmatch={openDeathmatch}
            onOpenSkipToYear={() => setView("skip")}
            onOpenRankings={openRankings}
            onOpenYourPicks={() => setView("picks")}
          />
          <TutorialModal copy={copy} onContinue={handleTutorialContinue} />
        </>
      )}

      {view === "round" && (
        <YearRound
          key={activeYear}
          year={activeYear}
          copy={copy}
          fastMode={fastMode}
          onToggleFastMode={handleToggleFastMode}
          existingPickId={picks[activeYear]}
          volume={volume}
          muted={muted}
          onVolumeChange={handleVolumeChange}
          onToggleMute={handleToggleMute}
          audioState={audioState}
          onSaveSong={handleSaveSong}
          onNextYear={handleNextYear}
          onPrevYear={handlePrevYear}
        />
      )}

      {view === "skip" && (
        <SkipToYearView
          copy={copy}
          picks={picks}
          onSelectYear={(yr) => {
            setActiveYear(yr);
            setView("round");
          }}
        />
      )}

      {view === "picks" && (
        <YourPicksView
          copy={copy}
          picks={picks}
          audioState={audioState}
          onStartDeathmatch={openDeathmatch}
          onOpenRankings={openRankings}
          onJumpToYear={(yr) => {
            setActiveYear(yr);
            setView("round");
          }}
        />
      )}

      {view === "rankings" && (
        <GlobalRankingsView
          copy={copy}
          rankings={rankings}
          picks={picks}
          audioState={audioState}
        />
      )}

      {view === "deathmatch" && (
        <DeathmatchView
          copy={copy}
          state={deathmatch}
          availablePickIds={pickSongIds}
          audioState={audioState}
          globalDeathmatch={
            rankings?.deathmatch ?? { totalCompleted: 0, entries: [] }
          }
          onCreateNew={handleCreateDeathmatch}
          onChoose={handleChooseDeathmatch}
          onUndo={handleUndoDeathmatch}
          onClear={handleClearDeathmatch}
          onBackToMenu={goToMenu}
        />
      )}

      <YouTubeMiniPlayer audioState={audioState} enabled={youtubeMode} />
    </div>
  );
}

export function SaveOneApp() {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!isClient) {
    return (
      <div className="site-shell">
        <VinylBackdrop />
        <main className="home-screen">
          <h1 className="display-title display-title--hero">SNG MUSIC</h1>
        </main>
      </div>
    );
  }

  return <SaveOneAppInner />;
}
