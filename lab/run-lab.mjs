// Parallel lab refresh — same pullYoutube / rescue path as production,
// but roster comes from lab/canaries.json and output stays in lab/out/.
// Never touches the Google Sheet or data/feed.*.
//
//   node lab/run-lab.mjs
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { pullYoutube, channelLivePage } from "../refresh.mjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(root, "out");
const canariesPath = path.join(root, "canaries.json");
const POOL = 3;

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
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return ret;
}

async function playerOwner(videoId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify({
        context: { client: { clientName: "WEB", clientVersion: "2.20251130.01.00", hl: "en", gl: "US" } },
        videoId,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      const owner =
        json.videoDetails?.channelId ||
        json.microformat?.playerMicroformatRenderer?.externalChannelId ||
        null;
      const d = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
      const v = json.videoDetails || {};
      return {
        channelId: owner,
        isLiveNow: d?.isLiveNow === true || v.isLive === true,
        title: v.title || "",
      };
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

const roster = JSON.parse(fs.readFileSync(canariesPath, "utf8"));
const youtube = roster.channels.map((ch) => ({
  id: ch.id,
  name: ch.name,
  href: ch.href,
  expectLive: ch.expectLive === true,
  expectOff: ch.expectLive === false,
}));

console.log("LAB roster youtube=" + youtube.length + " (sheet untouched, Pages untouched)");

let ytRows = await mapPool(youtube, POOL, async (ch) => {
  const row = await pullYoutube(ch);
  return { ...row, expectLive: ch.expectLive, expectOff: ch.expectOff };
});

const blank = ytRows.filter((row) => row && row.id && !row.live && !row.error);
if (blank.length) {
  const rescued = await mapPool(blank, 2, async (ch) => {
    const page = await channelLivePage(ch.id);
    if (!page?.state?.isLiveNow) return null;
    const row = await pullYoutube(ch);
    return { ...row, expectLive: ch.expectLive, expectOff: ch.expectOff };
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

const live = [];
const upcoming = [];
const offline = [];
for (const row of ytRows) {
  if (row?.live) live.push({ ...row.live, labId: row.id, expectLive: row.expectLive, expectOff: row.expectOff });
  if (row?.upcoming) upcoming.push(row.upcoming);
  if (!row?.live) {
    offline.push({
      name: row.name,
      href: row.href,
      platform: "youtube",
      labId: row.id,
      expectLive: row.expectLive,
      expectOff: row.expectOff,
      error: row.error || null,
    });
  }
}

const feed = {
  lab: true,
  updated: new Date().toISOString(),
  source: "lab/canaries.json",
  live,
  upcoming,
  offline,
};

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, "feed.json"), JSON.stringify(feed, null, 2));
console.log("LAB wrote lab/out/feed.json live=" + live.length + " upcoming=" + upcoming.length + " offline=" + offline.length);

let failed = 0;
const expectLive = youtube.filter((ch) => ch.expectLive);
const hitExpect = live.filter((card) => card.expectLive).length;
console.log("LAB expect-live hits=" + hitExpect + "/" + expectLive.length + " (min " + (roster.expectLiveMin || 1) + ")");

if (hitExpect < (roster.expectLiveMin || 1)) {
  console.error("FAIL too few expected-live canaries detected");
  failed += 1;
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
    console.log("warn owner inconclusive", card.name, vid[1]);
  } else if (meta.channelId !== card.labId) {
    console.error("FAIL wrong-owner LIVE", card.name, "got", meta.channelId, "want", card.labId);
    failed += 1;
  } else {
    console.log("ok LIVE", card.name, vid[1], meta.title || card.title);
  }
  if (meta && meta.isLiveNow === false) {
    console.error("FAIL lab LIVE but player not isLiveNow", card.name, vid[1]);
    failed += 1;
  }
  if (card.expectOff) {
    console.error("FAIL expected-off channel marked LIVE", card.name);
    failed += 1;
  }
}

for (const ch of youtube.filter((c) => c.expectOff)) {
  const row = ytRows.find((r) => r && r.id === ch.id);
  if (row?.live) {
    console.error("FAIL expected-off is LIVE", ch.name, row.live.href);
    failed += 1;
  } else {
    console.log("ok off", ch.name);
  }
}

if (failed) {
  console.error("LAB PROOF FAILED " + failed);
  process.exit(1);
}
console.log("LAB PROOF PASSED");
