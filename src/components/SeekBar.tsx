"use client";

import { useRef, useSyncExternalStore } from "react";
import { audioEngine } from "@/lib/audioEngine";

interface SeekBarProps {
  disabled?: boolean;
  label?: string;
}

function useProgress() {
  return useSyncExternalStore(audioEngine.subscribeProgress, audioEngine.getProgress, () => 0);
}

export function RevealProgress() {
  const progress = useProgress();
  return (
    <span className="cover-progress-bar" aria-hidden="true">
      <span className="cover-progress-fill" style={{ width: `${Math.round(progress * 100)}%` }} />
    </span>
  );
}

export function SeekBar({ disabled = false, label = "Seek audio" }: SeekBarProps) {
  const progress = useProgress();
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const seekFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (clientX - rect.left) / rect.width;
    audioEngine.seek(ratio);
  };

  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-disabled={disabled}
      className={`seek-bar ${disabled ? "seek-bar--disabled" : ""}`}
      onPointerDown={(e) => {
        if (disabled) return;
        e.stopPropagation();
        draggingRef.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seekFromClientX(e.clientX);
      }}
      onPointerMove={(e) => {
        if (!draggingRef.current || disabled) return;
        e.stopPropagation();
        seekFromClientX(e.clientX);
      }}
      onPointerUp={(e) => {
        if (!draggingRef.current) return;
        e.stopPropagation();
        draggingRef.current = false;
        e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onPointerCancel={() => {
        draggingRef.current = false;
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "ArrowRight") {
          e.preventDefault();
          audioEngine.seek(Math.min(0.99, progress + 0.1));
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          audioEngine.seek(Math.max(0, progress - 0.1));
        }
      }}
    >
      <div className="seek-bar__track">
        <div className="seek-bar__fill" style={{ width: `${pct}%` }} />
        {!disabled && (
          <div className="seek-bar__thumb" style={{ left: `${pct}%` }} />
        )}
      </div>
    </div>
  );
}
