#!/usr/bin/env node
/**
 * Pre-resolves permanent Apple Music / iTunes hook previews (previewUrl) and
 * 600x600 artwork (artworkUrl100 -> 600x600bb) for the 1990-2026 SNG catalog
 * into src/data/preResolvedMedia.json.
 *
 * Uses KZ, UA, US, and DE storefronts plus English/CIS artist aliases so
 * Russian, Ukrainian, Belarusian, and Kazakh hits all match cleanly.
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

const ARTIST_ALIASES = {
  "кар-мэн": ["car-man", "kar-men"],
  "агата кристи": ["agatha christie", "agata kristi"],
  "любэ": ["lube", "lyube"],
  "чайф": ["chaif", "chayf"],
  "бумбокс": ["boombox", "bumboks"],
  "скриптонит": ["skryptonite", "skriptonit"],
  "сплин": ["splean", "splin"],
  "ірина білик": ["iryna bilyk", "irina bilyk"],
  "тіна кароль": ["tina karol"],
  "вєрка сердючка": ["verka serduchka"],
  "океан ельзи": ["okean elzy"],
  "скрябін": ["skryabin"],
  "воплі відоплясова": ["vopli vidopliasova"],
  "плач єремії": ["plach yeremii"],
  "тарас петриненко": ["taras petrynenko"],
  "сектор газа": ["sektor gaza"],
  "олег газманов": ["oleg gazmanov"],
  "кай метов": ["kay metov"],
  "макс корж": ["max korzh", "maks korzh"],
  "руки вверх!": ["ruki vverh"],
  "король и шут": ["korol i shut"],
  "би-2": ["bi-2"],
  "кино": ["kino"],
  "звери": ["zveri"],
  "земфира": ["zemfira"],
  "виа гра": ["via gra", "nu virgos"],
  "ляпис трубецкой": ["lyapis trubetskoy"],
  "молчат дома": ["molchat doma"],
  "макс барских": ["max barskih"],
  "иван дорн": ["ivan dorn"],
  "время и стекло": ["vremya i steklo"],
  "артем пивоваров": ["artem pivovarov"],
  "монеточка": ["monetochka"],
  "грибы": ["griby"],
  "ленинград": ["leningrad"],
  "каста": ["kasta"],
  "баста": ["basta"],
  "елджей": ["eldzhey", "allj"],
  "элджей": ["eldzhey", "allj"],
  "дима билан": ["dima bilan"],
  "валерий меладзе": ["valery meladze", "valeriy meladze"],
  "григорий лепс": ["grigory leps", "grigoriy leps"],
  "анжелика варум": ["anzhelika varum", "angelica varum"],
  "татьяна овсиенко": ["tatyana ovsienko", "tatiana ovsienko"],
  "наташа королёва": ["natasha koroleva"],
  "ирина аллегрова": ["irina allegrova"],
  "софия ротару": ["sofia rotaru"],
  "ласковый май": ["laskoviy may", "laskovy may"],
  "комбинация": ["kombinatsiya", "kombinaciya"],
  "технология": ["tehnologiya", "tekhnologiya"],
  "машина времени": ["mashina vremeni"],
  "браво": ["bravo"],
  "чиж & co": ["chizh"],
  "ночные снайперы": ["nochnye snaypery"],
  "смысловые галлюцинации": ["smyslovye gallyutsinatsii"],
  "танцы минус": ["tantsy minus"],
  "дискотека авария": ["diskoteka avariya"],
  "отпетые мошенники": ["otpetye moshenniki"],
  "иванушки international": ["ivanushki international"],
  "гости из будущего": ["gosti iz buduschego", "gosti iz budushchego"],
  "город 312": ["gorod 312"],
  "банд'эрос": ["banderos", "band eros"],
  "винтаж": ["vintazh", "vintage"],
  "градусы": ["gradusy"],
  "ёлка": ["yolka", "elka"],
  "нюша": ["nyusha"],
  "вера брежнева": ["vera brezhneva"],
  "полина гагарина": ["polina gagarina"],
  "тима белорусских": ["tima belorusskih"],
  "ирина кайратовна": ["irina kairatovna"],
  "три дня дождя": ["tri dnya dozhdya"],
  "аигел": ["aigel"],
  "моя мишель": ["moya mishel"],
  "комната культуры": ["komnata kultury"],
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
  "vs ",
  "live",
];

function primaryArtist(artist) {
  return artist.split(/\b(?:feat\.?|ft\.?|&|,|и)\b/i)[0].trim();
}

function getArtistVariants(artist) {
  const base = primaryArtist(artist);
  const lower = base.toLowerCase();
  const aliases = ARTIST_ALIASES[lower] ?? [];
  return Array.from(new Set([base, ...aliases, transliterate(base)]));
}

function scoreCandidate(song, candTitle, candArtist, hasPreview) {
  const targetTitleNorm = normalizeText(song.title.replace(/\s*\([^)]*\)\s*/g, " "));
  const candTitleNorm = normalizeText(candTitle);
  const targetTitleTokens = tokenize(song.title.replace(/\s*\([^)]*\)\s*/g, " "));
  const candTitleTokens = tokenize(candTitle);
  const candArtistTokens = tokenize(candArtist);

  let score = 0;

  if (candTitleNorm === targetTitleNorm) {
    score += 58;
  } else if (
    targetTitleNorm.length >= 4 &&
    (candTitleNorm.includes(targetTitleNorm) || targetTitleNorm.includes(candTitleNorm))
  ) {
    score += 42;
  } else if (targetTitleTokens.length > 0) {
    const matched = targetTitleTokens.filter((t) =>
      candTitleTokens.some(
        (ct) => ct === t || (t.length >= 4 && (ct.startsWith(t.slice(0, -1)) || t.startsWith(ct.slice(0, -1))))
      )
    );
    const ratio = matched.length / targetTitleTokens.length;
    if (ratio < 0.5) return -100;
    score += Math.round(ratio * 44);
  }

  // Score against all artist variants (including English Apple Music aliases like Car-Man, Agatha Christie)
  let bestArtistScore = -40;
  for (const variant of getArtistVariants(song.artist)) {
    const vTokens = tokenize(variant);
    if (vTokens.length === 0 || candArtistTokens.length === 0) continue;
    const matched = vTokens.filter((t) =>
      candArtistTokens.some((ca) => ca === t || (t.length >= 4 && (ca.includes(t) || t.includes(ca))))
    );
    if (matched.length > 0) {
      const s = Math.round((matched.length / vTokens.length) * 42);
      if (s > bestArtistScore) bestArtistScore = s;
    }
  }
  score += bestArtistScore;

  const lowerCand = `${candTitle} ${candArtist}`.toLowerCase();
  const lowerTarget = `${song.title} ${song.artist}`.toLowerCase();
  for (const bad of PENALTY_TERMS) {
    if (lowerCand.includes(bad) && !lowerTarget.includes(bad)) {
      score -= bad === "live" ? 12 : 34;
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

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let consecutiveThrottle = 0;

async function queryItunes(term, country = "KZ", limit = 10) {
  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    term
  )}&media=music&entity=song&country=${country}&limit=${limit}`;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { Accept: "application/json" } });
      if (res.status === 403 || res.status === 429) {
        consecutiveThrottle++;
        const waitMs = Math.min(20000, 3500 * (attempt + 1) * Math.min(3, consecutiveThrottle));
        console.log(`  [iTunes ${res.status}] cooling down ${Math.round(waitMs / 1000)}s...`);
        await sleep(waitMs);
        continue;
      }
      if (!res.ok) return [];
      consecutiveThrottle = 0;
      const json = await res.json();
      return Array.isArray(json?.results) ? json.results : [];
    } catch {
      await sleep(1200);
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
  return best && best.score >= 55 ? best : null;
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

  const todo = songs.filter((s) => !manifest[s.id]?.previewUrl);
  console.log(`Catalog: ${songs.length}. Already pre-resolved: ${songs.length - todo.length}. Remaining: ${todo.length}.`);

  let resolvedNow = 0;
  for (let i = 0; i < todo.length; i++) {
    const song = todo[i];
    const cleanTitle = song.title.replace(/\s*\([^)]*\)\s*/g, " ").trim();
    const variants = getArtistVariants(song.artist);
    const storefronts = song.country === "UA" ? ["UA", "KZ", "DE"] : ["KZ", "US", "UA"];

    let match = null;
    for (const country of storefronts) {
      const items = await queryItunes(`${variants[0]} ${cleanTitle}`, country, 8);
      match = pickBestMatch(song, items);
      if (match) break;

      if (variants[1] && variants[1].toLowerCase() !== variants[0].toLowerCase()) {
        await sleep(900);
        const items2 = await queryItunes(`${variants[1]} ${cleanTitle}`, country, 8);
        match = pickBestMatch(song, items2);
        if (match) break;
      }
      await sleep(900);
    }

    if (match) {
      manifest[song.id] = {
        coverUrl: match.coverUrl,
        previewUrl: match.previewUrl,
        source: "itunes",
      };
      resolvedNow++;
      saveManifest(manifest);
      console.log(`  ✓ [${i + 1}/${todo.length}] ${song.id} => ${match.matchedArtist} — ${match.matchedTitle}`);
    } else {
      console.log(`  · [${i + 1}/${todo.length}] ${song.id} (${song.artist} — ${song.title}) -> will use live Deezer`);
    }
    await sleep(1000);
  }

  saveManifest(manifest);
  console.log(`\nAdded ${resolvedNow}. Total pre-resolved iTunes hooks: ${Object.keys(manifest).length}/${songs.length}`);
}

main();
