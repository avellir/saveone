import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { allowedVideo, scoreVideo, hookTime } from "../src/lib/youtubePolicy.mjs";

const videos = JSON.parse(readFileSync(new URL("../src/data/youtubeMap.json", import.meta.url)));
const ids = new Set();
for (const [songId, item] of Object.entries(videos)) {
  assert.ok(!item.fallbackVideoIds, "Backups need metadata and their own cue");
  for (const clip of [item, ...(item.backups ?? [])]) {
    assert.ok(allowedVideo(clip), songId);
    assert.ok(Number.isInteger(clip.startSec) && clip.startSec > 0, songId);
    assert.ok(!ids.has(clip.videoId), "Repeated video " + clip.videoId);
    ids.add(clip.videoId);
  }
}

const song = { artist: "Группа", title: "Новогодняя" };
const example = { videoId: "example1234", title: "Группа — Новогодняя", channel: "Группа" };
const score = (suffix) => scoreVideo(song, { ...example, title: example.title + suffix });
assert.ok(score(" (Официальный клип)") > score(" (Official Audio)"));
for (const suffix of [" (LIVE)", " на концерте", " Концертная версия", " (Авторадио)", " (Remix)", " (phonk)", " фонк-версия", " кавер"]) {
  assert.equal(score(suffix), -1);
}
assert.equal(scoreVideo(song, { ...example, title: "Другой трек", channel: "Группа - Topic" }), -1);
assert.equal(allowedVideo({ ...example, channel: "Радио Шансон" }), false);
assert.equal(allowedVideo({ ...example, videoId: "WVRaaXTWmSE" }), false);
assert.equal(hookTime([], 53), 53);
const points = Array.from({ length: 80 }, (_, i) => ({
  startSec: i * 3,
  score: i === 0 || i === 65 ? 1 : i === 20 ? 0.9 : 0.1,
}));
assert.equal(hookTime(points, 50), 58);
console.log("Checked", ids.size, "YouTube entries, filtering and start times.");
