// Break the guide on purpose. Run: node sim.mjs
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { broadcastState, chooseBroadcasts, offlineCard, recall, watchList, pastStream, videoPicks } from "./refresh.mjs";

const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url));
const { splitBoard } = require("./js/board.js");
const app = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
const hour = 60 * 60 * 1000;
const day = 24 * hour;
let failed = 0;
const notes = [];

function check(name, cond) {
  if (cond) return;
  failed += 1;
  notes.push(name);
  console.error("FAIL " + name);
}

function grab(name, next) {
  const body = app.slice(app.indexOf("function " + name), app.indexOf("function " + next));
  return new Function(body + "\nreturn " + name + ";")();
}

const ago = grab("ago", "ahead");
const ahead = grab("ahead", "count");

function iso(ms) {
  return new Date(ms).toISOString();
}

function video(id, title) {
  return { videoId: id, title: title || id, href: "https://www.youtube.com/watch?v=" + id, thumb: "", published: iso(0) };
}

function state(extra) {
  return { isLiveContent: true, isLiveNow: false, start: null, end: null, views: "1", ...extra };
}

// Heartbeat 1: one channel across a real show day, minute by minute.
function dayOf(name, channel, show, announce, start, end) {
  const steps = [];
  for (let t = announce; t <= end + 2 * hour; t += 15 * 60 * 1000) steps.push(t);
  let phase = "before";
  for (const now of steps) {
    const onAir = now >= start && now < end;
    const st = state({ isLiveNow: onAir, start: iso(start), end: iso(end) });
    const kind = broadcastState(st, now);
    const picked = chooseBroadcasts(name, [{ video: video(show, name + " live"), state: st }], now, channel);
    if (now < start) {
      check(name + " stays upcoming before the start", kind === "upcoming" && picked.upcoming && !picked.live);
      check(name + " does not jump backward", phase === "before");
    } else if (now < end) {
      check(name + " is live between start and end", kind === "live" && picked.live?.href.endsWith(show) && !picked.upcoming);
      phase = "live";
    } else {
      check(name + " is offline after the end", kind === "offline" && !picked.live && !picked.upcoming);
      check(name + " does not come back", phase === "live" || phase === "after");
      phase = "after";
    }
    const board = splitBoard({
      live: picked.live ? [picked.live] : [],
      upcoming: picked.upcoming ? [picked.upcoming] : [],
      offline: [{ name, platform: "youtube", href: channel, title: "Previous", latest: iso(announce) }],
    }, now);
    const crawled = board.offline.filter((row) => row.platform !== "twitch").map((row) => row.href);
    if (board.live.length) check(name + " leaves the crawl while live", !crawled.includes(channel));
    else check(name + " returns to the crawl when offline", crawled.includes(channel));
    const names = new Set();
    for (const row of [...board.live, ...board.upcoming]) {
      check(name + " is not listed twice", !names.has(row.href));
      names.add(row.href);
    }
  }
}

const denver = Date.parse("2026-11-30T19:00:00Z");
dayOf("RHMax", "https://www.youtube.com/channel/UCrhmax/live", "jgcQcV3DbFM", denver - day, Date.parse("2026-11-30T19:32:17Z"), Date.parse("2026-11-30T20:16:42Z"));
dayOf("SaintWolfVision", "https://www.youtube.com/channel/UCwolf/live", "8u8jVJhyJz8", denver - 2 * hour, Date.parse("2026-11-30T20:42:41Z"), Date.parse("2026-11-30T22:09:41Z"));

// Live flag beats a premature end stamp (birthday co-stream failure mode).
const moonEnd = Date.parse("2026-11-30T06:42:05Z");
for (let t = moonEnd; t <= moonEnd + 6 * hour; t += 10 * 60 * 1000) {
  check(
    "live flag beats a premature end stamp",
    broadcastState(state({ isLiveNow: true, start: iso(moonEnd - hour), end: iso(moonEnd) }), t) === "live",
  );
  check(
    "ended show without live flag stays offline",
    broadcastState(state({ isLiveNow: false, start: iso(moonEnd - hour), end: iso(moonEnd) }), t) === "offline",
  );
}

// The real stream beats a later video that is only flagged early.
const during = Date.parse("2026-11-30T21:00:00Z");
const beaten = chooseBroadcasts("RHMax", [
  { video: video("real", "On air"), state: state({ isLiveNow: true, start: iso(during - 2 * hour) }) },
  { video: video("early", "Countdown"), state: state({ isLiveNow: true, start: iso(during + hour) }) },
], during, "https://www.youtube.com/channel/UCrhmax/live");
check("the show that has started beats a countdown flag", beaten.live?.href.endsWith("real"));

// Same display name, two channels. Only the one on air leaves Offline.
const twins = splitBoard({
  live: [{ name: "Alex", platform: "youtube", href: "https://www.youtube.com/watch?v=aaa", channel: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live" }],
  upcoming: [],
  offline: [
    { name: "Alex", platform: "youtube", href: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live", title: "A" },
    { name: "Alex", platform: "youtube", href: "https://www.youtube.com/channel/UCbbbbbbbbbbbbbbbbbbbbbb/live", title: "B" },
  ],
}, during);
check("a shared name does not hide the other channel", twins.offline.length === 1 && twins.offline[0].href.includes("UCbbb"));
check("the channel that is on air is off the crawl", twins.offline.every((row) => !row.href.includes("UCaaa")));

// A blip must not borrow the other Alex's live card.
const borrowed = recall(
  { name: "Alex", platform: "youtube", href: "https://www.youtube.com/channel/UCbbbbbbbbbbbbbbbbbbbbbb/live", error: "rss 500", videos: null },
  {
    updated: iso(during - 5 * 60 * 1000),
    live: [{ name: "Alex", platform: "youtube", href: "https://www.youtube.com/watch?v=aaa", channel: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live" }],
    upcoming: [],
    offline: [],
  },
  during
);
check("a blip does not copy another channel's live card", borrowed.error === "rss 500");
const borrowedOffline = recall(
  { name: "Alex", platform: "youtube", href: "https://www.youtube.com/channel/UCbbb/live", error: "rss 500", videos: null },
  {
    updated: iso(during - 5 * 60 * 1000),
    live: [],
    upcoming: [],
    offline: [{ name: "Alex", platform: "youtube", href: "https://www.youtube.com/channel/UCaaa/live", title: "Not this channel", latest: iso(during - day) }],
  },
  during
);
check("a blip does not copy another channel's last show", borrowedOffline.error === "rss 500");
for (let step = 0; step < 48; step++) {
  const now = during - 12 * hour + step * hour;
  const live = [];
  const upcoming = [];
  const offline = [];
  for (let i = 0; i < 20; i++) {
    const start = during + (i - 10) * 3 * hour;
    const end = start + 2 * hour;
    const channel = "https://www.youtube.com/channel/UC" + String(i).padStart(2, "0") + "channelidxxxx/live";
    const onAir = now >= start && now < end;
    const picked = chooseBroadcasts("Twin", [
      { video: video("v" + i, "Show"), state: state({ isLiveNow: onAir, start: iso(start), end: iso(end) }) },
    ], now, channel);
    const placed = offlineCard({
      name: "Twin",
      href: channel,
      videos: [{ title: "Old", published: iso(start - day), href: "https://www.youtube.com/watch?v=old" + i, thumb: "" }],
      streams: [{ videoId: "old" + i, title: "Old", published: iso(start - day), href: "https://www.youtube.com/watch?v=old" + i, thumb: "" }],
      live: picked.live,
      upcoming: picked.upcoming,
    }, now);
    if (picked.live && picked.upcoming) check("one video is not live and upcoming", false);
    if (picked.live) live.push(picked.live);
    if (picked.upcoming) upcoming.push(picked.upcoming);
    if (placed.card) offline.push(placed.card);
    if (picked.live && placed.card) check("a live channel also got an offline card", false);
  }
  const board = splitBoard({ live, upcoming, offline }, now);
  const on = new Set(board.live.map((row) => row.channel));
  for (const row of board.offline) {
    if (on.has(row.href)) check("the board shows Twin live and offline together", false);
  }
  const seen = new Set();
  for (const row of board.live) {
    if (seen.has(row.href)) check("the same stream is live twice", false);
    seen.add(row.href);
  }
}

// Random clocks. The same rules, a few thousand times.
let seed = 20261130;
function rnd() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const span = 40 * day;
for (let i = 0; i < 4000; i++) {
  const now = Date.parse("2026-11-01T00:00:00Z") + Math.floor(rnd() * span);
  const start = now + Math.floor((rnd() - 0.5) * 30 * day);
  const endRoll = rnd();
  const end = endRoll < 0.33 ? null : start + Math.floor(rnd() * 8 * hour);
  const flagged = rnd() < 0.3;
  const content = rnd() < 0.8;
  const got = broadcastState(state({
    isLiveContent: content,
    isLiveNow: flagged,
    start: iso(start),
    end: end == null ? null : iso(end),
  }), now);
  const ended = end != null && end <= now;
  if (flagged) check("random live flag wins even after end", got === "live");
  else if (ended) check("random ended show is offline", got === "offline");
  else if (content && start > now && start - now < 14 * day && (end == null || end > start)) check("random future show is upcoming", got === "upcoming");
  else check("random leftover show is offline", got === "offline");

  const published = now - Math.floor(rnd() * 20 * day);
  const listed = watchList(
    [{ videoId: "u", published: iso(published) }],
    [{ videoId: "s", published: iso(published) }],
    now
  );
  const ids = listed.map((item) => item.videoId);
  check("random watch list has no duplicates", new Set(ids).size === ids.length);
}

// Labels do not jump the wrong way across a day.
for (let min = 0; min <= 60 * 30; min += 7) {
  const label = ago(iso(during - min * 60000), during);
  if (min < 48 * 60) check("under two days stays in hours or minutes: " + min, !label.endsWith("d ago") && !label.includes("mo") && !label.endsWith("y ago"));
}
check("a blank time stays blank", ahead("nope", during) === "");
check("past videos stay out of the video row", videoPicks(
  [
    { ...video("s", "Stream"), published: iso(during - hour) },
    { ...video("v", "Upload"), published: iso(during - 2 * hour) },
  ],
  new Set(["s"]),
  null,
  null,
  during - 14 * day,
  5,
  during
).length === 1);
check("the live video is not also the past stream", pastStream(
  [{ href: "https://www.youtube.com/watch?v=s", published: iso(during - hour), title: "Live" }],
  { href: "https://www.youtube.com/watch?v=s" },
  null,
  during
) === null);

const quiet = offlineCard({
  name: "Quiet",
  href: "https://www.youtube.com/channel/UCquiet/live",
  videos: [{ title: "Old", thumb: "", published: iso(during - 10 * day), href: "https://www.youtube.com/watch?v=old" }],
  streams: [],
  live: null,
  upcoming: null,
}, during);
check("a quiet channel still has one offline card", quiet.card?.name === "Quiet" && quiet.missed === false);

if (failed) {
  console.error(failed + " simulation failed");
  if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(1);
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log("simulation passed (4000 random clocks, 2 show days, 20 channels)");
}

export function simulationFailed() {
  return failed;
}
