#!/usr/bin/env node
/**
 * Adds missing official music videos or studio recordings to youtubeMap.json.
 *
 * Usage:
 *   node scripts/prefetch-youtube.mjs                # all 370 songs
 *   node scripts/prefetch-youtube.mjs 1990 1998 2000 # specific years only
 */
import fs from "node:fs";
import path from "node:path";
import { scoreVideo } from "../src/lib/youtubePolicy.mjs";

const CATALOG_PATH = path.join(process.cwd(), "src", "data", "catalog.ts");
const OUT_PATH = path.join(process.cwd(), "src", "data", "youtubeMap.json");

function parseCatalog() {
  const src = fs.readFileSync(CATALOG_PATH, "utf8");
  const songs = [];
  for (const block of src.matchAll(/(\d{4}):\s*\[([\s\S]*?)\n  \],/g)) {
    const year = Number(block[1]);
    for (const e of block[2].matchAll(
      /\["([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*"([^"]+)",\s*(\d+),\s*(\d+)\]/g
    )) {
      songs.push({
        id: `${year}-${e[1]}`,
        year,
        title: e[2],
        artist: e[3],
        chorusStartSec: Number(e[5]),
      });
    }
  }
  return songs;
}

async function checkEmbeddable(videoId) {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`
    );
    if (!res.ok) return null;
    const j = await res.json();
    return { title: j.title ?? "", author_name: j.author_name ?? "" };
  } catch {
    return null;
  }
}

async function resolveOne(song) {
  const cleanArtist = song.artist.split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0].trim();
  const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim();
  const queries = [
    `${cleanArtist} ${cleanTitle} официальный клип`,
    `${cleanArtist} ${cleanTitle} official audio`,
    `${cleanArtist} ${cleanTitle} studio`,
  ];
  const scored = [];
  const seen = new Set();

  for (const q of queries) {
    const html = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
          "Accept-Language": "ru-RU,ru;q=0.9,uk;q=0.8,en;q=0.7",
        },
      }
    )
      .then((r) => (r.ok ? r.text() : ""))
      .catch(() => "");

    const ids = Array.from(
      new Set([...html.matchAll(/"videoId":"([a-zA-Z0-9_-]{11})"/g)].map((m) => m[1]))
    ).slice(0, 6);

    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const oe = await checkEmbeddable(id);
      if (!oe) continue;
      const score = scoreVideo(song, { videoId: id, title: oe.title, channel: oe.author_name });
      if (score >= 60) {
        scored.push({ videoId: id, title: oe.title, channel: oe.author_name, score });
      }
      if (scored.length >= 3 && scored.some((c) => c.score >= 85)) break;
    }
    if (scored.some((c) => c.score >= 70)) break;
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.score - a.score);
  return {
    videoId: scored[0].videoId,
    title: scored[0].title,
    channel: scored[0].channel,
    startSec: song.chorusStartSec,
  };
}

async function main() {
  const filterYears = process.argv.slice(2).map(Number).filter(Number.isInteger);
  const allSongs = parseCatalog();
  let map = {};
  if (fs.existsSync(OUT_PATH)) {
    try {
      map = JSON.parse(fs.readFileSync(OUT_PATH, "utf8"));
    } catch {
      map = {};
    }
  }

  const todo = allSongs.filter(
    (s) =>
      !map[s.id]?.videoId &&
      (filterYears.length === 0 || filterYears.includes(s.year))
  );
  console.log(`Pre-resolving ${todo.length} YouTube videos (already mapped: ${Object.keys(map).length})...`);

  let cursor = 0;
  let done = 0;
  async function worker() {
    while (cursor < todo.length) {
      const song = todo[cursor++];
      const hit = await resolveOne(song);
      if (hit) {
        map[song.id] = hit;
      }
      done++;
      if (done % 10 === 0 || done === todo.length) {
        const sorted = Object.fromEntries(
          Object.entries(map).sort(([a], [b]) => a.localeCompare(b))
        );
        fs.writeFileSync(OUT_PATH, JSON.stringify(sorted, null, 2) + "\n", "utf8");
        console.log(`  [${done}/${todo.length}] mapped: ${Object.keys(map).length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: 4 }, () => worker()));
  console.log(`Done! Total mapped YouTube videos: ${Object.keys(map).length}/${allSongs.length}`);
}

main();
