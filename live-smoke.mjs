// Network live smoke. Hits real currently-live YouTube channels through pullYoutube.
// Run: node live-smoke.mjs
import { pullYoutube, channelLivePage, broadcastState } from "./refresh.mjs";

const CANARIES = [
  { name: "NASA", id: "UCLA_DiR1FfKNvjuUpBHmylQ", href: "https://www.youtube.com/channel/UCLA_DiR1FfKNvjuUpBHmylQ/live" },
  { name: "Sky News", id: "UCoMdktPbSTixAyNGwb-UYkQ", href: "https://www.youtube.com/channel/UCoMdktPbSTixAyNGwb-UYkQ/live" },
  { name: "ABC News", id: "UCBi2mrWuNuyYy4gbM6fU18Q", href: "https://www.youtube.com/channel/UCBi2mrWuNuyYy4gbM6fU18Q/live" },
  { name: "France 24", id: "UCQfwfsi5VrQ8yKZ-UWmAEFg", href: "https://www.youtube.com/channel/UCQfwfsi5VrQ8yKZ-UWmAEFg/live" },
  { name: "Al Jazeera English", id: "UCNye-wNBqNL5ZzHSJj3l8Bg", href: "https://www.youtube.com/channel/UCNye-wNBqNL5ZzHSJj3l8Bg/live" },
];

let failed = 0;
function check(name, cond) {
  if (cond) {
    console.log("ok " + name);
    return;
  }
  failed += 1;
  console.error("FAIL " + name);
}

check(
  "page-forced live clears stale end",
  broadcastState(
    { isLiveNow: true, isLiveContent: true, start: "2026-12-02T21:00:00Z", end: null },
    Date.parse("2026-12-02T22:00:00Z"),
  ) === "live",
);

const page = await channelLivePage(CANARIES[0].id);
check("NASA /live page reports live", !!page?.videoId);
if (page) console.log("  nasa page", page.videoId, page.title);

async function pullWithRetry(ch) {
  let row = await pullYoutube(ch);
  if (row.live) return row;
  await new Promise((r) => setTimeout(r, 1500));
  row = await pullYoutube(ch);
  return row;
}

const rows = [];
for (const ch of CANARIES) {
  const row = await pullWithRetry(ch);
  rows.push(row);
  const ok = !!row.live?.href;
  if (ok) console.log("ok " + ch.name + " lands in LIVE");
  else console.log("warn " + ch.name + " miss (YouTube flake or offline) — " + (row.error || "no live card"));
  if (ok) console.log("  live", ch.name, row.live.title, row.live.href);
  await new Promise((r) => setTimeout(r, 800));
}

const liveHits = rows.filter((row) => row.live).length;
check("at least 3 canaries show live", liveHits >= 3);
console.log("liveHits=" + liveHits + "/" + CANARIES.length);

const ENDED = [
  { name: "RHMax", id: "UCr0gzahZCqgenTvVjr2Kmmg", href: "https://www.youtube.com/channel/UCr0gzahZCqgenTvVjr2Kmmg/live" },
  { name: "Chrispyman", id: "UCu1_bDtIlBAYXoJzdcgudrA", href: "https://www.youtube.com/channel/UCu1_bDtIlBAYXoJzdcgudrA/live" },
  { name: "LightWonder", id: "UCSKO0E7neA5ys2A_1zE71ow", href: "https://www.youtube.com/channel/UCSKO0E7neA5ys2A_1zE71ow/live" },
];

for (const ch of ENDED) {
  const pageOff = await channelLivePage(ch.id);
  const row = await pullYoutube(ch);
  check(ch.name + " /live not falsely on-air", !pageOff);
  check(ch.name + " pullYoutube not falsely LIVE", !row.live);
  console.log("  ended", ch.name, "page=" + !!pageOff, "live=" + !!row.live);
}

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("live-smoke passed");
