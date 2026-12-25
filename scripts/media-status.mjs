#!/usr/bin/env node
/**
 * Reports how many of the 370 SNG hits (1990-2026) already have a self-hosted
 * 20-second MP3 clip and 500x500 WebP cover in public/media/.
 *
 * Usage: npm run media:status
 */
import fs from "node:fs";
import path from "node:path";

const catalogPath = path.join(process.cwd(), "src", "data", "catalog.ts");
const clipsDir = path.join(process.cwd(), "public", "media", "clips");
const coversDir = path.join(process.cwd(), "public", "media", "covers");

const src = fs.readFileSync(catalogPath, "utf8");
const yearBlocks = src.matchAll(/(\d{4}):\s*\[([\s\S]*?)\n  \],/g);

const songs = [];
for (const block of yearBlocks) {
  const year = Number(block[1]);
  const entries = block[2].matchAll(/\["([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*(\d+),\s*(\d+)\]/g);
  for (const e of entries) {
    songs.push({
      id: `${year}-${e[1]}`,
      year,
      title: e[2],
      artist: e[3],
      chorusStartSec: Number(e[5]),
    });
  }
}

let clipsReady = 0;
let coversReady = 0;
const missingByYear = new Map();

for (const song of songs) {
  const hasClip = fs.existsSync(path.join(clipsDir, `${song.id}.mp3`));
  const hasCover = fs.existsSync(path.join(coversDir, `${song.id}.webp`));
  if (hasClip) clipsReady++;
  if (hasCover) coversReady++;
  if (!hasClip || !hasCover) {
    missingByYear.set(song.year, (missingByYear.get(song.year) ?? 0) + 1);
  }
}

console.log(`\nSave One — All SNG Hits (1990–2026) Media Status`);
console.log(`Total songs : ${songs.length}`);
console.log(`20s Clips   : ${clipsReady} / ${songs.length} (public/media/clips/<id>.mp3)`);
console.log(`WebP Covers : ${coversReady} / ${songs.length} (public/media/covers/<id>.webp)`);

if (process.argv.includes("--list")) {
  console.log(`\nSong IDs (use these filenames when adding clips/covers):`);
  for (const s of songs) {
    const clipMark = fs.existsSync(path.join(clipsDir, `${s.id}.mp3`)) ? "✓" : "·";
    const coverMark = fs.existsSync(path.join(coversDir, `${s.id}.webp`)) ? "✓" : "·";
    console.log(
      `  [clip:${clipMark} cover:${coverMark}] ${s.id.padEnd(44)} | ${s.artist} — ${s.title} (start: ${s.chorusStartSec}s)`
    );
  }
} else {
  console.log(`\nTip: run "npm run media:status -- --list" to print all 370 song IDs and suggested chorus start times.\n`);
}
