declare global {
  interface Window {
    YT?: {
      Player: new (
        element: HTMLElement | string,
        options: {
          width?: number | string;
          height?: number | string;
          videoId?: string;
          playerVars?: Record<string, number | string>;
          events?: {
            onReady?: (e: { target: YTPlayerInstance }) => void;
            onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
            onError?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState: {
        UNSTARTED: number;
        ENDED: number;
        PLAYING: number;
        PAUSED: number;
        BUFFERING: number;
        CUED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

interface YTPlayerInstance {
  loadVideoById(args: {
    videoId: string;
    startSeconds?: number;
  }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData?: () => { video_id?: string };
  destroy(): void;
}

export interface YouTubePlayRequest {
  startupBudgetMs: number;
  videoId: string;
  fallbackVideoIds: string[];
  fallbackStarts?: Record<string, number>;
  onCandidate?: (videoId: string, startSec: number) => void;
  startSeconds: number;
  maxDurationSec: number | null;
  volume: number; // 0..100
  muted: boolean;
  onProgress: (progress: number, currentSec: number, durationSec: number) => void;
  onPlayState: (isPaused: boolean) => void;
  onEnded: () => void;
  onFallbackNeeded: () => void;
}

let apiLoadPromise: Promise<void> | null = null;

function ensureYouTubeApiLoaded(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("SSR"));
  if (window.YT?.Player) return Promise.resolve();
  if (apiLoadPromise) return apiLoadPromise;

  apiLoadPromise = new Promise<void>((resolve, reject) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]'
    );
    if (!existing) {
      const script = document.createElement("script");
      script.src = "https://www.youtube.com/iframe_api";
      script.async = true;
      script.onerror = () => {
        apiLoadPromise = null;
        reject(new Error("Failed to load YouTube IFrame API"));
      };
      document.head.appendChild(script);
    }
    window.setTimeout(() => {
      if (!window.YT?.Player) {
        apiLoadPromise = null;
        reject(new Error("YouTube IFrame API timeout"));
      }
    }, 9000);
  });

  return apiLoadPromise;
}

class YouTubeBridge {
  private hostEl: HTMLElement | null = null;
  private player: YTPlayerInstance | null = null;
  private readyPromise: Promise<YTPlayerInstance> | null = null;

  private activeToken = 0;
  private activeReq: YouTubePlayRequest | null = null;
  private currentVideoId: string | null = null;
  private candidateQueue: string[] = [];
  private pollTimer: number | null = null;
  private stallTimer: number | null = null;
  private startupDeadline = 0;
  private startedPlaying = false;
  private startedPlayingAtMs = 0;
  private playOriginSec = 0;
  private desiredVolume = 62.5;
  private desiredMuted = false;
  private lastAppliedMuted: boolean | null = null;
  private fadeMultiplier = 1;

  private isIOSDevice(): boolean {
    if (typeof navigator === "undefined") return false;
    return (
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
    );
  }

  attachHost(el: HTMLElement): void {
    if (this.hostEl === el) return;
    this.hostEl = el;
  }

  detachHost(): void {
    this.clearTimers();
    this.activeToken++;
    this.activeReq = null;
    this.currentVideoId = null;
    if (this.player) {
      try {
        this.player.destroy();
      } catch {
        // ignore
      }
      this.player = null;
    }
    this.readyPromise = null;
    this.hostEl = null;
  }

  hasHost(): boolean {
    return this.hostEl !== null;
  }

  /**
   * Eagerly loads the YouTube IFrame API & initializes YT.Player in the
   * background so playback starts immediately when the user chooses a year.
   */
  prewarm(): void {
    if (typeof window === "undefined" || !this.hostEl) return;
    if (this.player || this.readyPromise) return;
    void this.ensurePlayer().catch(() => {
      // Ignore prewarm failures; play() will handle fallback cleanly
    });
  }

  private async ensurePlayer(): Promise<YTPlayerInstance> {
    if (this.player) return this.player;
    if (this.readyPromise) return this.readyPromise;
    if (!this.hostEl) {
      throw new Error("YouTube mini-player host not mounted");
    }

    const host = this.hostEl;
    this.readyPromise = ensureYouTubeApiLoaded().then(
      () =>
        new Promise<YTPlayerInstance>((resolve, reject) => {
          if (!window.YT?.Player) {
            reject(new Error("YT.Player unavailable"));
            return;
          }
          host.innerHTML = "";
          const mountNode = document.createElement("div");
          host.appendChild(mountNode);

          const instance = new window.YT.Player(mountNode, {
            width: "100%",
            height: "100%",
            playerVars: {
              autoplay: 1,
              controls: 1,
              modestbranding: 1,
              rel: 0,
              playsinline: 1,
              enablejsapi: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                this.player = instance;
                resolve(instance);
              },
              onStateChange: (ev) => {
                this.handleStateChange(ev.data);
              },
              onError: () => {
                this.handleVideoError();
              },
            },
          });
        })
    );

    try {
      return await this.readyPromise;
    } catch (err) {
      this.readyPromise = null;
      throw err;
    }
  }

  private clearTimers(): void {
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.stallTimer !== null) {
      window.clearTimeout(this.stallTimer);
      this.stallTimer = null;
    }
  }

  private isCurrentVideoLoaded(): boolean {
    if (!this.player || !this.currentVideoId) return false;
    try {
      const loadedId = this.player.getVideoData?.()?.video_id;
      if (loadedId && loadedId !== this.currentVideoId) {
        return false;
      }
    } catch {
      // ignore if getVideoData unavailable
    }
    return true;
  }

  private correctedInitialSeek = false;

  private applyVolumeOnly(): void {
    if (!this.player || this.isIOSDevice()) return;
    try {
      const scaled = Math.max(
        0,
        Math.min(100, this.desiredVolume * this.fadeMultiplier)
      );
      this.player.setVolume(Math.round(scaled));
    } catch {
      // ignore
    }
  }

  private applyMuteIfChanged(force = false): void {
    if (!this.player) return;
    const shouldMute = this.desiredMuted || this.desiredVolume <= 0.1;
    if (!force && this.lastAppliedMuted === shouldMute) return;
    this.lastAppliedMuted = shouldMute;
    try {
      if (shouldMute) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
    } catch {
      // ignore
    }
  }

  private handleStateChange(state: number): void {
    const req = this.activeReq;
    if (!req || !window.YT) return;
    const PS = window.YT.PlayerState;

    if (state === PS.PLAYING) {
      if (!this.isCurrentVideoLoaded()) return;

      // Guard: on first load, YouTube occasionally ignores startSeconds and starts at 0:00
      const curNow = this.player?.getCurrentTime();
      if (
        !this.correctedInitialSeek &&
        req.startSeconds >= 10 &&
        typeof curNow === "number" &&
        Number.isFinite(curNow) &&
        curNow < req.startSeconds - 6
      ) {
        this.correctedInitialSeek = true;
        try {
          this.player?.seekTo(req.startSeconds, true);
        } catch {
          // ignore
        }
        return;
      }

      if (!this.startedPlaying) {
        this.startedPlaying = true;
        this.startedPlayingAtMs = performance.now();
        this.playOriginSec =
          typeof curNow === "number" && Number.isFinite(curNow)
            ? curNow
            : req.startSeconds;
        this.fadeMultiplier = this.isIOSDevice() ? 1 : 0.15;
        this.applyVolumeOnly();
        this.applyMuteIfChanged(false);
      }

      if (this.stallTimer !== null) {
        window.clearTimeout(this.stallTimer);
        this.stallTimer = null;
      }
      req.onPlayState(false);
    } else if (state === PS.PAUSED) {
      if (this.startedPlaying) {
        req.onPlayState(true);
      }
    } else if (state === PS.ENDED) {
      // Ignore stale ENDED events fired asynchronously by the previous video!
      if (
        !this.startedPlaying ||
        !this.isCurrentVideoLoaded() ||
        performance.now() - this.startedPlayingAtMs < 1200
      ) {
        return;
      }
      const done = req.onEnded;
      this.pauseAndResetInternal();
      done();
    }
  }

  private handleVideoError(): void {
    const req = this.activeReq;
    if (!req) return;
    const token = this.activeToken;
    const nextCandidate = this.candidateQueue.shift();
    if (nextCandidate && this.player && performance.now() < this.startupDeadline) {
      const startSeconds = req.fallbackStarts?.[nextCandidate] ?? req.startSeconds;
      const next = { ...req, videoId: nextCandidate, startSeconds };
      this.activeReq = next;
      next.onCandidate?.(nextCandidate, startSeconds);
      this.loadCandidate(this.player, nextCandidate, next, token);
      return;
    }
    const fallback = req.onFallbackNeeded;
    this.pauseAndResetInternal();
    fallback();
  }

  private loadCandidate(
    player: YTPlayerInstance,
    videoId: string,
    req: YouTubePlayRequest,
    token: number
  ): void {
    if (this.activeToken !== token) return;
    this.currentVideoId = videoId;
    this.startedPlaying = false;
    this.startedPlayingAtMs = 0;
    this.correctedInitialSeek = false;
    this.playOriginSec = req.startSeconds;
    this.desiredVolume = req.volume;
    this.desiredMuted = req.muted;
    this.fadeMultiplier = this.isIOSDevice() ? 1 : 0.15;
    this.clearTimers();

    try {
      this.applyVolumeOnly();
      this.applyMuteIfChanged(true);

      // Intentionally omit endSeconds so YouTube never emits a racy async ENDED event
      // into the next song; our pollTimer enforces exact cutoff cleanly.
      player.loadVideoById({
        videoId,
        startSeconds: Math.max(0, Math.floor(req.startSeconds)),
      });
      player.playVideo();
    } catch {
      this.handleVideoError();
      return;
    }

    // Nudge playback once after 1.5s if YouTube paused in CUED/UNSTARTED
    window.setTimeout(() => {
      if (this.activeToken !== token || this.currentVideoId !== videoId || this.startedPlaying) return;
      try {
        player.playVideo();
      } catch {
        // ignore
      }
    }, 1500);

    // Divide the remaining budget between candidates without resetting it.
    const remainingMs = this.startupDeadline - performance.now();
    this.stallTimer = window.setTimeout(() => {
      if (this.activeToken !== token || this.startedPlaying) return;
      this.handleVideoError();
    }, Math.max(0, this.candidateQueue.length ? Math.min(2500, remainingMs) : remainingMs));

    const isIOS = this.isIOSDevice();
    const YT_FADE_IN_SEC = 0.65;
    const YT_FADE_OUT_SEC = 1.0;

    // Poll current time once PLAYING; run smooth fade-in/fade-out on desktop (iOS ignores setVolume)
    this.pollTimer = window.setInterval(() => {
      if (
        this.activeToken !== token ||
        !this.player ||
        !this.activeReq ||
        !this.startedPlaying ||
        !this.isCurrentVideoLoaded()
      ) {
        return;
      }

      const cur = this.player.getCurrentTime();
      const dur = this.player.getDuration();
      if (!Number.isFinite(cur)) return;

      const playedSinceStart = Math.max(
        0,
        (performance.now() - this.startedPlayingAtMs) / 1000
      );

      if (req.maxDurationSec !== null) {
        const elapsed = Math.max(0, cur - this.playOriginSec);
        const remaining = Math.max(0, req.maxDurationSec - elapsed);

        if (!isIOS) {
          let nextFade = 1;
          if (playedSinceStart < YT_FADE_IN_SEC) {
            const t = Math.max(0, Math.min(1, playedSinceStart / YT_FADE_IN_SEC));
            nextFade = 0.15 + 0.85 * (t * t * (3 - 2 * t));
          } else if (remaining < YT_FADE_OUT_SEC) {
            const t = Math.max(0, Math.min(1, remaining / YT_FADE_OUT_SEC));
            nextFade = Math.pow(t, 1.45);
          }
          if (Math.abs(nextFade - this.fadeMultiplier) > 0.03) {
            this.fadeMultiplier = nextFade;
            this.applyVolumeOnly();
          }
        }

        const progress = Math.min(1, elapsed / req.maxDurationSec);
        req.onProgress(progress, cur, req.maxDurationSec);
        if (elapsed >= req.maxDurationSec) {
          const done = req.onEnded;
          this.pauseAndResetInternal();
          done();
        }
      } else {
        if (!isIOS) {
          if (playedSinceStart < YT_FADE_IN_SEC) {
            const t = Math.max(0, Math.min(1, playedSinceStart / YT_FADE_IN_SEC));
            const nextFade = 0.15 + 0.85 * (t * t * (3 - 2 * t));
            if (Math.abs(nextFade - this.fadeMultiplier) > 0.03) {
              this.fadeMultiplier = nextFade;
              this.applyVolumeOnly();
            }
          } else if (this.fadeMultiplier < 0.99) {
            this.fadeMultiplier = 1;
            this.applyVolumeOnly();
          }
        }
        const total = Number.isFinite(dur) && dur > 0 ? dur : Math.max(cur + 1, 180);
        req.onProgress(Math.min(1, cur / total), cur, total);
      }
    }, 100);
  }

  async play(req: YouTubePlayRequest): Promise<void> {
    this.pauseAndResetInternal();
    const token = ++this.activeToken;
    this.activeReq = req;
    this.candidateQueue = [...req.fallbackVideoIds];
    this.startupDeadline = performance.now() + req.startupBudgetMs;
    // Include iframe/API readiness. onReady may never arrive on a blocked network.
    this.stallTimer = window.setTimeout(() => {
      if (this.activeToken !== token) return;
      this.pauseAndResetInternal();
      req.onFallbackNeeded();
    }, req.startupBudgetMs);

    try {
      const player = await this.ensurePlayer();
      if (this.activeToken !== token) return;
      this.loadCandidate(player, req.videoId, req, token);
    } catch {
      if (this.activeToken !== token) return;
      this.pauseAndResetInternal();
      req.onFallbackNeeded();
    }
  }

  pause(): void {
    try {
      this.player?.pauseVideo();
    } catch {
      // ignore
    }
  }

  resume(): void {
    try {
      this.player?.playVideo();
    } catch {
      // ignore
    }
  }

  setVolume(percent: number): void {
    this.desiredVolume = Math.max(0, Math.min(100, percent));
    this.applyVolumeOnly();
    this.applyMuteIfChanged(false);
  }

  setMuted(muted: boolean): void {
    this.desiredMuted = muted;
    this.applyMuteIfChanged(false);
  }

  seekToSeconds(seconds: number): void {
    if (!this.player) return;
    try {
      const dur = this.player.getDuration();
      const clamped =
        Number.isFinite(dur) && dur > 0
          ? Math.max(0, Math.min(dur - 0.5, seconds))
          : Math.max(0, seconds);
      this.player.seekTo(clamped, true);
    } catch {
      // ignore
    }
  }

  seekFraction(fraction: number): void {
    if (!this.player || !this.activeReq) return;
    const clamped = Math.max(0, Math.min(0.99, fraction));
    if (this.activeReq.maxDurationSec !== null) {
      this.seekToSeconds(
        this.playOriginSec + clamped * this.activeReq.maxDurationSec
      );
      return;
    }
    const dur = this.player.getDuration();
    if (Number.isFinite(dur) && dur > 0) {
      this.seekToSeconds(clamped * dur);
    }
  }

  private pauseAndResetInternal(): void {
    this.activeToken++;
    this.activeReq = null;
    this.currentVideoId = null;
    this.candidateQueue = [];
    this.startedPlaying = false;
    this.startedPlayingAtMs = 0;
    this.clearTimers();
    if (this.player) {
      try {
        // Use pauseVideo() rather than stopVideo() so YouTube never fires an async ENDED event
        this.player.pauseVideo();
      } catch {
        // ignore
      }
    }
  }

  stop(): void {
    this.pauseAndResetInternal();
  }
}

export const youtubeBridge = new YouTubeBridge();
