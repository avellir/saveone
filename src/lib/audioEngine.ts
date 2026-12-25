import { getSongClipUrl } from "@/data/catalog";

export interface AudioStateSnapshot {
  playingSongId: string | null;
  isPaused: boolean;
  progress: number; // 0..1
  isDemoFallback: boolean;
}

type Listener = (snapshot: AudioStateSnapshot) => void;
type EndCallback = (songId: string) => void;

const CLIP_DURATION_SEC = 20;

function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Singleton audio controller that plays self-hosted 20-second MP3 chorus clips
 * from `/media/clips/<songId>.mp3` (or NEXT_PUBLIC_MEDIA_BASE_URL) and falls
 * back gracefully to a unique Web Audio musical synth preview whenever a clip
 * file has not been uploaded yet.
 */
class SaveOneAudioEngine {
  private audio: HTMLAudioElement | null = null;
  private preloaded = new Map<string, HTMLAudioElement>();
  private missingClips = new Set<string>();
  private volume = 0.625;
  private muted = false;

  private currentSongId: string | null = null;
  private isPaused = false;
  private progress = 0;
  private isDemoFallback = false;

  private listeners = new Set<Listener>();
  private onEndedCb: EndCallback | null = null;

  // Web Audio synth fallback state
  private audioCtx: AudioContext | null = null;
  private synthGain: GainNode | null = null;
  private synthTimer: number | null = null;
  private synthProgressTimer: number | null = null;
  private synthStartTime = 0;
  private synthElapsedMs = 0;
  private synthDurationMs = 7000; // crisp 7s demo audition when real MP3 is absent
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
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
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

  private applyVolume(): void {
    const effective = this.muted ? 0 : this.volume;
    if (this.audio) {
      this.audio.volume = effective;
    }
    if (this.synthGain && this.audioCtx) {
      this.synthGain.gain.setTargetAtTime(effective * 0.22, this.audioCtx.currentTime, 0.03);
    }
  }

  preload(songId: string): void {
    if (typeof window === "undefined") return;
    if (this.missingClips.has(songId) || this.preloaded.has(songId)) return;
    const el = new Audio();
    el.preload = "auto";
    el.src = getSongClipUrl(songId);
    el.onerror = () => {
      this.missingClips.add(songId);
      this.preloaded.delete(songId);
    };
    this.preloaded.set(songId, el);
    // Keep cache lean
    if (this.preloaded.size > 14) {
      const firstKey = this.preloaded.keys().next().value;
      if (firstKey) this.preloaded.delete(firstKey);
    }
  }

  async play(
    songId: string,
    options?: { onEnded?: EndCallback; demoDurationMs?: number }
  ): Promise<void> {
    if (typeof window === "undefined") return;

    this.stopInternal(false);
    const token = ++this.playToken;
    this.currentSongId = songId;
    this.isPaused = false;
    this.progress = 0;
    this.onEndedCb = options?.onEnded ?? null;
    this.synthDurationMs = options?.demoDurationMs ?? 6500;

    if (this.missingClips.has(songId)) {
      this.startSynthFallback(songId, token);
      return;
    }

    this.isDemoFallback = false;
    this.emit();

    const clipUrl = getSongClipUrl(songId);
    const cached = this.preloaded.get(songId);
    const audio = cached ?? new Audio(clipUrl);
    if (cached) {
      this.preloaded.delete(songId);
    }

    audio.currentTime = 0;
    audio.volume = this.muted ? 0 : this.volume;
    this.audio = audio;

    audio.ontimeupdate = () => {
      if (this.playToken !== token || !this.audio) return;
      const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : CLIP_DURATION_SEC;
      this.progress = Math.min(1, audio.currentTime / dur);
      this.emit();
    };

    audio.onended = () => {
      if (this.playToken !== token) return;
      const cb = this.onEndedCb;
      this.currentSongId = null;
      this.isPaused = false;
      this.progress = 1;
      this.emit();
      cb?.(songId);
    };

    audio.onerror = () => {
      if (this.playToken !== token) return;
      this.missingClips.add(songId);
      this.audio = null;
      this.startSynthFallback(songId, token);
    };

    try {
      await audio.play();
    } catch {
      if (this.playToken !== token) return;
      // Either clip missing or autoplay blocked; check error/network state
      if (audio.error || audio.networkState === HTMLMediaElement.NETWORK_NO_SOURCE) {
        this.missingClips.add(songId);
        this.audio = null;
        this.startSynthFallback(songId, token);
      } else {
        // Autoplay restriction before user interaction: mark paused so user can click/Space
        this.isPaused = true;
        this.emit();
      }
    }
  }

  toggle(songId: string, options?: { onEnded?: EndCallback }): void {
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
    if (this.audio) {
      this.audio.pause();
    }
    if (this.isDemoFallback) {
      this.synthElapsedMs += performance.now() - this.synthStartTime;
      this.clearSynthTimers();
    }
    this.emit();
  }

  resume(): void {
    if (!this.currentSongId || !this.isPaused) return;
    this.isPaused = false;
    if (this.audio) {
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
    if (this.audio) {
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
    this.synthElapsedMs = 0;
    this.synthStepIndex = 0;
    this.emit();
    this.resumeSynthLoop(songId, token);
  }

  private ensureAudioContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    try {
      if (!this.audioCtx) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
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
      [220, 261.63, 293.66, 329.63, 392.0, 440.0], // A minor warm synth
      [196, 233.08, 261.63, 293.66, 349.23, 392.0], // G minor post-punk
      [246.94, 293.66, 329.63, 369.99, 440.0, 493.88], // B minor pop
      [174.61, 207.65, 233.08, 261.63, 311.13, 349.23], // F minor hip-hop
    ];
    const scale = scales[hash % scales.length];
    const stepMs = 340 + (hash % 5) * 35;

    const triggerNote = () => {
      if (this.playToken !== token || this.isPaused) return;
      const ctx = this.ensureAudioContext();
      if (!ctx || !this.synthGain) return;
      const now = ctx.currentTime;
      const noteIdx = (hash + this.synthStepIndex * 3 + (this.synthStepIndex % 2)) % scale.length;
      const freq = scale[noteIdx];
      this.synthStepIndex++;

      const osc = ctx.createOscillator();
      const noteGain = ctx.createGain();
      osc.type = hash % 2 === 0 ? "triangle" : "sine";
      osc.frequency.setValueAtTime(freq, now);

      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.exponentialRampToValueAtTime(0.45, now + 0.03);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, now + stepMs / 1000 * 0.92);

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
