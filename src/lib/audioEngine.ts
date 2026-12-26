import { getSongClipUrl } from "@/data/catalog";
import {
  getCachedSongMedia,
  isCachedAudioFresh,
  resolveSongMediaClient,
} from "@/lib/mediaResolver";
import type { MediaSource } from "@/lib/mediaServerResolver";
import { youtubeBridge } from "@/lib/youtubeBridge";
import { resolveYouTubeClient } from "@/lib/youtubeResolver";

export interface YouTubeMetaSnapshot {
  videoId: string;
  startSec: number;
  isRevealHook: boolean;
}

export interface AudioStateSnapshot {
  playingSongId: string | null;
  isPaused: boolean;
  progress: number; // 0..1
  isDemoFallback: boolean;
  source: MediaSource | "youtube" | "synth";
  youtubeMeta: YouTubeMetaSnapshot | null;
}

type Listener = (snapshot: AudioStateSnapshot) => void;
type EndCallback = (songId: string) => void;

const FADE_IN_SEC = 0.35;
const FADE_OUT_SEC = 0.65;
const DEEZER_INTRO_SKIP_SEC = 14;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Singleton audio controller playing:
 * 1) Official YouTube IFrame Mini-Player starting at exact chorusStartSec (when YT Hooks mode is ON)
 * 2) Self-hosted local clips (/media/clips/<id>.mp3)
 * 3) Pre-resolved & live iTunes official hook previews
 * 4) Deezer fallback previews (with smart 14s intro-skip & auto-refresh)
 * 5) Graceful Web Audio synth fallback if no audio is available
 */
class SaveOneAudioEngine {
  private audio: HTMLAudioElement | null = null;
  private preloaded = new Map<string, HTMLAudioElement>();
  private failedUrls = new Set<string>();
  private volume = 0.625;
  private muted = false;
  private youtubeMode = true;

  private currentSongId: string | null = null;
  private isPaused = false;
  private progress = 0;
  private isDemoFallback = false;
  private source: MediaSource | "youtube" | "synth" = "none";
  private youtubeMeta: YouTubeMetaSnapshot | null = null;

  private windowStartSec = 0;
  private windowDurationSec = 30;
  private capWindowEnd = false;

  private listeners = new Set<Listener>();
  private onEndedCb: EndCallback | null = null;

  // Web Audio synth fallback state
  private audioCtx: AudioContext | null = null;
  private synthGain: GainNode | null = null;
  private synthTimer: number | null = null;
  private synthProgressTimer: number | null = null;
  private synthStartTime = 0;
  private synthElapsedMs = 0;
  private synthDurationMs = 6500;
  private synthStepIndex = 0;
  private playToken = 0;

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  getSnapshot(): AudioStateSnapshot {
    return {
      playingSongId: this.currentSongId,
      isPaused: this.isPaused,
      progress: this.progress,
      isDemoFallback: this.isDemoFallback,
      source: this.source,
      youtubeMeta: this.youtubeMeta,
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  setYouTubeMode(enabled: boolean): void {
    if (this.youtubeMode === enabled) return;
    this.youtubeMode = enabled;
    if (!enabled && this.source === "youtube") {
      this.stop();
    }
  }

  setVolume(percent: number): void {
    this.volume = Math.max(0, Math.min(1, percent / 100));
    this.applyVolume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolume();
  }

  private applyVolume(multiplier = 1): void {
    const effective = this.muted
      ? 0
      : Math.max(0, Math.min(1, this.volume * multiplier));
    if (this.audio) {
      this.audio.volume = effective;
    }
    if (this.source === "youtube") {
      youtubeBridge.setVolume(this.volume * 100 * multiplier);
      youtubeBridge.setMuted(this.muted);
    }
    if (this.synthGain && this.audioCtx) {
      this.synthGain.gain.setTargetAtTime(
        effective * 0.22,
        this.audioCtx.currentTime,
        0.03
      );
    }
  }

  preload(songId: string): void {
    if (typeof window === "undefined") return;
    if (this.youtubeMode) {
      void resolveYouTubeClient(songId);
    }
    const cached = getCachedSongMedia(songId);
    const url = cached?.previewUrl;
    if (!url || this.failedUrls.has(url) || this.preloaded.has(songId)) return;

    const el = new Audio();
    el.preload = "auto";
    el.src = url;
    el.onerror = () => {
      this.failedUrls.add(url);
      this.preloaded.delete(songId);
    };
    this.preloaded.set(songId, el);
    if (this.preloaded.size > 14) {
      const firstKey = this.preloaded.keys().next().value;
      if (firstKey) this.preloaded.delete(firstKey);
    }
  }

  seek(fraction: number): void {
    if (!this.currentSongId) return;
    const clamped = Math.max(0, Math.min(0.99, fraction));

    if (this.source === "youtube") {
      youtubeBridge.seekFraction(clamped);
      this.progress = clamped;
      this.emit();
      return;
    }

    if (this.audio) {
      const rawDur =
        Number.isFinite(this.audio.duration) && this.audio.duration > 0
          ? this.audio.duration
          : this.windowStartSec + this.windowDurationSec;
      const effectiveDur = this.capWindowEnd
        ? Math.min(this.windowDurationSec, Math.max(1, rawDur - this.windowStartSec))
        : rawDur;
      const targetTime = this.windowStartSec + clamped * effectiveDur;
      try {
        this.audio.currentTime = Math.min(rawDur - 0.1, Math.max(0, targetTime));
      } catch {
        // Ignore if not yet seekable
      }
      this.progress = clamped;
      this.emit();
      return;
    }

    if (this.isDemoFallback) {
      this.synthElapsedMs = clamped * this.synthDurationMs;
      this.synthStartTime = performance.now();
      this.progress = clamped;
      this.emit();
    }
  }

  async play(
    songId: string,
    options?: {
      onEnded?: EndCallback;
      maxDurationSec?: number | null;
      skipDeezerIntro?: boolean;
      demoDurationMs?: number;
      _retriedFresh?: boolean;
      _skipYouTube?: boolean;
    }
  ): Promise<void> {
    if (typeof window === "undefined") return;

    this.stopInternal(false);
    const token = ++this.playToken;
    const maxDurationSec = options?.maxDurationSec ?? null;
    const skipDeezerIntro = options?.skipDeezerIntro ?? false;
    const retriedFresh = options?._retriedFresh ?? false;
    const skipYouTube = options?._skipYouTube ?? false;

    this.currentSongId = songId;
    this.isPaused = false;
    this.progress = 0;
    this.onEndedCb = options?.onEnded ?? null;
    this.synthDurationMs = options?.demoDurationMs ?? 6500;
    this.isDemoFallback = false;
    this.source = "none";
    this.youtubeMeta = null;
    this.windowStartSec = 0;
    this.windowDurationSec = maxDurationSec ?? 30;
    this.capWindowEnd = maxDurationSec !== null;
    this.emit();

    // 1. Official YouTube IFrame Mini-Player with exact chorusStartSec (when enabled)
    if (this.youtubeMode && !skipYouTube && youtubeBridge.hasHost()) {
      const yt = await resolveYouTubeClient(songId);
      if (this.playToken !== token) return;

      if (yt?.videoId) {
        this.source = "youtube";
        this.youtubeMeta = {
          videoId: yt.videoId,
          startSec: yt.startSec,
          isRevealHook: maxDurationSec !== null,
        };
        this.emit();

        await youtubeBridge.play({
          videoId: yt.videoId,
          fallbackVideoIds: yt.fallbackVideoIds,
          startSeconds: yt.startSec,
          maxDurationSec,
          volume: this.volume * 100,
          muted: this.muted,
          onProgress: (p) => {
            if (this.playToken !== token) return;
            this.progress = p;
            this.emit();
          },
          onPlayState: (paused) => {
            if (this.playToken !== token) return;
            this.isPaused = paused;
            this.emit();
          },
          onEnded: () => {
            if (this.playToken !== token) return;
            const cb = this.onEndedCb;
            this.currentSongId = null;
            this.isPaused = false;
            this.progress = 1;
            this.source = "none";
            this.youtubeMeta = null;
            this.emit();
            cb?.(songId);
          },
          onFallbackNeeded: () => {
            if (this.playToken !== token) return;
            // Seamlessly fall back to our working iTunes/Deezer audio
            void this.play(songId, { ...options, _skipYouTube: true });
          },
        });
        return;
      }
    }

    // 2. Local / Pre-Resolved iTunes / Deezer audio fallback
    const hasCustomMediaBase = Boolean(process.env.NEXT_PUBLIC_MEDIA_BASE_URL?.trim());
    let resolved = isCachedAudioFresh(songId)
      ? getCachedSongMedia(songId)
      : undefined;
    if (!resolved) {
      resolved =
        (await resolveSongMediaClient(songId, { forceFresh: retriedFresh })) ??
        undefined;
      if (this.playToken !== token) return;
    }

    const candidateUrl =
      resolved?.previewUrl ??
      (hasCustomMediaBase ? getSongClipUrl(songId) : null);

    if (!candidateUrl || this.failedUrls.has(candidateUrl)) {
      if (!retriedFresh && resolved?.previewSource === "deezer") {
        await this.play(songId, { ...options, _retriedFresh: true, _skipYouTube: true });
        return;
      }
      this.startSynthFallback(songId, token);
      return;
    }

    const previewSource: MediaSource = resolved?.previewSource ?? "local";
    this.source = previewSource;
    this.isDemoFallback = false;
    this.emit();

    const cachedEl = this.preloaded.get(songId);
    const audio =
      cachedEl && cachedEl.src === candidateUrl ? cachedEl : new Audio(candidateUrl);
    if (cachedEl) {
      this.preloaded.delete(songId);
    }

    const shouldSkipIntro = skipDeezerIntro && previewSource === "deezer";
    let introApplied = false;

    const applyStartOffsetIfNeeded = () => {
      if (introApplied || !shouldSkipIntro) return;
      const rawDur = audio.duration;
      if (Number.isFinite(rawDur) && rawDur > 0) {
        const cap = maxDurationSec ?? 10;
        const offset =
          rawDur > cap + 5
            ? Math.min(DEEZER_INTRO_SKIP_SEC, Math.max(0, rawDur - cap - 0.5))
            : 0;
        this.windowStartSec = offset;
        this.windowDurationSec = cap;
        introApplied = true;
        if (offset > 0) {
          try {
            audio.currentTime = offset;
          } catch {
            introApplied = false;
          }
        }
      }
    };

    audio.currentTime = 0;
    audio.volume = this.muted ? 0 : this.volume * 0.15;
    this.audio = audio;

    if (shouldSkipIntro) {
      if (audio.readyState >= 1) {
        applyStartOffsetIfNeeded();
      } else {
        audio.onloadedmetadata = () => {
          if (this.playToken !== token) return;
          applyStartOffsetIfNeeded();
        };
      }
    }

    const finishTrack = () => {
      if (this.playToken !== token) return;
      const cb = this.onEndedCb;
      if (this.audio) {
        this.audio.pause();
        this.audio = null;
      }
      this.currentSongId = null;
      this.isPaused = false;
      this.progress = 1;
      this.emit();
      cb?.(songId);
    };

    const handleStreamFailure = () => {
      if (this.playToken !== token) return;
      this.failedUrls.add(candidateUrl);
      this.audio = null;
      if (!retriedFresh && previewSource === "deezer") {
        void this.play(songId, { ...options, _retriedFresh: true, _skipYouTube: true });
        return;
      }
      this.startSynthFallback(songId, token);
    };

    audio.ontimeupdate = () => {
      if (this.playToken !== token || !this.audio) return;
      if (shouldSkipIntro && !introApplied) {
        applyStartOffsetIfNeeded();
      }

      const rawDur =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? audio.duration
          : this.windowStartSec + (maxDurationSec ?? 30);

      const startSec = this.windowStartSec;
      const effectiveDur =
        maxDurationSec !== null
          ? Math.min(maxDurationSec, Math.max(1, rawDur - startSec))
          : rawDur;
      this.windowDurationSec = effectiveDur;

      const elapsedInWindow = Math.max(0, audio.currentTime - startSec);

      if (maxDurationSec !== null && elapsedInWindow >= effectiveDur) {
        finishTrack();
        return;
      }

      const remaining = effectiveDur - elapsedInWindow;
      if (elapsedInWindow < FADE_IN_SEC) {
        this.applyVolume(Math.max(0.15, elapsedInWindow / FADE_IN_SEC));
      } else if (remaining < FADE_OUT_SEC) {
        this.applyVolume(Math.max(0.05, remaining / FADE_OUT_SEC));
      } else {
        this.applyVolume(1);
      }

      this.progress = Math.min(1, elapsedInWindow / effectiveDur);
      this.emit();
    };

    audio.onended = () => {
      finishTrack();
    };

    audio.onerror = () => {
      handleStreamFailure();
    };

    try {
      await audio.play();
      if (this.playToken === token && shouldSkipIntro && !introApplied) {
        applyStartOffsetIfNeeded();
      }
    } catch {
      if (this.playToken !== token) return;
      if (audio.error || audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
        handleStreamFailure();
      } else {
        this.isPaused = true;
        this.emit();
      }
    }
  }

  toggle(
    songId: string,
    options?: {
      onEnded?: EndCallback;
      maxDurationSec?: number | null;
      skipDeezerIntro?: boolean;
    }
  ): void {
    if (this.currentSongId === songId) {
      if (this.isPaused) {
        this.resume();
      } else {
        this.pause();
      }
      return;
    }
    void this.play(songId, options);
  }

  toggleCurrent(): void {
    if (!this.currentSongId) return;
    if (this.isPaused) {
      this.resume();
    } else {
      this.pause();
    }
  }

  pause(): void {
    if (!this.currentSongId || this.isPaused) return;
    this.isPaused = true;
    if (this.source === "youtube") {
      youtubeBridge.pause();
    } else if (this.audio) {
      this.audio.pause();
    } else if (this.isDemoFallback) {
      this.synthElapsedMs += performance.now() - this.synthStartTime;
      this.clearSynthTimers();
    }
    this.emit();
  }

  resume(): void {
    if (!this.currentSongId || !this.isPaused) return;
    this.isPaused = false;
    if (this.source === "youtube") {
      youtubeBridge.resume();
    } else if (this.audio) {
      void this.audio.play().catch(() => {
        this.isPaused = true;
        this.emit();
      });
    } else if (this.isDemoFallback) {
      this.resumeSynthLoop(this.currentSongId, this.playToken);
    }
    this.emit();
  }

  stop(): void {
    this.stopInternal(true);
  }

  private stopInternal(emitEvent: boolean): void {
    this.playToken++;
    this.onEndedCb = null;
    youtubeBridge.stop();
    if (this.audio) {
      this.audio.onloadedmetadata = null;
      this.audio.ontimeupdate = null;
      this.audio.onended = null;
      this.audio.onerror = null;
      this.audio.pause();
      this.audio = null;
    }
    this.clearSynthTimers();
    this.currentSongId = null;
    this.isPaused = false;
    this.progress = 0;
    this.isDemoFallback = false;
    this.source = "none";
    this.youtubeMeta = null;
    this.windowStartSec = 0;
    this.windowDurationSec = 30;
    this.capWindowEnd = false;
    if (emitEvent) {
      this.emit();
    }
  }

  private clearSynthTimers(): void {
    if (this.synthTimer !== null) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    if (this.synthProgressTimer !== null) {
      window.clearInterval(this.synthProgressTimer);
      this.synthProgressTimer = null;
    }
  }

  private startSynthFallback(songId: string, token: number): void {
    this.isDemoFallback = true;
    this.source = "synth";
    this.synthElapsedMs = 0;
    this.synthStepIndex = 0;
    this.emit();
    this.resumeSynthLoop(songId, token);
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    try {
      if (!this.audioCtx) {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!Ctx) return null;
        this.audioCtx = new Ctx();
        this.synthGain = this.audioCtx.createGain();
        this.synthGain.gain.value = (this.muted ? 0 : this.volume) * 0.22;
        this.synthGain.connect(this.audioCtx.destination);
      }
      if (this.audioCtx.state === "suspended") {
        void this.audioCtx.resume();
      }
      return this.audioCtx;
    } catch {
      return null;
    }
  }

  private resumeSynthLoop(songId: string, token: number): void {
    const hash = hashString(songId);
    const scales = [
      [220, 261.63, 293.66, 329.63, 392.0, 440.0],
      [196, 233.08, 261.63, 293.66, 349.23, 392.0],
      [246.94, 293.66, 329.63, 369.99, 440.0, 493.88],
      [174.61, 207.65, 233.08, 261.63, 311.13, 349.23],
    ];
    const scale = scales[hash % scales.length];
    const stepMs = 340 + (hash % 5) * 35;

    const triggerNote = () => {
      if (this.playToken !== token || this.isPaused) return;
      const ctx = this.ensureAudioContext();
      if (!ctx || !this.synthGain) return;
      const now = ctx.currentTime;
      const noteIdx =
        (hash + this.synthStepIndex * 3 + (this.synthStepIndex % 2)) % scale.length;
      const freq = scale[noteIdx];
      this.synthStepIndex++;

      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();
      osc.type = hash % 2 === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now);

      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.exponentialRampToValueAtTime(0.45, now + 0.03);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, (stepMs / 1000) * 0.92);

      osc.connect(noteGain);
      noteGain.connect(this.synthGain);
      osc.start(now);
      osc.stop(now + stepMs / 1000);
    };

    this.synthStartTime = performance.now();
    triggerNote();
    this.synthTimer = window.setInterval(triggerNote, stepMs);
    this.synthProgressTimer = window.setInterval(() => {
      if (this.playToken !== token || this.isPaused) return;
      const elapsed = this.synthElapsedMs + (performance.now() - this.synthStartTime);
      this.progress = Math.min(1, elapsed / this.synthDurationMs);
      this.emit();
      if (elapsed >= this.synthDurationMs) {
        const cb = this.onEndedCb;
        this.clearSynthTimers();
        this.currentSongId = null;
        this.isPaused = false;
        this.progress = 1;
        this.emit();
        cb?.(songId);
      }
    }, 80);
  }
}

export const audioEngine = new SaveOneAudioEngine();
