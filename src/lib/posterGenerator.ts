import { END_YEAR, START_YEAR, getSongById, getSongCoverUrl } from "@/data/catalog";
import { getSleeveGradient } from "@/components/SongCover";
import { getCachedSongMedia, resolveSongMediaClient } from "@/lib/mediaResolver";
import type { DeathmatchMatchRecord, Song, UserPicks } from "@/types/game";

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawTruncatedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number
): void {
  if (ctx.measureText(text).width <= maxWidth) {
    ctx.fillText(text, x, y);
    return;
  }
  let trimmed = text;
  while (trimmed.length > 1 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  ctx.fillText(`${trimmed}…`, x, y);
}

async function resolveCanvasCoverUrl(songId: string): Promise<string | null> {
  const media = getCachedSongMedia(songId) ?? (await resolveSongMediaClient(songId));
  const raw = media?.coverUrl ?? (process.env.NEXT_PUBLIC_MEDIA_BASE_URL?.trim() ? getSongCoverUrl(songId) : null);
  if (!raw) return null;
  if (raw.startsWith("https://")) {
    return `/api/cover-proxy?url=${encodeURIComponent(raw)}`;
  }
  return raw;
}

async function drawCoverTile(
  ctx: CanvasRenderingContext2D,
  song: Song,
  x: number,
  y: number,
  size: number
): Promise<void> {
  const safeUrl = await resolveCanvasCoverUrl(song.id);
  const img = safeUrl ? await loadImage(safeUrl) : null;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 10);
  ctx.clip();

  if (img) {
    ctx.drawImage(img, x, y, size, size);
  } else {
    const [c1, c2] = getSleeveGradient(song);
    const grad = ctx.createLinearGradient(x, y, x + size, y + size);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, size, size);

    // Subtle vinyl accent circle
    ctx.fillStyle = "rgba(11, 10, 13, 0.72)";
    ctx.beginPath();
    ctx.arc(x + size * 0.84, y + size * 0.82, size * 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(247, 190, 34, 0.55)";
    ctx.lineWidth = Math.max(4, size * 0.03);
    ctx.beginPath();
    ctx.arc(x + size * 0.84, y + size * 0.82, size * 0.14, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
    ctx.font = `600 ${Math.round(size * 0.08)}px Oswald, Arial, sans-serif`;
    ctx.fillText(`${song.year} · ${song.country}`, x + 12, y + 22);

    ctx.fillStyle = "#ffe8ae";
    ctx.font = `600 ${Math.round(size * 0.075)}px Oswald, Arial, sans-serif`;
    drawTruncatedText(ctx, song.artist.toUpperCase(), x + 12, y + size - 36, size - 24);

    ctx.fillStyle = "#ffffff";
    ctx.font = `700 ${Math.round(size * 0.1)}px Georgia, serif`;
    drawTruncatedText(ctx, song.title, x + 12, y + size - 14, size - 24);
  }

  ctx.restore();
  ctx.strokeStyle = "rgba(247, 190, 34, 0.4)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(x, y, size, size, 10);
  ctx.stroke();
}

function downloadCanvasJpeg(canvas: HTMLCanvasElement, filename: string): void {
  canvas.toBlob(
    (blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    },
    "image/jpeg",
    0.92
  );
}

export async function exportPicksPoster(picks: UserPicks): Promise<void> {
  const entries = Object.entries(picks)
    .map(([yearStr, songId]) => ({ year: Number(yearStr), song: getSongById(songId) }))
    .filter((item): item is { year: number; song: Song } => Boolean(item.song))
    .sort((a, b) => a.year - b.year);

  if (entries.length === 0) return;

  const cols = Math.min(6, Math.max(3, Math.ceil(Math.sqrt(entries.length))));
  const rows = Math.ceil(entries.length / cols);
  const pad = 44;
  const gap = 18;
  const tileSize = 184;
  const textHeight = 46;
  const headerHeight = 148;
  const footerHeight = 64;

  const width = pad * 2 + cols * tileSize + (cols - 1) * gap;
  const height = headerHeight + rows * (tileSize + textHeight) + (rows - 1) * gap + footerHeight;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Background
  ctx.fillStyle = "#0b0a0d";
  ctx.fillRect(0, 0, width, height);

  // Subtle top glow
  const glow = ctx.createRadialGradient(width / 2, 70, 10, width / 2, 70, width * 0.45);
  glow.addColorStop(0, "rgba(247, 190, 34, 0.14)");
  glow.addColorStop(1, "rgba(11, 10, 13, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, 260);

  // Header
  ctx.textAlign = "center";
  ctx.fillStyle = "#e6c678";
  ctx.font = "700 48px Georgia, serif";
  ctx.fillText("MY PICKS", width / 2, 72);

  ctx.fillStyle = "#f7be22";
  ctx.font = "600 18px Oswald, Arial, sans-serif";
  ctx.fillText(
    `SAVE ONE · ALL SNG HITS (${START_YEAR}–${END_YEAR}) · ${entries.length} PICKS`,
    width / 2,
    108
  );

  ctx.textAlign = "left";
  for (let i = 0; i < entries.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = pad + col * (tileSize + gap);
    const y = headerHeight + row * (tileSize + textHeight + gap);
    const { song } = entries[i];

    await drawCoverTile(ctx, song, x, y, tileSize);

    ctx.fillStyle = "#f7be22";
    ctx.font = "700 14px Oswald, Arial, sans-serif";
    ctx.fillText(String(song.year), x + 2, y + tileSize + 18);

    ctx.fillStyle = "#f5f2eb";
    ctx.font = "600 13px Oswald, Arial, sans-serif";
    drawTruncatedText(ctx, song.title.toUpperCase(), x + 44, y + tileSize + 18, tileSize - 46);

    ctx.fillStyle = "#a69f92";
    ctx.font = "400 12px Oswald, Arial, sans-serif";
    drawTruncatedText(ctx, song.artist.toUpperCase(), x + 2, y + tileSize + 35, tileSize - 4);
  }

  // Footer
  ctx.textAlign = "center";
  ctx.fillStyle = "#736d62";
  ctx.font = "500 15px Oswald, Arial, sans-serif";
  ctx.fillText("SAVE ONE · ALL SNG HITS EDITION", width / 2, height - 24);

  const date = new Date().toISOString().slice(0, 10);
  downloadCanvasJpeg(canvas, `save-one-sng-music-my-results-${date}.jpg`);
}

export async function exportDeathmatchPoster(
  winnerId: string,
  history: DeathmatchMatchRecord[]
): Promise<void> {
  const winner = getSongById(winnerId);
  if (!winner) return;

  const width = 900;
  const shownHistory = history.slice(-8).reverse();
  const height = 740 + shownHistory.length * 42;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.fillStyle = "#0b0a0d";
  ctx.fillRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(width / 2, 260, 20, width / 2, 260, 420);
  glow.addColorStop(0, "rgba(247, 190, 34, 0.18)");
  glow.addColorStop(1, "rgba(11, 10, 13, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, 680);

  ctx.textAlign = "center";
  ctx.fillStyle = "#e6c678";
  ctx.font = "700 44px Georgia, serif";
  ctx.fillText("LAST ONE STANDING", width / 2, 76);

  ctx.fillStyle = "#f7be22";
  ctx.font = "600 18px Oswald, Arial, sans-serif";
  ctx.fillText("SAVE ONE · ALL SNG HITS DEATHMATCH WINNER", width / 2, 110);

  const coverSize = 340;
  await drawCoverTile(ctx, winner, (width - coverSize) / 2, 146, coverSize);

  ctx.textAlign = "center";
  ctx.fillStyle = "#f7be22";
  ctx.font = "700 22px Oswald, Arial, sans-serif";
  ctx.fillText(String(winner.year), width / 2, 526);

  ctx.fillStyle = "#ffffff";
  ctx.font = "700 34px Georgia, serif";
  drawTruncatedText(ctx, winner.title, width / 2, 568, width - 100);

  ctx.fillStyle = "#a69f92";
  ctx.font = "500 22px Oswald, Arial, sans-serif";
  drawTruncatedText(ctx, winner.artist.toUpperCase(), width / 2, 604, width - 100);

  ctx.textAlign = "left";
  ctx.fillStyle = "#e6c678";
  ctx.font = "600 17px Oswald, Arial, sans-serif";
  ctx.fillText("FINAL ROUNDS", 68, 668);

  shownHistory.forEach((rec, idx) => {
    const kept = getSongById(rec.keptId);
    const elim = getSongById(rec.eliminatedId);
    const y = 706 + idx * 42;
    ctx.fillStyle = "#f7be22";
    ctx.font = "600 15px Oswald, Arial, sans-serif";
    drawTruncatedText(
      ctx,
      `✓ ${kept?.title ?? rec.keptId} (${kept?.year ?? ""})`,
      68,
      y,
      360
    );
    ctx.fillStyle = "#736d62";
    ctx.font = "400 15px Oswald, Arial, sans-serif";
    drawTruncatedText(
      ctx,
      `vs  ✕ ${elim?.title ?? rec.eliminatedId} (${elim?.year ?? ""})`,
      444,
      y,
      388
    );
  });

  ctx.textAlign = "center";
  ctx.fillStyle = "#736d62";
  ctx.font = "500 14px Oswald, Arial, sans-serif";
  ctx.fillText("SAVE ONE · ALL SNG HITS (1990–2026)", width / 2, height - 26);

  const date = new Date().toISOString().slice(0, 10);
  downloadCanvasJpeg(canvas, `save-one-sng-deathmatch-${date}.jpg`);
}
