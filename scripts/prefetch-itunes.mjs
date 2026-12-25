#!/usr/bin/env node
/**
 * Pre-resolves permanent Apple Music / iTunes hook previews (previewUrl) and
 * 600x600 artwork (artworkUrl100 -> 600x600bb) for the 1990-2026 SNG catalog
 * into src/data/preResolvedMedia.json.
 *
 * Groups queries by primary artist first (limit=100) to minimize API calls and
 * stay politely under Apple's Search API rate limit, then runs targeted track
 * lookups for any remaining unmatched songs. Saves progress incrementally so
 * it can be resumed anytime.
 *
 * Usage:
 *   npm run media:prefetch-itunes
 */
import fs from "node:fs";
import path from "node:path";

const CATALOG_PATH = path.join(process.cwd(), "src", "data", "catalog.ts");
const OUT_PATH = path.join(process.cwd(), "src", "data", "preResolvedMedia.json");

const CYRILLIC_TO_LATIN = {
  а: "a", б: "b", в: "v", г: "g", ґ: "g", д: "d", е: "e", є: "e", ё: "e",
  ж: "zh", з: "z", и: "i", і: "i", ї: "i", й: "y", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h",
  ц: "ts", ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e",
  ю: "yu", я: "ya",
};

function transliterate(input) {
  let out = "";
  for (const ch of input.toLowerCase()) {
    out += CYRILLIC_TO_LATIN[ch] ?? ch;
  }
  return out;
}

function normalizeText(input) {
  return transliterate(input)
    .replace(/\((?:feat|ft)\.?\s*[^)]+\)/gi, " ")
    .replace(/\b(?:feat|ft)\.?\b/gi, " ")
    .replace(/['’`"]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function tokenize(input) {
  return normalizeText(input)
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

const PENALTY_TERMS = [
  "karaoke",
  "instrumental",
  "tribute",
  "cover",
  "ringtone",
  "lullaby",
  "8d",
  "sped up",
  "slowed",
  "nightcore",
  "remix",
  "acoustic",
  "piano version",
  "made famous",
  "live",
];

function scoreCandidate(song, candTitle, candArtist, hasPreview) {
  const targetTitleNorm = normalizeText(song.title);
  const candTitleNorm = normalizeText(candTitle);
  const targetTitleTokens = tokenize(song.title);
  const candTitleTokens = tokenize(candTitle);
  const targetArtistTokens = tokenize(song.artist);
  const candArtistTokens = tokenize(candArtist);

  let score = 0;

  if (candTitleNorm === targetTitleNorm) {
    score += 58;
  } else if (
    targetTitleNorm.length >= 4 &&
    (candTitleNorm.includes(targetTitleNorm) || targetTitleNorm.includes(candTitleNorm))
  ) {
    score += 40;
  } else if (targetTitleTokens.length > 0) {
    const matched = targetTitleTokens.filter((t) =>
      candTitleTokens.some((ct) => ct === t || (t.length >= 4 && ct.startsWith(t)))
    );
    const ratio = matched.length / targetTitleTokens.length;
    if (ratio < 0.5) return -100;
    score += Math.round(ratio * 44);
  }

  if (targetArtistTokens.length > 0 && candArtistTokens.length > 0) {
    const matched = targetArtistTokens.filter((t) =>
      candArtistTokens.some((ca) => ca === t || (t.length >= 4 && ca.includes(t)))
    );
    const ratio = matched.length / targetArtistTokens.length;
    score += Math.round(ratio * 40);
    if (matched.length === 0) {
      score -= 40;
    }
  }

  const lowerCand = `${candTitle} ${candArtist}`.toLowerCase();
  const lowerTarget = `${song.title} ${song.artist}`.toLowerCase();
  for (const bad of PENALTY_TERMS) {
    if (lowerCand.includes(bad) && !lowerTarget.includes(bad)) {
      score -= bad === "live" ? 14 : 32;
    }
  }

  if (hasPreview) score += 12;
  return score;
}

function upscaleArtwork(url) {
  if (!url) return null;
  return url.replace(/\/\d+x\d+bb\./i, "/600x600bb.");
}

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
        country: e[4],
      });
    }
  }
  return songs;
}

function primaryArtist(artist) {
  return artist.split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0].trim();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let consecutiveThrottle = 0;

async function queryItunes(term, country = "UA", limit = 50) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    term
  )}&media=music&entity=song&country=${country}&limit=${limit}`;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { Accept: "application/json" },
      });
      if (res.status === 403 || res.status === 429) {
        consecutiveThrottle++;
        const waitMs = Math.min(25000, 4000 * (attempt + 1) * Math.min(3, consecutiveThrottle));
        console.log(`  [iTunes ${res.status}] cooling down ${Math.round(waitMs / 1000)}s...`);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) return [];
      consecutiveThrottle = 0;
      const json = await res.json();
      return Array.isArray(json?.results) ? json.results : [];
    } catch {
      await sleep(1500);
    }
  }
  return [];
}

function pickBestMatch(song, items) {
  let best = null;
  for (const item of items) {
    const previewUrl =
      item.previewUrl && item.previewUrl.startsWith("http") ? item.previewUrl : null;
    const coverUrl = upscaleArtwork(item.artworkUrl100);
    if (!previewUrl) continue;
    const score = scoreCandidate(song, item.trackName ?? "", item.artistName ?? "", true);
    if (!best || score > best.score) {
      best = {
        previewUrl,
        coverUrl,
        score,
        matchedTitle: item.trackName ?? "",
        matchedArtist: item.artistName ?? "",
      };
    }
  }
  return best && best.score >= 52 ? best : null;
}

function saveManifest(manifest) {
  const sorted = Object.fromEntries(
    Object.entries(manifest).sort(([a], [b]) => a.localeCompare(b))
  );
  fs.writeFileSync(OUT_PATH, JSON.stringify(sorted, null, 2) + "\n", "utf8");
}

async function main() {
  const songs = parseCatalog();
  let manifest = {};
  if (fs.existsSync(OUT_PATH)) {
    try {
      manifest = JSON.parse(fs.readFileSync(OUT_PATH, "utf8"));
    } catch {
      manifest = {};
    }
  }

  const remaining = () => songs.filter((s) => !manifest[s.id]?.previewUrl);
  console.log(`Catalog: ${songs.length} songs. Already pre-resolved: ${songs.length - remaining().length}.`);

  // Phase 1: Group multi-song artists first (1 call resolves up to 10 songs!)
  const byArtist = new Map();
  for (const song of remaining()) {
    const key = primaryArtist(song.artist);
    if (!byArtist.has(key)) byArtist.set(key, []);
    byArtist.get(key).push(song);
  }

  const multiArtists = [...byArtist.entries()]
    .filter(([, list]) => list.length >= 2)
    .sort((a, b) => b[1].length - a[1].length);

  console.log(`Phase 1: Batching ${multiArtists.length} multi-hit artists...`);
  let calls = 0;

  for (const [artist, artistSongs] of multiArtists) {
    const items = await queryItunes(artist, "UA", 100);
    calls++;
    let hits = 0;
    for (const song of artistSongs) {
      const match = pickBestMatch(song, items);
      if (match) {
        manifest[song.id] = {
          coverUrl: match.coverUrl,
          previewUrl: match.previewUrl,
          source: "itunes",
        };
        hits++;
      }
    }
    if (hits > 0) {
      saveManifest(manifest);
    }
    if (calls % 10 === 0) {
      console.log(`  [${calls}/${multiArtists.length}] ${artist}: ${hits}/${artistSongs.length} | total resolved: ${Object.keys(manifest).length}/${songs.length}`);
    }
    await sleep(1400);
  }

  // Phase 2: Targeted song queries for remaining tracks
  const todo = remaining();
  console.log(`Phase 2: Targeted lookup for ${todo.length} remaining songs...`);
  let idx = 0;
  for (const song of todo) {
    idx++;
    const cleanArtist = primaryArtist(song.artist);
    const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim();
    const country = song.country === "KZ" ? "KZ" : "UA";
    const items = await queryItunes(`${cleanArtist} ${cleanTitle}`, country, 8);
    let match = pickBestMatch(song, items);

    if (!match) {
      await sleep(1400);
      const items2 = await queryItunes(
        `${transliterate(cleanArtist)} ${transliterate(cleanTitle)}`,
        country === "UA" ? "KZ" : "UA",
        8
      );
      match = pickBestMatch(song, items2);
    }

    if (match) {
      manifest[song.id] = {
        coverUrl: match.coverUrl,
        previewUrl: match.previewUrl,
        source: "itunes",
      };
      saveManifest(manifest);
    }

    if (idx % 15 === 0 || idx === todo.length) {
      console.log(`  [${idx}/${todo.length}] total iTunes hook matches: ${Object.keys(manifest).length}/${songs.length}`);
    }
    await sleep(1600);
  }

  saveManifest(manifest);
  console.log(`\nDone! Pre-resolved ${Object.keys(manifest).length}/${songs.length} songs with iTunes hook previews in ${OUT_PATH}`);
}

main();
