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
  isDemoFallback: boolean;
  source: MediaSource | "youtube" | "synth";
  youtubeMeta: YouTubeMetaSnapshot | null;
}

type Listener = (snapshot: AudioStateSnapshot) => void;
type EndCallback = (songId: string) => void;

const FADE_IN_SEC = 0.7;
const FADE_OUT_SEC = 1.0;
const DEEZER_INTRO_SKIP_SEC = 12;
// Clean transparent trim (-5.2 dB) so raw iTunes/Deezer masters match YouTube's -14 LUFS
// with ZERO compressor squashing or Web Audio distortion
const PREVIEW_LEVEL_TRIM = 0.55;

// Tiny silent WAV used once on first user tap to unlock HTMLAudioElement on iPad/iOS Safari
const SILENT_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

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
 * 4) Deezer fallback previews (with smart intro-skip & auto-refresh)
 * 5) Graceful Web Audio synth fallback if no audio is available
 *
 * Uses ONE persistent gesture-unlocked native HTMLAudioElement (unprocessed hi-fi output)
 * so transitions from YouTube -> iTunes/Deezer -> YouTube stay clean and reliable on desktop & iPad.
 */
class SaveOneAudioEngine {
  private sharedAudio: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  private activeAudio: HTMLAudioElement | null = null;
  private progressTimer: number | null = null;
  private revealSafetyTimer: number | null = null;
  private failedUrls = new Set<string>();
  private volume = 0.625;
  private muted = false;
  private youtubeMode = true;
  private currentFadeMultiplier = 1;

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

  // Web Audio synth fallback state (only created if a song has no real audio)
  private audioCtx: AudioContext | null = null;
  private synthGain: GainNode | null = null;
  private synthTimer: number | null = null;
  private synthProgressTimer: number | null = null;
  private synthStartTime = 0;
  private synthElapsedMs = 0;
  private synthDurationMs = 6500;
  private synthStepIndex = 0;
  private playToken = 0;
  private lookup: AbortController | null = null;
  private videoLookup: AbortController | null = null;

  private getOrCreateSharedAudio(): HTMLAudioElement | null {
    if (typeof window === "undefined") return null;
    if (!this.sharedAudio) {
      const el = new Audio();
      el.preload = "auto";
      el.setAttribute("playsinline", "true");
      this.sharedAudio = el;
    }
    return this.sharedAudio;
  }

  /**
   * Call on user clicks/taps so iOS/iPadOS Safari keeps sharedAudio unlocked
   * when transitioning automatically from YouTube -> iTunes/Deezer.
   */
  unlockFromUserGesture(): void {
    if (typeof window === "undefined" || this.audioUnlocked) return;
    const el = this.getOrCreateSharedAudio();
    if (!el) return;
    if (this.activeAudio) {
      this.audioUnlocked = true;
      return;
    }
    try {
      el.src = SILENT_WAV;
      el.volume = 0;
      const p = el.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          this.audioUnlocked = true;
          if (!this.activeAudio) {
            el.pause();
          }
        }).catch(() => {
          // Will retry on next user tap
        });
      }
    } catch {
      // ignore
    }
  }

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
      isDemoFallback: this.isDemoFallback,
      source: this.source,
      youtubeMeta: this.youtubeMeta,
    };
  }

  // Time updates are local to the visible scrubber. The app subscribes only
  // to track, source and playback state changes.
  private progressListeners = new Set<() => void>();
  readonly getProgress = () => this.progress;
  readonly subscribeProgress = (notify: () => void) => {
    this.progressListeners.add(notify);
    return () => { this.progressListeners.delete(notify); };
  };

  private emitProgress(): void {
    for (const notify of this.progressListeners) notify();
  }

  private emit(): void {
    this.emitProgress();
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  setYouTubeMode(enabled: boolean): void {
    if (this.youtubeMode === enabled) return;
    this.youtubeMode = enabled;
    if (!enabled) this.videoLookup?.abort();
    if (!enabled && this.source === "youtube") {
      this.stop();
    }
  }

  setVolume(percent: number): void {
    this.volume = Math.max(0, Math.min(1, percent / 100));
    this.applyVolume(this.currentFadeMultiplier);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolume(this.currentFadeMultiplier);
  }

  private applyVolume(multiplier = 1): void {
    this.currentFadeMultiplier = multiplier;
    const effectiveMuted = this.muted || this.volume <= 0.001;
    const previewVol = effectiveMuted
      ? 0
      : Math.max(0, Math.min(1, this.volume * PREVIEW_LEVEL_TRIM * multiplier));

    if (this.activeAudio) {
      this.activeAudio.muted = effectiveMuted;
      this.activeAudio.volume = previewVol;
    }

    if (this.source === "youtube") {
      youtubeBridge.setVolume(this.volume * 100);
      youtubeBridge.setMuted(effectiveMuted);
    }

    if (this.synthGain && this.audioCtx) {
      this.synthGain.gain.setTargetAtTime(
        previewVol * 0.25,
        this.audioCtx.currentTime,
        0.03
      );
    }
  }

  seek(fraction: number): void {
    if (!this.currentSongId) return;
    const clamped = Math.max(0, Math.min(0.99, fraction));

    if (this.source === "youtube") {
      youtubeBridge.seekFraction(clamped);
      this.progress = clamped;
      this.emitProgress();
      return;
    }

    if (this.activeAudio) {
      const rawDur =
        Number.isFinite(this.activeAudio.duration) && this.activeAudio.duration > 0
          ? this.activeAudio.duration
          : this.windowStartSec + this.windowDurationSec;
      const effectiveDur = this.capWindowEnd
        ? Math.min(this.windowDurationSec, Math.max(1, rawDur - this.windowStartSec))
        : rawDur;
      const targetTime = this.windowStartSec + clamped * effectiveDur;
      try {
        this.activeAudio.currentTime = Math.min(rawDur - 0.1, Math.max(0, targetTime));
      } catch {
        // Ignore if not yet seekable
      }
      this.progress = clamped;
      this.emitProgress();
      return;
    }

    if (this.isDemoFallback) {
      this.synthElapsedMs = clamped * this.synthDurationMs;
      this.synthStartTime = performance.now();
      this.progress = clamped;
      this.emitProgress();
    }
  }

  private clearTimers(): void {
    if (this.progressTimer !== null) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
    if (this.revealSafetyTimer !== null) {
      window.clearTimeout(this.revealSafetyTimer);
      this.revealSafetyTimer = null;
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
    const lookup = new AbortController();
    this.lookup = lookup;
    const maxDurationSec = options?.maxDurationSec ?? null;
    const skipDeezerIntro = options?.skipDeezerIntro ?? false;
    const retriedFresh = options?._retriedFresh ?? false;
    const skipYouTube = options?._skipYouTube ?? false;
    const isSequentialReveal = Boolean(options?.onEnded && maxDurationSec !== null);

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

    const finishTrack = () => {
      if (this.playToken !== token) return;
      const cb = this.onEndedCb;
      this.stopInternal(true);
      cb?.(songId);
    };

    // 1. Official YouTube IFrame Mini-Player with exact chorusStartSec (when enabled)
    if (this.youtubeMode && !skipYouTube && youtubeBridge.hasHost()) {
      const startedAt = performance.now();
      const readyBackup = Boolean(isCachedAudioFresh(songId) && getCachedSongMedia(songId)?.previewUrl);
      const budget = isSequentialReveal && readyBackup ? 4000 : 6500;
      const videoLookup = new AbortController();
      this.videoLookup = videoLookup;
      const timeout = window.setTimeout(
        () => videoLookup.abort(), readyBackup && isSequentialReveal ? 1500 : 3500
      );
      const yt = await resolveYouTubeClient(songId, videoLookup.signal);
      window.clearTimeout(timeout);
      if (this.videoLookup === videoLookup) this.videoLookup = null;
      if (this.playToken !== token) return;

      const startupBudgetMs = budget - (performance.now() - startedAt);
      if (this.youtubeMode && yt?.videoId && startupBudgetMs > 0) {
        this.source = "youtube";
        this.youtubeMeta = {
          videoId: yt.videoId,
          startSec: yt.startSec,
          isRevealHook: maxDurationSec !== null,
        };
        this.emit();

        await youtubeBridge.play({
          startupBudgetMs,
          videoId: yt.videoId,
          fallbackVideoIds: yt.fallbackVideoIds,
          fallbackStarts: yt.fallbackStarts,
          onCandidate: (videoId, startSec) => {
            if (this.playToken !== token || !this.youtubeMeta) return;
            this.youtubeMeta = { ...this.youtubeMeta, videoId, startSec };
            this.emit();
          },
          startSeconds: yt.startSec,
          maxDurationSec,
          volume: this.volume * 100,
          muted: this.muted || this.volume <= 0.001,
          onProgress: (p) => {
            if (this.playToken !== token) return;
            this.progress = p;
            this.emitProgress();
          },
          onPlayState: (paused) => {
            if (this.playToken !== token) return;
            this.isPaused = paused;
            this.emit();
          },
          onEnded: () => {
            finishTrack();
          },
          onFallbackNeeded: () => {
            if (this.playToken !== token) return;
            void this.play(songId, { ...options, _skipYouTube: true });
          },
        });
        return;
      }
    }

    // 2. Local / Pre-Resolved iTunes / Deezer audio using clean native HTMLAudioElement
    const hasCustomMediaBase = Boolean(process.env.NEXT_PUBLIC_MEDIA_BASE_URL?.trim());
    let resolved = isCachedAudioFresh(songId)
      ? getCachedSongMedia(songId)
      : undefined;
    if (!resolved) {
      resolved =
        (await resolveSongMediaClient(songId, { forceFresh: retriedFresh, signal: lookup.signal })) ??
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

    const audio = this.getOrCreateSharedAudio();
    if (!audio) return;

    const previewSource: MediaSource = resolved?.previewSource ?? "local";
    this.source = previewSource;
    this.isDemoFallback = false;
    this.emit();

    const shouldSkipIntro = skipDeezerIntro && previewSource === "deezer";
    let introApplied = false;

    const applyStartOffsetIfNeeded = () => {
      if (introApplied || !shouldSkipIntro) return;
      const rawDur = audio.duration;
      if (Number.isFinite(rawDur) && rawDur > 0) {
        const cap = maxDurationSec ?? 15;
        const offset =
          rawDur > cap + 4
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

    const handleStreamFailure = () => {
      if (this.playToken !== token) return;
      this.clearTimers();
      this.failedUrls.add(candidateUrl);
      this.clearAudioHandlers(audio);
      this.activeAudio = null;
      if (!retriedFresh && previewSource === "deezer") {
        void this.play(songId, { ...options, _retriedFresh: true, _skipYouTube: true });
        return;
      }
      this.startSynthFallback(songId, token);
    };

    this.clearAudioHandlers(audio);
    audio.pause();
    audio.src = candidateUrl;
    audio.currentTime = 0;
    this.activeAudio = audio;
    this.applyVolume(0.08);

    if (shouldSkipIntro) {
      audio.onloadedmetadata = () => {
        if (this.playToken !== token) return;
        applyStartOffsetIfNeeded();
      };
    }

    const updateEnvelopeAndProgress = () => {
      if (this.playToken !== token || this.activeAudio !== audio || this.isPaused) {
        return;
      }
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

      const remaining = Math.max(0, effectiveDur - elapsedInWindow);
      if (elapsedInWindow < FADE_IN_SEC) {
        const t = Math.max(0, Math.min(1, elapsedInWindow / FADE_IN_SEC));
        const smooth = t * t * (3 - 2 * t);
        this.applyVolume(Math.max(0.08, smooth));
      } else if (remaining < FADE_OUT_SEC) {
        const t = Math.max(0, Math.min(1, remaining / FADE_OUT_SEC));
        this.applyVolume(Math.pow(t, 1.45));
      } else if (this.currentFadeMultiplier < 0.99) {
        this.applyVolume(1);
      }

      const nextProgress = Math.min(1, elapsedInWindow / effectiveDur);
      if (Math.abs(nextProgress - this.progress) >= 0.005) {
        this.progress = nextProgress;
        this.emitProgress();
      }
    };

    audio.ontimeupdate = updateEnvelopeAndProgress;
    this.progressTimer = window.setInterval(updateEnvelopeAndProgress, 70);

    audio.onended = () => {
      finishTrack();
    };

    audio.onerror = () => {
      handleStreamFailure();
    };

    // Safety net during sequential reveal so a stalled stream can NEVER freeze card progression
    if (isSequentialReveal && maxDurationSec !== null) {
      this.revealSafetyTimer = window.setTimeout(() => {
        if (this.playToken !== token || this.isPaused) return;
        finishTrack();
      }, (maxDurationSec + 6) * 1000);
    }

    try {
      await audio.play();
      this.audioUnlocked = true;
      if (this.playToken === token && shouldSkipIntro && !introApplied) {
        applyStartOffsetIfNeeded();
      }
    } catch {
      if (this.playToken !== token) return;
      if (audio.error || audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
        handleStreamFailure();
      } else if (isSequentialReveal) {
        this.isPaused = true;
        this.emit();
        this.clearTimers();
        this.revealSafetyTimer = window.setTimeout(() => {
          if (this.playToken !== token) return;
          finishTrack();
        }, 3500);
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
    this.unlockFromUserGesture();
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
    if (this.revealSafetyTimer !== null) {
      window.clearTimeout(this.revealSafetyTimer);
      this.revealSafetyTimer = null;
    }
    if (this.source === "youtube") {
      youtubeBridge.pause();
    } else if (this.activeAudio) {
      this.activeAudio.pause();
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
    } else if (this.activeAudio) {
      void this.activeAudio.play().catch(() => {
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

  private clearAudioHandlers(audio: HTMLAudioElement): void {
    audio.onloadedmetadata = null;
    audio.ontimeupdate = null;
    audio.onended = null;
    audio.onerror = null;
  }

  private stopInternal(emitEvent: boolean): void {
    this.playToken++;
    this.videoLookup?.abort();
    this.videoLookup = null;
    this.lookup?.abort();
    this.lookup = null;
    this.onEndedCb = null;
    this.clearTimers();
    youtubeBridge.stop();
    if (this.activeAudio) {
      this.clearAudioHandlers(this.activeAudio);
      this.activeAudio.pause();
      this.activeAudio = null;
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
        this.synthGain.gain.value = (this.muted ? 0 : this.volume) * 0.2;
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
      this.emitProgress();
      if (elapsed >= this.synthDurationMs) {
        const cb = this.onEndedCb;
        this.stopInternal(true);
        cb?.(songId);
      }
    }, 80);
  }
}

export const audioEngine = new SaveOneAudioEngine();
