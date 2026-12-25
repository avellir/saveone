#!/usr/bin/env node
/**
 * Converts a raw audio file into a loudness-normalized 20-second MP3 chorus clip
 * (-14 LUFS, 128 kbps, 0.5s fade-in/out) and optionally converts a cover image
 * into a crisp 500x500 WebP.
 *
 * Requires ffmpeg on PATH.
 *
 * Single song usage:
 *   npm run media:clip -- --id 1990-kino-kukushka --audio ./raw/kukushka.mp3 --start 52 --cover ./raw/kino.jpg
 *
 * Batch folder usage:
 *   Put files named "<songId>.mp3" (or .wav/.m4a/.flac) in media-raw/clips/
 *   and "<songId>.jpg" (or .png/.webp) in media-raw/covers/, then run:
 *   npm run media:clip -- --batch
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const CLIPS_OUT = path.join(process.cwd(), "public", "media", "clips");
const COVERS_OUT = path.join(process.cwd(), "public", "media", "covers");
const RAW_CLIPS = path.join(process.cwd(), "media-raw", "clips");
const RAW_COVERS = path.join(process.cwd(), "media-raw", "covers");

fs.mkdirSync(CLIPS_OUT, { recursive: true });
fs.mkdirSync(COVERS_OUT, { recursive: true });

function loadChorusStarts() {
  const catalogPath = path.join(process.cwd(), "src", "data", "catalog.ts");
  const src = fs.readFileSync(catalogPath, "utf8");
  const map = new Map();
  for (const block of src.matchAll(/(\d{4}):\s*\[([\s\S]*?)\n  \],/g)) {
    const year = Number(block[1]);
    for (const e of block[2].matchAll(/\["([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*(\d+),\s*(\d+)\]/g)) {
      map.set(`${year}-${e[1]}`, Number(e[5]));
    }
  }
  return map;
}

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 ? process.argv[idx + 1] : undefined;
}

function processClip(songId, inputPath, startSec) {
  const outPath = path.join(CLIPS_OUT, `${songId}.mp3`);
  console.log(`→ Trimming 20s clip for ${songId} (start ${startSec}s)...`);
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-ss",
      String(startSec),
      "-t",
      "20",
      "-i",
      inputPath,
      "-af",
      "loudnorm=I=-14:TP=-1.5:LRA=11,afade=t=in:st=0:d=0.4,afade=t=out:st=19.2:d=0.8",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "96k",
      "-ac",
      "2",
      "-ar",
      "44100",
      outPath,
    ],
    { stdio: "inherit" }
  );
  console.log(`  ✓ Saved ${outPath}`);
}

function processCover(songId, inputPath) {
  const outPath = path.join(COVERS_OUT, `${songId}.webp`);
  console.log(`→ Converting 500x500 WebP cover for ${songId}...`);
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      inputPath,
      "-vf",
      "scale=500:500:force_original_aspect_ratio=increase,crop=500:500",
      "-quality",
      "84",
      outPath,
    ],
    { stdio: "inherit" }
  );
  console.log(`  ✓ Saved ${outPath}`);
}

const chorusStarts = loadChorusStarts();

if (process.argv.includes("--batch")) {
  if (fs.existsSync(RAW_CLIPS)) {
    for (const file of fs.readdirSync(RAW_CLIPS)) {
      const ext = path.extname(file).toLowerCase();
      if (![".mp3", ".wav", ".m4a", ".ogg", ".flac"].includes(ext)) continue;
      const songId = path.basename(file, ext);
      const startSec = chorusStarts.get(songId) ?? 45;
      processClip(songId, path.join(RAW_CLIPS, file), startSec);
    }
  }
  if (fs.existsSync(RAW_COVERS)) {
    for (const file of fs.readdirSync(RAW_COVERS)) {
      const ext = path.extname(file).toLowerCase();
      if (![".jpg", ".jpeg", ".png", ".webp"].includes(ext)) continue;
      const songId = path.basename(file, ext);
      processCover(songId, path.join(RAW_COVERS, file));
    }
  }
  console.log("\nBatch media processing complete.");
  process.exit(0);
}

const id = getArg("--id");
const audio = getArg("--audio");
const cover = getArg("--cover");
const startArg = getArg("--start");

if (!id || (!audio && !cover)) {
  console.log(`Usage:
  Single song:
    npm run media:clip -- --id 1990-kino-kukushka --audio ./song.mp3 --start 52 --cover ./cover.jpg
  Batch folder (media-raw/clips/<id>.mp3 and media-raw/covers/<id>.jpg):
    npm run media:clip -- --batch`);
  process.exit(1);
}

const startSec = startArg !== undefined ? Number(startArg) : (chorusStarts.get(id) ?? 45);
if (audio) processClip(id, audio, startSec);
if (cover) processCover(id, cover);
