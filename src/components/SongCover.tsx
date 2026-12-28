"use client";

import { memo, useState } from "react";
import { getSongCoverUrl } from "@/data/catalog";
import { useResolvedSongMedia } from "@/lib/mediaResolver";
import type { Song } from "@/types/game";

const DECADE_PALETTES: Record<number, [string, string][]> = {
  1990: [
    ["#3b1c24", "#150c12"],
    ["#2f2414", "#120f0b"],
    ["#1d2633", "#0d1018"],
    ["#3a2118", "#160d0a"],
  ],
  2000: [
    ["#1f2d3a", "#0d1219"],
    ["#3a1d2c", "#140b11"],
    ["#2c2a17", "#11100a"],
    ["#18302b", "#0b1412"],
  ],
  2010: [
    ["#301e29", "#120c12"],
    ["#252a38", "#0e1017"],
    ["#382615", "#150f0a"],
    ["#1b2e2e", "#0c1315"],
  ],
  2020: [
    ["#351b20", "#130b0e"],
    ["#2b2517", "#110f0b"],
    ["#1c2536", "#0c1017"],
    ["#2a1f2d", "#110d14"],
  ],
};

function hashSong(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function getSleeveGradient(song: Song): [string, string] {
  const decade = Math.floor(song.year / 10) * 10;
  const group = DECADE_PALETTES[decade] ?? DECADE_PALETTES[2020];
  return group[hashSong(song.id) % group.length];
}

interface SongCoverProps {
  song: Song;
  className?: string;
}

export const SongCover = memo(function SongCover({ song, className }: SongCoverProps) {
  const resolved = useResolvedSongMedia(song.id);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [c1, c2] = getSleeveGradient(song);

  const hasCustomMediaBase = Boolean(process.env.NEXT_PUBLIC_MEDIA_BASE_URL?.trim());
  const imgSrc =
    resolved?.coverUrl ??
    (hasCustomMediaBase ? getSongCoverUrl(song.id) : null);

  if (imgSrc && failedSrc !== imgSrc) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imgSrc}
        alt={`${song.title} — ${song.artist}`}
        className={className ? `cover-img ${className}` : "cover-img"}
        loading="lazy"
        onError={() => setFailedSrc(imgSrc)}
      />
    );
  }

  return (
    <div
      className="vinyl-sleeve"
      style={{
        background: `linear-gradient(145deg, ${c1} 0%, ${c2} 100%)`,
      }}
    >
      <div className="vinyl-sleeve__top">
        <span>{song.year}</span>
        <span className="vinyl-sleeve__country">{song.country}</span>
      </div>
      <div className="vinyl-sleeve__center">
        <div className="vinyl-sleeve__artist">{song.artist}</div>
        <div className="vinyl-sleeve__title">{song.title}</div>
      </div>
    </div>
  );
});
