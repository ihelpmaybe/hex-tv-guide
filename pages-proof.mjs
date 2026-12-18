// Prove the public Pages feed: every LIVE card's video belongs to that channel.
// Run: node pages-proof.mjs
const FEED = "https://raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/feed.json";

async function playerMeta(videoId) {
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
      const v = json.videoDetails || {};
      const d = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
      return {
        channelId: v.channelId || json.microformat?.playerMicroformatRenderer?.externalChannelId || null,
        title: v.title || "",
        isLiveNow: d?.isLiveNow === true || v.isLive === true,
        status: json.playabilityStatus?.status || "",
      };
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

const stamp = Date.now();
const res = await fetch(FEED + "?t=" + stamp, { headers: { "Cache-Control": "no-cache" } });
if (!res.ok) {
  console.error("FEED HTTP " + res.status);
  process.exit(1);
}
const feed = await res.json();
const live = Array.isArray(feed.live) ? feed.live : [];
console.log("pages updated=" + feed.updated + " live=" + live.length + " upcoming=" + (feed.upcoming || []).length);

let failed = 0;
for (const card of live) {
  if (card.platform && card.platform !== "youtube") {
    console.log("skip non-youtube", card.name, card.platform);
    continue;
  }
  const vid = String(card.href || "").match(/[?&]v=([A-Za-z0-9_-]{11})/);
  const ch = String(card.channel || "").match(/\/channel\/(UC[\w-]{20,})/);
  if (!vid) {
    console.error("FAIL", card.name, "LIVE href missing video id", card.href);
    failed += 1;
    continue;
  }
  if (!ch) {
    console.error("FAIL", card.name, "LIVE card missing channel id", card.channel);
    failed += 1;
    continue;
  }
  if (!String(card.title || "").trim()) {
    console.error("FAIL", card.name, "LIVE title empty");
    failed += 1;
  }
  const meta = await playerMeta(vid[1]);
  // Fail closed: inconclusive player must not green-pass a LIVE card.
  if (!meta) {
    console.error("FAIL", card.name, "player inconclusive for", vid[1], "(cannot prove ownership or live)");
    failed += 1;
    continue;
  }
  if (!meta.channelId) {
    console.error("FAIL", card.name, "player withheld channelId for", vid[1], "(cannot prove ownership)");
    failed += 1;
    continue;
  }
  if (meta.channelId !== ch[1]) {
    console.error(
      "FAIL",
      card.name,
      "wrong-owner LIVE",
      vid[1],
      "owner=" + meta.channelId,
      "expected=" + ch[1],
      "title=" + meta.title,
    );
    failed += 1;
    continue;
  }
  if (!meta.isLiveNow) {
    console.error("FAIL", card.name, "Pages LIVE but player isLiveNow=false", vid[1], meta.title || card.title);
    failed += 1;
    continue;
  }
  console.log("ok", card.name, vid[1], meta.title || card.title);
  await new Promise((r) => setTimeout(r, 300));
}

if (failed) {
  console.error("PAGES PROOF FAILED " + failed);
  process.exit(1);
}
console.log("PAGES PROOF PASSED (live cards checked=" + live.filter((c) => !c.platform || c.platform === "youtube").length + ")");
