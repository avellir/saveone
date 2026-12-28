// Metadata guard for both curated entries and new search results.
const normalize = (value) =>
  value.normalize("NFC").toLowerCase().replaceAll("ё", "е").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const events = /(?:^| )(?:мхат|live|лайв|концерт\p{L}*|concert|выступлен\p{L}*|песня (?:года|\d{2,4})|голубой огон\p{L}*|фестивал\p{L}*|нашествие|олимпийск\p{L}*|лужники|юбилей\p{L}*|акустик\p{L}*|акустическ\p{L}*|acoustic|unplugged|квартирник|авторадио|эфир\p{L}*|дискотека \d{2}\p{L}*|легенды ретро|супердискотека|живой звук|вживую|радио шансон|эх+ разгуляй|золотой граммофон|новая волна|на бис|муз тв|крокус|crocus|телеканал|шоу|суперстар|суперлайкшоу|достояние республики|фабрика звезд|вечерний ургант|премия|grand final|semi final)(?: |$)/u;
const edits = /(?:^| )(?:караоке|karaoke|инструментал|instrumental|минусовк\p{L}*|cover|кавер\p{L}*|нейросет\p{L}*|suno|remake|ремейк|новая версия|slowed|sped up|nightcore|8d|reverb|hours?|reaction|реакция|tutorial|разбор|аккорды|piano|ringtone|remix|ремикс|phonk|фонк|пародия|parody|сборник|лучшие песни|shorts|mashup|fan|майнкрафт|fmv|ai|ретромикс)(?: |$)/u;

export function allowedVideo({ videoId, title, channel }) {
  if (!title || !channel || !/^[\w-]{11}$/.test(videoId) || videoId === "WVRaaXTWmSE") return false;
  const name = normalize(title);
  const source = normalize(channel);
  // GAZ LIVE is a label. Keep testing the individual title for performances.
  if (events.test(name) || (source !== "gaz live" && events.test(source))) return false;
  // The requested collaborations themselves are credited as Remix and Cover.
  if (videoId === "GRvRIS--JRo" || videoId === "5kfPCxXZPdA") return true;
  return !edits.test(name) && !edits.test(source);
}

// Search is deliberately stricter than the manually reviewed catalogue.
export function scoreVideo(song, video) {
  if (!allowedVideo(video)) return -1;
  const title = normalize(video.title);
  const channel = normalize(video.channel);
  const track = normalize(song.title.split("(")[0]);
  const artist = normalize(song.artist.split(/\s+(?:feat\.?|ft\.?|&)\s+|,/i)[0]);
  if (!track || !artist || !(" " + title + " ").includes(" " + track + " ")) return -1;
  const own = (" " + channel + " ").includes(" " + artist + " ");
  if (!own && !(" " + title + " ").includes(" " + artist + " ")) return -1;

  const clip = /официальн\p{L}* (?:видео|клип)|премьера клипа|official (?:music )?(?:video|clip)/u.test(title);
  const studio = /official audio|официальное аудио|премьера трека|lyric/.test(title);
  const label = /^(?:starpro|первое музыкальное|navigator records|velvet music|soyuz music|медиатека джем|джем|ello|blackstartv|gaz live|студия союз|moon records)$/.test(channel);
  if (!own && !label && !clip && !studio) return -1;
  return (own ? 70 : label ? 62 : 42) + (clip ? 30 : studio ? 10 : 0);
}

// Look for a local peak near the catalogue cue, avoiding intros, outros and
// unrelated peaks late in narrative music videos. Keep the cue on weak data.
export function hookTime(points, cue) {
  const length = points.at(-1)?.startSec ?? 0;
  if (points.length < 10 || length < 60) return cue;
  let best = 0;
  let start = cue;
  for (let i = 1; i < points.length - 1; i++) {
    const { startSec, score } = points[i];
    if (startSec < 20 || startSec > Math.min(length * 0.58, cue + 54)) continue;
    if (score < 0.35 || score < points[i-1].score || score <= points[i+1].score) continue;
    const rank = score / (1 + Math.abs(startSec - cue) / 95);
    if (rank > best) {
      best = rank;
      start = startSec - 2;
    }
  }
  return start;
}
