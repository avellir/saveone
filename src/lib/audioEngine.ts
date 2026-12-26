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

const FADE_IN_SEC = 0.85;
const FADE_OUT_SEC = 1.25;
const DEEZER_INTRO_SKIP_SEC = 12;

// Real-time loudness normalization targets YouTube's -14 LUFS broadcast level
const TARGET_RMS = 0.185; // ~ -14 LUFS post-compressor
const INITIAL_AUTO_GAIN = 0.48; // safe -6.4 dB start so loud iTunes/Deezer masters never blast on start
const MIN_AUTO_GAIN = 0.22; // up to -13 dB cut for ultra-loud masters
const MAX_AUTO_GAIN = 2.4; // up to +7.6 dB lift for quiet 1990s masters
const SILENCE_RMS_GATE = 0.015; // ignore silence/intro gaps below -36 dBFS
const LEVELER_INTERVAL_MS = 60;

// Tiny silent WAV used once on first user tap to unlock HTMLAudioElement on iPad/iOS Safari
const SILENT_WAV =
  "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

function isIOSHardwareVolumeDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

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
 * Uses ONE persistent gesture-unlocked HTMLAudioElement routed through a Web Audio
 * real-time loudness normalizer + broadcast limiter targeting -14 LUFS so YouTube,
 * iTunes, and Deezer tracks all play at a consistent volume on desktop & iPad/iOS.
 */
class SaveOneAudioEngine {
  private sharedAudio: HTMLAudioElement | null = null;
  private audioUnlocked = false;
  private activeAudio: HTMLAudioElement | null = null;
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

  // Shared Web Audio API context (used for both loudness normalizer & synth fallback)
  private audioCtx: AudioContext | null = null;
  private mediaSourceNode: MediaElementAudioSourceNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private analyserBuffer: Float32Array<ArrayBuffer> | null = null;
  private autoLevelGain: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private masterGain: GainNode | null = null;
  private webAudioConnected = false;

  // Real-time feed-forward RMS leveler & smooth envelope state
  private levelerTimer: number | null = null;
  private progressTimer: number | null = null;
  private smoothedRms = 0;
  private rmsSampleCount = 0;
  private currentAutoGain = INITIAL_AUTO_GAIN;
  private songGainCache = new Map<string, number>();

  // Web Audio synth fallback state
  private synthGain: GainNode | null = null;
  private synthTimer: number | null = null;
  private synthProgressTimer: number | null = null;
  private synthStartTime = 0;
  private synthElapsedMs = 0;
  private synthDurationMs = 6500;
  private synthStepIndex = 0;
  private playToken = 0;

  private getOrCreateSharedAudio(): HTMLAudioElement | null {
    if (typeof window === "undefined") return null;
    if (!this.sharedAudio) {
      const el = new Audio();
      el.crossOrigin = "anonymous";
      el.preload = "auto";
      el.setAttribute("playsinline", "true");
      this.sharedAudio = el;
    }
    return this.sharedAudio;
  }

  /**
   * Connects sharedAudio -> AnalyserNode (feed-forward tap) + autoLevelGain ->
   * DynamicsCompressorNode -> masterGain -> destination once AudioContext is running.
   * Only attaches when ctx.state === "running" so audio can never be silenced by a suspended context.
   */
  private connectWebAudioPipeline(audio: HTMLAudioElement): boolean {
    if (this.webAudioConnected) {
      if (this.audioCtx && this.audioCtx.state === "suspended") {
        void this.audioCtx.resume().catch(() => {});
      }
      return true;
    }
    const ctx = this.ensureAudioContext();
    if (!ctx || ctx.state !== "running") return false;

    try {
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.channelCount = 1;
      analyser.channelCountMode = "explicit";

      const autoGain = ctx.createGain();
      autoGain.gain.value = this.currentAutoGain;

      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 12;
      compressor.ratio.value = 3.5;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.2;

      const master = ctx.createGain();
      master.gain.value = this.computeMasterGain(this.currentFadeMultiplier);

      // Feed-forward tap: analyser measures raw unmodified signal RMS
      source.connect(analyser);
      // Audio path: auto-level -> gentle broadcast limiter -> master volume/fade -> speakers
      source.connect(autoGain);
      autoGain.connect(compressor);
      compressor.connect(master);
      master.connect(ctx.destination);

      this.mediaSourceNode = source;
      this.analyserNode = analyser;
      this.analyserBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.autoLevelGain = autoGain;
      this.compressorNode = compressor;
      this.masterGain = master;
      this.webAudioConnected = true;

      // Keep element volume at 1.0; masterGain now controls volume & fades (works on iPad too!)
      audio.volume = 1;
      return true;
    } catch {
      return false;
    }
  }

  private stopLeveler(): void {
    if (this.levelerTimer !== null) {
      window.clearInterval(this.levelerTimer);
      this.levelerTimer = null;
    }
    if (this.progressTimer !== null) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private startLeveler(songId: string, token: number): void {
    this.stopLeveler();
    const cachedGain = this.songGainCache.get(songId);
    this.currentAutoGain = cachedGain ?? INITIAL_AUTO_GAIN;
    this.smoothedRms = cachedGain ? TARGET_RMS / cachedGain : 0;
    this.rmsSampleCount = cachedGain ? 12 : 0;

    if (this.autoLevelGain && this.audioCtx) {
      this.autoLevelGain.gain.cancelScheduledValues(this.audioCtx.currentTime);
      this.autoLevelGain.gain.setValueAtTime(
        this.currentAutoGain,
        this.audioCtx.currentTime
      );
    }

    this.levelerTimer = window.setInterval(() => {
      if (
        this.playToken !== token ||
        this.isPaused ||
        !this.analyserNode ||
        !this.analyserBuffer ||
        !this.autoLevelGain ||
        !this.audioCtx ||
        this.audioCtx.state !== "running"
      ) {
        return;
      }

      this.analyserNode.getFloatTimeDomainData(this.analyserBuffer);
      let sumSq = 0;
      for (let i = 0; i < this.analyserBuffer.length; i++) {
        const s = this.analyserBuffer[i];
        sumSq += s * s;
      }
      const rawRms = Math.sqrt(sumSq / this.analyserBuffer.length);
      if (!Number.isFinite(rawRms) || rawRms < SILENCE_RMS_GATE) {
        return;
      }

      this.rmsSampleCount++;
      // Fast initial lock-in during the first ~1.2s, then smooth natural tracking
      const alpha = this.rmsSampleCount <= 20 ? 0.28 : 0.07;
      this.smoothedRms =
        this.smoothedRms === 0
          ? rawRms
          : this.smoothedRms * (1 - alpha) + rawRms * alpha;

      const targetGain = Math.max(
        MIN_AUTO_GAIN,
        Math.min(MAX_AUTO_GAIN, TARGET_RMS / this.smoothedRms)
      );
      const isCutting = targetGain < this.currentAutoGain;
      // Fast downward attack prevents loud drops from spiking; smooth lift sounds transparent
      const timeConstant = isCutting
        ? 0.06
        : this.rmsSampleCount <= 20
        ? 0.12
        : 0.28;

      this.currentAutoGain = targetGain;
      this.autoLevelGain.gain.setTargetAtTime(
        targetGain,
        this.audioCtx.currentTime,
        timeConstant
      );

      // Save stabilized loudness gain so replaying this track starts perfectly leveled
      if (this.rmsSampleCount >= 18) {
        this.songGainCache.set(songId, targetGain);
      }
    }, LEVELER_INTERVAL_MS);
  }

  /**
   * Call on user clicks/taps so iOS/iPadOS Safari keeps sharedAudio and AudioContext
   * unlocked and running across YouTube -> iTunes/Deezer -> YouTube transitions.
   */
  unlockFromUserGesture(): void {
    if (typeof window === "undefined") return;

    // Always ensure Web Audio context is created & resumed on user interaction
    const ctx = this.ensureAudioContext();
    if (ctx && ctx.state !== "running") {
      void ctx.resume().then(() => {
        if (this.sharedAudio && !this.webAudioConnected) {
          this.connectWebAudioPipeline(this.sharedAudio);
        }
      }).catch(() => {});
    }

    const el = this.getOrCreateSharedAudio();
    if (!el) return;

    if (ctx && ctx.state === "running" && !this.webAudioConnected) {
      this.connectWebAudioPipeline(el);
    }

    if (this.audioUnlocked) return;
    // Do not interrupt if active audio is already playing
    if (this.activeAudio) {
      this.audioUnlocked = true;
      return;
    }
    try {
      el.src = SILENT_WAV;
      el.volume = this.webAudioConnected ? 1 : 0;
      const p = el.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          this.audioUnlocked = true;
          if (!this.activeAudio) {
            el.pause();
          }
          if (this.audioCtx?.state === "running" && !this.webAudioConnected) {
            this.connectWebAudioPipeline(el);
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
    this.applyVolume(this.currentFadeMultiplier);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolume(this.currentFadeMultiplier);
  }

  /**
   * Computes matched output gain for Web Audio masterGain:
   * - On iPad/iOS, Apple ignores YouTube player.setVolume() and plays YouTube at 100% of -14 LUFS
   *   (controlled by hardware buttons), so Web Audio matches at 1.0 (0 when muted or slider at 0).
   * - On Desktop, applies a smooth perceptual curve matching YouTube's 0..100 slider.
   */
  private computeMasterGain(fadeMultiplier = 1): number {
    if (this.muted || this.volume <= 0.001) return 0;
    const base = isIOSHardwareVolumeDevice()
      ? 1
      : Math.pow(this.volume, 1.25);
    return Math.max(0, Math.min(1, base * fadeMultiplier));
  }

  private applyVolume(multiplier = 1): void {
    this.currentFadeMultiplier = multiplier;
    const masterLevel = this.computeMasterGain(multiplier);

    if (this.webAudioConnected && this.masterGain && this.audioCtx) {
      this.masterGain.gain.setTargetAtTime(
        masterLevel,
        this.audioCtx.currentTime,
        0.025
      );
      if (this.activeAudio) {
        this.activeAudio.volume = 1;
      }
    } else if (this.activeAudio) {
      // Fallback before Web Audio connects: apply safe -6.4 dB baseline attenuation to match YouTube
      this.activeAudio.volume = Math.max(
        0,
        Math.min(1, masterLevel * INITIAL_AUTO_GAIN)
      );
    }

    if (this.source === "youtube") {
      const effectiveMuted = this.muted || this.volume <= 0.001;
      youtubeBridge.setVolume(this.volume * 100 * multiplier);
      youtubeBridge.setMuted(effectiveMuted);
    }

    if (this.synthGain && this.audioCtx) {
      this.synthGain.gain.setTargetAtTime(
        masterLevel * 0.18,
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
    // Warm metadata/URL cache only (keep sharedAudio untouched for iPad autoplay unlock)
    if (!isCachedAudioFresh(songId)) {
      void resolveSongMediaClient(songId);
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

  private clearRevealSafetyTimer(): void {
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
          muted: this.muted || this.volume <= 0.001,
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
            finishTrack();
          },
          onFallbackNeeded: () => {
            if (this.playToken !== token) return;
            // Seamlessly fall back to our unlocked iTunes/Deezer audio
            void this.play(songId, { ...options, _skipYouTube: true });
          },
        });
        return;
      }
    }

    // 2. Local / Pre-Resolved iTunes / Deezer audio using the single gesture-unlocked HTMLAudioElement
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
      this.stopLeveler();
      this.failedUrls.add(candidateUrl);
      this.clearAudioHandlers(audio);
      this.activeAudio = null;
      if (!retriedFresh && previewSource === "deezer") {
        void this.play(songId, { ...options, _retriedFresh: true, _skipYouTube: true });
        return;
      }
      this.startSynthFallback(songId, token);
    };

    if (this.audioCtx && this.audioCtx.state === "suspended") {
      void this.audioCtx.resume().catch(() => {});
    }
    this.connectWebAudioPipeline(audio);

    this.clearAudioHandlers(audio);
    audio.pause();
    audio.src = candidateUrl;
    audio.currentTime = 0;
    this.activeAudio = audio;
    this.startLeveler(songId, token);
    // Start silent at 0.001 to guarantee zero click/pop before smooth 0.85s fade-in
    if (this.webAudioConnected && this.masterGain && this.audioCtx) {
      this.masterGain.gain.cancelScheduledValues(this.audioCtx.currentTime);
      this.masterGain.gain.setValueAtTime(0.001, this.audioCtx.currentTime);
    }
    this.applyVolume(0.02);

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
        this.applyVolume(Math.max(0.02, smooth));
      } else if (remaining < FADE_OUT_SEC) {
        const t = Math.max(0, Math.min(1, remaining / FADE_OUT_SEC));
        this.applyVolume(Math.pow(t, 1.5));
      } else if (this.currentFadeMultiplier < 0.99) {
        this.applyVolume(1);
      }

      const nextProgress = Math.min(1, elapsedInWindow / effectiveDur);
      if (Math.abs(nextProgress - this.progress) >= 0.004) {
        this.progress = nextProgress;
        this.emit();
      }
    };

    audio.ontimeupdate = updateEnvelopeAndProgress;
    this.progressTimer = window.setInterval(updateEnvelopeAndProgress, 60);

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
      if (this.playToken === token && !this.webAudioConnected) {
        this.connectWebAudioPipeline(audio);
      }
      if (this.playToken === token && shouldSkipIntro && !introApplied) {
        applyStartOffsetIfNeeded();
      }
    } catch {
      if (this.playToken !== token) return;
      if (audio.error || audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
        handleStreamFailure();
      } else if (isSequentialReveal) {
        // On strict mobile/iPad browsers if autoplay still rejects after a YouTube track,
        // don't freeze the reveal sequence forever — auto-advance cleanly after 3.5s
        this.isPaused = true;
        this.emit();
        this.clearRevealSafetyTimer();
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
    this.clearRevealSafetyTimer();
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
      if (this.audioCtx && this.audioCtx.state === "suspended") {
        void this.audioCtx.resume().catch(() => {});
      }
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
    this.onEndedCb = null;
    this.clearRevealSafetyTimer();
    this.stopLeveler();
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
        this.synthGain.gain.value = this.computeMasterGain(1) * 0.18;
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
        this.stopInternal(true);
        cb?.(songId);
      }
    }, 80);
  }
}

export const audioEngine = new SaveOneAudioEngine();
