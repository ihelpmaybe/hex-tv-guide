// Break the guide on purpose. Run: node sim.mjs
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import {
  broadcastState,
  chooseBroadcasts,
  offlineCard,
  recall,
  stickLive,
  watchList,
  pastStream,
  videoPicks,
  reconcileDataApiLive,
  crossCheckDataApi,
  dataApiNeedsPlayer,
  holdDueUpcoming,
  readPlayer,
  proveLiveOwned,
  mergeWebAndroid,
  channelHref,
  pickChannelIdFromHtml,
} from "./refresh.mjs";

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
    // LIVE or SOON owns the channel — offline twin stays off the crawl.
    if (board.live.length || board.upcoming.length) {
      check(name + " leaves the crawl while live or soon", !crawled.includes(channel));
    } else {
      check(name + " returns to the crawl when offline", crawled.includes(channel));
    }
    const names = new Set();
    for (const row of [...board.live, ...board.upcoming]) {
      check(name + " is not listed twice", !names.has(row.href));
      names.add(row.href);
    }
  }
}

const denver = Date.parse("2026-11-30T19:00:00Z");
// Full-length UC… ids (20+ after UC) so channelKey matches LIVE.channel to offline href.
const rhmaxUc = "https://www.youtube.com/channel/UCrhmaxaaaaaaaaaaaaaaaaaa/live";
const wolfUc = "https://www.youtube.com/channel/UCwolfaaaaaaaaaaaaaaaaaa/live";
dayOf("RHMax", rhmaxUc, "jgcQcV3DbFM", denver - day, Date.parse("2026-11-30T19:32:17Z"), Date.parse("2026-11-30T20:16:42Z"));
dayOf("SaintWolfVision", wolfUc, "8u8jVJhyJz8", denver - 2 * hour, Date.parse("2026-11-30T20:42:41Z"), Date.parse("2026-11-30T22:09:41Z"));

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
], during, rhmaxUc);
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
    const channel = "https://www.youtube.com/channel/UC" + String(i).padStart(2, "0") + "channelidxxxxxxxxxx/live";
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
  if (flagged && start > now) {
    if (content !== false && start - now < 14 * day && (end == null || end > start)) {
      check("random future live bit is upcoming", got === "upcoming");
    } else check("random future live bit outside window offline", got === "offline");
  } else if (flagged) check("random live flag wins even after end", got === "live");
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

// --- Footgun battery: board + sticky/recall (the lies that pissed off strangers) ---
const footNow = Date.parse("2026-12-15T14:00:00Z");
const priorLiveFeed = {
  updated: iso(footNow - 5 * 60 * 1000),
  live: [
    {
      name: "Ghost",
      platform: "twitch",
      href: "https://twitch.tv/ghost_stream",
      title: "Still on?",
      viewers: 1,
    },
  ],
  upcoming: [],
  offline: [],
  lastLive: [],
};

const clearedTwitch = stickLive(
  {
    name: "Ghost",
    login: "ghost_stream",
    live: {
      name: "Ghost",
      platform: "twitch",
      href: "https://twitch.tv/ghost_stream",
    },
    clearLive: true,
    error: "twitch 500",
  },
  priorLiveFeed,
  footNow
);
check("footgun clearLive kills stuffed twitch live", clearedTwitch.live == null);

const recallBlocked = recall(
  {
    name: "Ghost",
    login: "ghost_stream",
    live: null,
    clearLive: true,
    error: "twitch 500",
  },
  priorLiveFeed,
  footNow
);
check("footgun recall will not resurrect clearLive", recallBlocked.live == null);

const dueButNotLive = splitBoard(
  {
    live: [],
    upcoming: [
      {
        name: "LateShow",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=lateshow123",
        start: iso(footNow - hour),
      },
    ],
    offline: [],
  },
  footNow
);
check("footgun overdue upcoming is not LIVE", dueButNotLive.live.length === 0);
check("footgun overdue past due-hold leaves SOON", dueButNotLive.upcoming.length === 0);
const dueHeld = splitBoard(
  {
    live: [],
    upcoming: [
      {
        name: "JustDue",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=justdue1234",
        start: iso(footNow - 10 * 60 * 1000),
      },
    ],
    offline: [],
  },
  footNow
);
check("footgun just-overdue stays due not LIVE", dueHeld.live.length === 0 && dueHeld.upcoming.length === 1 && dueHeld.upcoming[0].due === true);

const twinLive = splitBoard(
  {
    live: [
      { name: "Same", platform: "twitch", href: "https://twitch.tv/same_login", id: "" },
      { name: "Same2", platform: "twitch", href: "https://twitch.tv/same_login", id: "" },
    ],
    upcoming: [],
    offline: [
      { name: "Same", platform: "twitch", href: "https://twitch.tv/same_login" },
    ],
  },
  footNow
);
check("footgun dedupes twin twitch LIVE", twinLive.live.length === 1);
check("footgun drops offline twin of live twitch", twinLive.offline.length === 0);

const ucLive = {
  name: "Creator",
  platform: "youtube",
  id: "UCaaaaaaaaaaaaaaaaaaaaaa",
  href: "https://www.youtube.com/watch?v=abcabcabcab",
  channel: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live",
};
const handleOffline = {
  name: "Creator",
  platform: "youtube",
  href: "https://www.youtube.com/@Creator/live",
};
// When live carries UC id, offline @ twin must still leave if keys collide via id on live only —
// @ offline key is yt:@creator; live is yt:uc… — different keys. Footgun: document current law.
const handleTwin = splitBoard(
  { live: [ucLive], upcoming: [], offline: [handleOffline] },
  footNow
);
check(
  "footgun UC-live drops @ offline same display name",
  handleTwin.live.length === 1 && handleTwin.offline.length === 0
);

// Upload with stray isLiveNow must not become LIVE.
const strayFlag = chooseBroadcasts(
  "Upload",
  [
    {
      video: video("upload11111", "Not a stream"),
      state: state({ isLiveContent: false, isLiveNow: true, start: iso(footNow - hour) }),
    },
  ],
  footNow,
  "https://www.youtube.com/channel/UCuploaduploaduploaduplo/live"
);
check("footgun stray isLiveNow on upload is not LIVE", strayFlag.live == null);

// Name-collision sticky: @handle row must not steal another UC's LIVE by display name.
const nameThief = stickLive(
  {
    name: "SharedName",
    platform: "youtube",
    href: "https://www.youtube.com/@SharedName/live",
    live: null,
    error: "rss 500",
    videos: [],
  },
  {
    updated: iso(footNow - 5 * 60 * 1000),
    live: [
      {
        name: "SharedName",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=stolensteal",
        channel: "https://www.youtube.com/channel/UCstolenstolenstolenstol/live",
      },
    ],
    upcoming: [],
    offline: [],
  },
  footNow
);
check("footgun name collision does not sticky wrong UC", nameThief.live == null);

const nameRecall = recall(
  {
    name: "SharedName",
    platform: "youtube",
    href: "https://www.youtube.com/@SharedName/live",
    error: "rss 500",
    videos: null,
  },
  {
    updated: iso(footNow - 5 * 60 * 1000),
    live: [
      {
        name: "SharedName",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=stolensteal",
        channel: "https://www.youtube.com/channel/UCstolenstolenstolenstol/live",
      },
    ],
    upcoming: [],
    offline: [],
  },
  footNow
);
check("footgun name collision does not recall wrong UC", nameRecall.live == null);

// Twitch error must not sticky (assembly has no second prove).
const twitchNoStick = stickLive(
  {
    name: "Coffee",
    login: "cryptocoffee369",
    live: null,
    error: "twitch 500",
  },
  {
    updated: iso(footNow - 5 * 60 * 1000),
    live: [
      {
        name: "Coffee",
        platform: "twitch",
        href: "https://twitch.tv/cryptocoffee369",
        title: "Gone",
      },
    ],
    upcoming: [],
    offline: [],
  },
  footNow
);
check("footgun twitch error never stickies LIVE", twitchNoStick.live == null);

// Exact T0 start with empty live — not LIVE, not SOON.
const atExactStart = splitBoard(
  {
    live: [],
    upcoming: [
      {
        name: "OnTheDot",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=onthedot111",
        start: iso(footNow),
      },
    ],
    offline: [],
  },
  footNow
);
check("footgun start===now is not LIVE", atExactStart.live.length === 0);
check("footgun start===now stays due in SOON", atExactStart.upcoming.length === 1 && atExactStart.upcoming[0].due === true);

// LIVE with UC id drops offline /channel/UC twin even when live.href is a watch URL.
const watchOnlyLive = splitBoard(
  {
    live: [
      {
        name: "Creator",
        platform: "youtube",
        id: "UCaaaaaaaaaaaaaaaaaaaaaa",
        href: "https://www.youtube.com/watch?v=abcabcabcab",
      },
    ],
    upcoming: [],
    offline: [
      {
        name: "Creator",
        platform: "youtube",
        href: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live",
      },
    ],
  },
  footNow
);
check("footgun watch+id LIVE drops UC offline twin", watchOnlyLive.live.length === 1 && watchOnlyLive.offline.length === 0);

// Display-name alone is not an identity — empty-href offline with same label stays
// (no tw-name / name: keys). Login-keyed LIVE still drops offline with the same login href.
const twNameTwin = splitBoard(
  {
    live: [{ name: "Coffee Show", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
    upcoming: [],
    offline: [{ name: "Coffee Show", platform: "twitch", href: "" }],
  },
  footNow
);
check("footgun display-name alone does not drop empty-href offline", twNameTwin.offline.length === 1);
const twLoginTwin = splitBoard(
  {
    live: [{ name: "Coffee Show", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
    upcoming: [],
    offline: [{ name: "Other Label", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
  },
  footNow
);
check("footgun twitch login LIVE drops same-login offline", twLoginTwin.offline.length === 0);

check(
  "footgun reconcile kills stale Data API live",
  reconcileDataApiLive(
    { isLiveNow: true, end: null, source: "dataApi" },
    { isLiveNow: false, end: iso(footNow - hour), source: "innertube" }
  )?.isLiveNow === false
);
check(
  "footgun Data API upcoming lag yields to innertube live",
  crossCheckDataApi(
    { isLiveNow: false, isLiveContent: true, start: iso(footNow - 60 * 1000), end: null, source: "dataApi" },
    { isLiveNow: true, isLiveContent: true, start: iso(footNow - 60 * 1000), end: null, channelId: "UCaaaaaaaaaaaaaaaaaaaaaa" }
  )?.isLiveNow === true
);
check(
  "footgun settled Data API end skips extra player",
  dataApiNeedsPlayer({ isLiveNow: false, end: iso(footNow - hour), start: iso(footNow - 2 * hour) }, footNow) === false
);
check(
  "footgun due-hold keeps overdue SOON on the feed row",
  holdDueUpcoming(
    { name: "Late", id: "UCaaaaaaaaaaaaaaaaaaaaaa", href: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live", live: null, upcoming: null },
    { upcoming: [{ name: "Late", platform: "youtube", channel: "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live", href: "https://www.youtube.com/watch?v=lateshow123", start: iso(footNow - 10 * 60 * 1000) }] },
    footNow
  )?.upcoming?.href.endsWith("lateshow123") === true
);
check(
  "footgun bare isLive without details is offline",
  readPlayer({
    videoDetails: { videoId: "barebarebare", isLive: true, isLiveContent: true },
  })?.isLiveNow === false
);
check(
  "footgun proveLiveOwned rejects missing UC",
  proveLiveOwned({ isLiveNow: true, channelId: "UCaaaaaaaaaaaaaaaaaaaaaa" }, "") === false
);
check(
  "footgun proveLiveOwned rejects wrong UC",
  proveLiveOwned({ isLiveNow: true, channelId: "UCbbbbbbbbbbbbbbbbbbbbbb" }, "UCaaaaaaaaaaaaaaaaaaaaaa") === false
);
check(
  "footgun channelHref prefers UC id over @ href",
  channelHref({
    id: "UCaaaaaaaaaaaaaaaaaaaaaa",
    href: "https://www.youtube.com/@Creator/live",
  }) === "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live"
);
const androidOnly = mergeWebAndroid(null, {
  isLiveNow: true,
  isLiveContent: true,
  end: null,
});
check("footgun mergeWebAndroid damps android-only LIVE", androidOnly?.isLiveNow === false);
const webEnded = mergeWebAndroid(
  {
    isLiveNow: false,
    isLiveContent: true,
    end: iso(footNow - hour),
  },
  { isLiveNow: true, isLiveContent: true, end: null },
  footNow
);
check("footgun mergeWebAndroid past web end beats android LIVE", webEnded?.isLiveNow === false);
check(
  "footgun future start with live bit is upcoming",
  broadcastState(state({ isLiveNow: true, start: iso(footNow + hour), end: null }), footNow) === "upcoming"
);
check(
  "footgun reconcile damps Data API when tube missing",
  reconcileDataApiLive({ isLiveNow: true, end: null, source: "dataApi" }, null)?.isLiveNow === false
);
check(
  "footgun proveLiveOwned rejects future start",
  proveLiveOwned(
    { isLiveNow: true, channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", start: iso(footNow + hour) },
    "UCaaaaaaaaaaaaaaaaaaaaaa",
    footNow
  ) === false
);
check(
  "footgun pickChannelId uses handle window",
  pickChannelIdFromHtml(
    "https://www.youtube.com/@Creator/live",
    '@Creator "browseId":"UCaaaaaaaaaaaaaaaaaaaaaa"',
    "https://www.youtube.com/@Creator"
  ) === "UCaaaaaaaaaaaaaaaaaaaaaa"
);

const soonAndOff = splitBoard(
  {
    live: [],
    upcoming: [
      {
        name: "SoonShow",
        platform: "youtube",
        id: "UCcccccccccccccccccccccc",
        href: "https://www.youtube.com/watch?v=soonsoonsoo",
        start: iso(footNow + hour),
      },
    ],
    offline: [
      {
        name: "SoonShow",
        platform: "youtube",
        href: "https://www.youtube.com/channel/UCcccccccccccccccccccccc/live",
      },
    ],
  },
  footNow
);
check("footgun upcoming drops offline same UC", soonAndOff.upcoming.length === 1 && soonAndOff.offline.length === 0);

// Monte Carlo board: random live+offline mixes must never paint the same channelKey twice on air.
// Also stress YouTube UC id keys never collide with a twin offline on the same UC.
seed = 424242;
for (let i = 0; i < 2000; i++) {
  const n = 1 + Math.floor(rnd() * 5);
  const liveRows = [];
  const offlineRows = [];
  for (let j = 0; j < n; j++) {
    const login = "user" + Math.floor(rnd() * 8);
    const row = {
      name: login,
      platform: "twitch",
      href: "https://twitch.tv/" + login,
    };
    if (rnd() < 0.4) liveRows.push(row);
    else offlineRows.push(row);
  }
  const board = splitBoard({ live: liveRows, upcoming: [], offline: offlineRows }, footNow);
  const keys = new Set();
  for (const row of board.live) {
    const k = (row.href || "").toLowerCase();
    if (keys.has(k)) check("monte carlo duplicate live href", false);
    keys.add(k);
  }
  for (const row of board.offline) {
    if (keys.has((row.href || "").toLowerCase())) {
      check("monte carlo live+offline same twitch", false);
    }
  }
}

// YouTube UC monte carlo — live+id must never leave the same UC in offline.
seed = 31337;
for (let i = 0; i < 1500; i++) {
  const n = 1 + Math.floor(rnd() * 4);
  const liveRows = [];
  const offlineRows = [];
  for (let j = 0; j < n; j++) {
    const uc = "UC" + String(10000000000000000000 + Math.floor(rnd() * 8)).padStart(22, "0").slice(0, 22);
    if (rnd() < 0.45) {
      liveRows.push({
        name: "ch" + j,
        platform: "youtube",
        id: uc,
        href: "https://www.youtube.com/watch?v=" + ("abcdefghijk".slice(0, 11)),
      });
    }
    offlineRows.push({
      name: "ch" + j,
      platform: "youtube",
      href: "https://www.youtube.com/channel/" + uc + "/live",
    });
  }
  const board = splitBoard({ live: liveRows, upcoming: [], offline: offlineRows }, footNow);
  const onAir = new Set(board.live.map((r) => (r.id || "").toLowerCase()).filter(Boolean));
  for (const row of board.offline) {
    const uc = String(row.href || "").match(/\/channel\/(UC[\w-]{20,})/i)?.[1]?.toLowerCase();
    if (uc && onAir.has(uc)) check("monte carlo youtube live+offline same UC", false);
  }
}

// Extra random broadcastState stress
seed = 777777;
for (let i = 0; i < 8000; i++) {
  const now = Date.parse("2026-11-01T00:00:00Z") + Math.floor(rnd() * span);
  const start = now + Math.floor((rnd() - 0.5) * 30 * day);
  const end = rnd() < 0.4 ? null : start + Math.floor(rnd() * 12 * hour);
  const flagged = rnd() < 0.25;
  const content = rnd() < 0.85;
  const got = broadcastState(
    state({
      isLiveContent: content,
      isLiveNow: flagged,
      start: iso(start),
      end: end == null ? null : iso(end),
    }),
    now
  );
  if (flagged && start > now) {
    if (content !== false && start - now < 14 * day && (end == null || end > start)) {
      check("stress future live bit is upcoming", got === "upcoming");
    } else check("stress future live bit outside window offline", got === "offline");
  } else if (flagged) check("stress live flag is live", got === "live");
  else if (end != null && end <= now) check("stress ended is offline", got === "offline");
  else if (content && start > now && start - now < 14 * day && (end == null || end > start)) {
    check("stress future is upcoming", got === "upcoming");
  } else check("stress leftover offline", got === "offline");
}

if (failed) {
  console.error(failed + " simulation failed");
  if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(1);
} else if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log("simulation passed (12000+ clocks, footguns, board monte carlo)");
}

export function simulationFailed() {
  return failed;
}
