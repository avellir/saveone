"use client";

export function VinylBackdrop() {
  return (
    <div className="vinyl-backdrop" aria-hidden="true">
      <div className="vinyl-disc vinyl-disc--left">
        <div className="vinyl-label-ring vinyl-label-ring--gold" />
      </div>
      <div className="vinyl-disc vinyl-disc--right">
        <div className="vinyl-label-ring vinyl-label-ring--crimson" />
      </div>
    </div>
  );
}
