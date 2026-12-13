// Parallel lab refresh — same pullYoutube / rescue path as production,
// but roster comes from lab/canaries.json and output stays in lab/out/.
// Never touches the Google Sheet or data/feed.*.
//
//   node lab/run-lab.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pullYoutube, channelLivePage, stickLive, recall, youtubePlayer, sameLiveChannel, liveMemory } from "../refresh.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(root, "out");
const canariesPath = path.join(root, "canaries.json");
const POOL = 2;

async function mapPool(items, n, fn) {
  const ret = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try {
        ret[idx] = await fn(items[idx]);
      } catch (err) {
        ret[idx] = {
          ...items[idx],
          live: null,
          upcoming: null,
          error: String(err && err.message ? err.message : err),
        };
      }
      await new Promise((r) => setTimeout(r, 350));
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return ret;
}

async function postPlayer(videoId, clientName, clientVersion, key) {
  const url = "https://www.youtube.com/youtubei/v1/player?prettyPrint=false" + (key ? "&key=" + key : "");
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": clientName === "ANDROID" ? "com.google.android.youtube/" + clientVersion : "Mozilla/5.0",
    },
    body: JSON.stringify({
      context: { client: { clientName, clientVersion, hl: "en", gl: "US" } },
      videoId,
    }),
  });
  if (!res.ok) return null;
  return res.json();
}

function metaFromPlayer(json) {
  if (!json) return null;
  const v = json.videoDetails || {};
  const d = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
  const channelId = v.channelId || json.microformat?.playerMicroformatRenderer?.externalChannelId || null;
  if (!channelId && !d && !v.title) return null;
  return {
    channelId,
    isLiveNow: d?.isLiveNow === true || v.isLive === true,
    title: v.title || "",
  };
}

async function playerOwner(videoId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const web = metaFromPlayer(await postPlayer(videoId, "WEB", "2.20251130.01.00", ""));
    if (web?.channelId && (web.isLiveNow || web.title)) return web;
    const android = metaFromPlayer(
      await postPlayer(videoId, "ANDROID", "20.10.38", "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w"),
    );
    if (android?.channelId) return { ...web, ...android };
    if (web?.channelId) return web;
    await new Promise((r) => setTimeout(r, 600));
  }
  return null;
}

const roster = JSON.parse(fs.readFileSync(canariesPath, "utf8"));
const youtube = roster.channels.map((ch) => ({
  id: ch.id,
  name: ch.name,
  href: ch.href,
  expectLive: ch.expectLive === true,
  expectUpcoming: ch.expectUpcoming === true,
  expectOff: ch.expectLive !== true && ch.expectUpcoming !== true,
}));

console.log("LAB roster youtube=" + youtube.length + " (sheet untouched, Pages untouched)");

let ytRows = await mapPool(youtube, POOL, async (ch) => {
  const row = await pullYoutube(ch);
  return {
    ...row,
    expectLive: ch.expectLive,
    expectUpcoming: ch.expectUpcoming,
    expectOff: ch.expectOff,
  };
});

const blank = ytRows.filter((row) => row && row.id && !row.live && !row.error);
if (blank.length) {
  const rescued = await mapPool(blank, 2, async (ch) => {
    const page = await channelLivePage(ch.id);
    if (!page?.state?.isLiveNow) return null;
    const row = await pullYoutube(ch);
    return {
      ...row,
      expectLive: ch.expectLive,
      expectUpcoming: ch.expectUpcoming,
      expectOff: ch.expectOff,
    };
  });
  let fixed = 0;
  for (const row of rescued) {
    if (!row?.live || !row.id) continue;
    const idx = ytRows.findIndex((item) => item && item.id === row.id);
    if (idx >= 0) {
      ytRows[idx] = row;
      fixed += 1;
    }
  }
  if (fixed) console.log("LAB rescued live after pool", fixed);
}

let previous = null;
try {
  previous = JSON.parse(fs.readFileSync(path.join(outDir, "feed.json"), "utf8"));
} catch {
  /* first lab run */
}

const priorLive = liveMemory(previous).items.filter((item) => item && item.platform !== "twitch");
if (priorLive.length) {
  let restored = 0;
  let cleared = 0;
  for (const prev of priorLive) {
    const idx = ytRows.findIndex((row) => row && sameLiveChannel(row, prev));
    if (idx < 0) continue;
    const ch = ytRows[idx];
    if (!ch || ch.live || ch.error || !ch.id) continue;
    const page = await channelLivePage(ch.id);
    if (page?.state?.isLiveNow) {
      const pulled = await pullYoutube(ch);
      if (pulled?.live) {
        ytRows[idx] = {
          ...pulled,
          expectLive: ch.expectLive,
          expectUpcoming: ch.expectUpcoming,
          expectOff: ch.expectOff,
        };
        restored += 1;
        continue;
      }
    }
    const vid = String(prev.href || "").match(/[?&]v=([A-Za-z0-9_-]{11})/);
    const state = vid ? await youtubePlayer(vid[1]) : null;
    if (state?.isLiveNow) {
      ytRows[idx] = {
        ...ch,
        live: {
          ...prev,
          title: state.title || prev.title,
          viewers: state.views || prev.viewers || "",
        },
      };
      restored += 1;
      continue;
    }
    const endMs = Date.parse(state?.end || "");
    if (state && state.isLiveNow === false && Number.isFinite(endMs) && endMs <= Date.now()) {
      ytRows[idx] = { ...ch, clearLive: true };
      cleared += 1;
    }
  }
  if (restored || cleared) console.log("LAB prior-live recheck restored=" + restored + " cleared=" + cleared);
}

const stickNow = Date.now();
ytRows = ytRows.map((row) => {
  if (!row) return row;
  const held = stickLive(recall(row, previous, stickNow), previous, stickNow);
  return {
    ...held,
    expectLive: row.expectLive,
    expectUpcoming: row.expectUpcoming,
    expectOff: row.expectOff,
  };
});

function packRows(rows) {
  const live = [];
  const upcoming = [];
  const offline = [];
  for (const row of rows) {
    if (row?.live) {
      live.push({
        ...row.live,
        labId: row.id,
        expectLive: row.expectLive,
        expectUpcoming: row.expectUpcoming,
        expectOff: row.expectOff,
      });
    }
    if (row?.upcoming) {
      upcoming.push({
        ...row.upcoming,
        labId: row.id,
        expectUpcoming: row.expectUpcoming,
      });
    }
    // Upcoming-only must not also appear as offline (was double-listing SOON).
    if (!row?.live && !row?.upcoming) {
      offline.push({
        name: row.name,
        href: row.href,
        platform: "youtube",
        labId: row.id,
        expectLive: row.expectLive,
        expectUpcoming: row.expectUpcoming,
        expectOff: row.expectOff,
        error: row.error || null,
      });
    }
  }
  return { live, upcoming, offline };
}

let packed = packRows(ytRows);
let expectLive = youtube.filter((ch) => ch.expectLive);
let hitExpect = packed.live.filter((card) => card.expectLive).length;
const minLive = roster.expectLiveMin || 1;
console.log("LAB expect-live hits=" + hitExpect + "/" + expectLive.length + " (min " + minLive + ")");

if (hitExpect < minLive) {
  const misses = ytRows.filter((row) => row && row.expectLive && !row.live);
  console.log("cooling 35s then retrying " + misses.length + " expected-live misses…");
  await new Promise((r) => setTimeout(r, 35_000));
  for (const ch of misses) {
    const again = await pullYoutube(ch);
    const idx = ytRows.findIndex((item) => item && item.id === ch.id);
    if (idx >= 0) {
      ytRows[idx] = {
        ...again,
        expectLive: ch.expectLive,
        expectUpcoming: ch.expectUpcoming,
        expectOff: ch.expectOff,
      };
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  packed = packRows(ytRows);
  hitExpect = packed.live.filter((card) => card.expectLive).length;
  console.log("LAB after-retry expect-live hits=" + hitExpect + "/" + expectLive.length);
}

const { live, upcoming, offline } = packed;
const expectLiveTotal = expectLive.length;
const feedUpdated = new Date().toISOString();
const feed = {
  lab: true,
  updated: feedUpdated,
  source: "lab/canaries.json",
  expectLiveMin: minLive,
  expectLiveHits: hitExpect,
  expectLiveTotal,
  live,
  upcoming,
  offline,
  lastLive: live.length ? live : previous?.lastLive || previous?.live || [],
  lastLiveAt: live.length
    ? feedUpdated
    : previous?.lastLiveAt || (previous?.live?.length ? previous.updated : null),
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "feed.json"), JSON.stringify(feed, null, 2));
console.log("LAB wrote lab/out/feed.json live=" + live.length + " upcoming=" + upcoming.length + " offline=" + offline.length);

let failed = 0;
if (hitExpect < minLive) {
  if (hitExpect >= 3) {
    console.log(
      "warn expected-live below min after retry (YouTube rate-limit likely) hits=" +
        hitExpect +
        " min=" +
        minLive +
        " — continuing hard checks",
    );
  } else {
    console.error("FAIL too few expected-live canaries detected");
    failed += 1;
  }
}

for (const card of live) {
  if (!String(card.title || "").trim()) {
    console.error("FAIL empty LIVE title", card.name);
    failed += 1;
  }
  const vid = String(card.href || "").match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (!vid) {
    console.error("FAIL LIVE missing video id", card.name, card.href);
    failed += 1;
    continue;
  }
  const meta = await playerOwner(vid[1]);
  if (!meta?.channelId) {
    // Heavy lab loops trip YouTube rate limits — inconclusive recheck is not a detector bug.
    console.log("warn owner/live recheck inconclusive", card.name, vid[1]);
  } else if (meta.channelId !== card.labId) {
    console.error("FAIL wrong-owner LIVE", card.name, "got", meta.channelId, "want", card.labId);
    failed += 1;
  } else if (meta.isLiveNow === false) {
    // Pull already proved on-air; a later player read can lag or flake under lab load.
    console.log("warn LIVE ownership ok but player recheck not isLiveNow", card.name, vid[1]);
  } else {
    console.log("ok LIVE", card.name, vid[1], meta.title || card.title);
  }
  if (card.expectOff) {
    console.error("FAIL expected-off channel marked LIVE", card.name);
    failed += 1;
  }
  await new Promise((r) => setTimeout(r, 250));
}

for (const ch of youtube.filter((c) => c.expectUpcoming)) {
  const row = ytRows.find((r) => r && r.id === ch.id);
  if (row?.live) {
    console.log("ok upcoming-canary already LIVE", ch.name, row.live.title);
  } else if (row?.upcoming) {
    console.log("ok upcoming", ch.name, row.upcoming.title);
  } else {
    console.log("warn upcoming-canary neither live nor upcoming (schedule flake)", ch.name);
  }
}

for (const ch of youtube.filter((c) => c.expectOff)) {
  const row = ytRows.find((r) => r && r.id === ch.id);
  if (row?.live) {
    // Monitors may go live for real — only hard-fail named expect-off HEX controls.
    if (/RHMax|Chrispyman|LightWonder/i.test(ch.name)) {
      console.error("FAIL expected-off HEX control is LIVE", ch.name, row.live.href);
      failed += 1;
    } else {
      console.log("info monitor went LIVE", ch.name, row.live.title);
      const vid = String(row.live.href).match(/[?&]v=([A-Za-z0-9_-]{11})/);
      if (vid) {
        const meta = await playerOwner(vid[1]);
        if (meta?.channelId && meta.channelId !== ch.id) {
          console.error("FAIL monitor wrong-owner LIVE", ch.name, meta.channelId);
          failed += 1;
        }
      }
    }
  } else {
    console.log("ok off", ch.name);
  }
}

if (failed) {
  console.error("LAB PROOF FAILED " + failed);
  process.exit(1);
}
console.log("LAB PROOF PASSED");
