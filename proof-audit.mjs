// Full-sheet ground truth vs pullYoutube. Run: node proof-audit.mjs
// Exit 1 on any hard MISS or FALSE_POSITIVE.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { pullYoutube, channelLivePage, resolveYoutubeChannelId, youtubeIdFromHref } from "./refresh.mjs";

const require = createRequire(import.meta.url);
const { feedFromTabs } = require("./js/sheet.js");
const SHEET_ID = "1cye_PUjUmvki5-V7wlj7Z66XpYA6RaBdFjyHIxZlrhY";
const root = path.dirname(fileURLToPath(import.meta.url));

const TABS = [
  ["YouTube", ["youtube", "twitch"]],
  ["Twitch", ["twitch"]],
  ["Telegram", ["telegram"]],
  ["TikTok", ["tiktok"]],
  ["Featured", ["featured"]],
];

function parseGviz(text, name) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error(name + " sheet");
  const parsed = JSON.parse(text.slice(start, end + 1));
  if (!parsed || parsed.status !== "ok") throw new Error(name + " sheet");
  return parsed;
}

async function loadYoutubeChannels() {
  const responses = [];
  for (const [name] of TABS) {
    const url =
      "https://docs.google.com/spreadsheets/d/" +
      SHEET_ID +
      "/gviz/tq?tqx=out:json&sheet=" +
      encodeURIComponent(name);
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
    if (!res.ok) throw new Error(name + " " + res.status);
    responses.push(parseGviz(await res.text(), name));
  }
  const feed = feedFromTabs(responses, Date.now(), TABS.map((tab) => tab[1]));
  const youtube = [];
  const seen = new Set();
  for (const item of [...(feed.offline || []), ...(feed.live || []), ...(feed.upcoming || [])]) {
    if (item.platform !== "youtube") continue;
    let id = youtubeIdFromHref(item.href);
    if (!id) id = await resolveYoutubeChannelId(item.href);
    if (!id) {
      console.log("skip unresolved youtube row", item.name, item.href);
      continue;
    }
    if (seen.has(id)) continue;
    seen.add(id);
    youtube.push({ id, name: item.name, href: item.href });
  }
  return youtube;
}

async function postPlayer(videoId) {
  const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: "2.20251130.01.00", hl: "en", gl: "US" } },
      videoId,
    }),
  });
  if (!res.ok) return { status: "HTTP_" + res.status };
  const json = await res.json();
  const d = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
  const v = json.videoDetails || {};
  return {
    status: json.playabilityStatus?.status || "",
    isLiveNow: d?.isLiveNow === true || v.isLive === true,
    isLiveContent: v.isLiveContent === true || v.isLive === true,
    start: d?.startTimestamp || null,
    end: d?.endTimestamp || null,
    title: v.title || "",
    channelId: v.channelId || json.microformat?.playerMicroformatRenderer?.externalChannelId || null,
  };
}

async function groundTruth(channelId) {
  const url = "https://www.youtube.com/channel/" + channelId + "/live";
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
    redirect: "follow",
  });
  if (!res.ok) return { truth: "unknown", reason: "http_" + res.status };
  const html = await res.text();
  const htmlOffline = /LIVE_STREAM_OFFLINE/.test(html);
  const htmlStyleLive = /"style"\s*:\s*"LIVE"/.test(html);
  const htmlIsLive = /"isLive"\s*:\s*true/.test(html);
  const ids = [];
  const finalUrl = res.url || "";
  const fromWatch = finalUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (fromWatch) ids.push(fromWatch[1]);
  for (const match of html.matchAll(/"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/g)) {
    if (!ids.includes(match[1])) ids.push(match[1]);
  }
  if (!ids.length) {
    if (htmlOffline) return { truth: "offline", reason: "no_video_offline" };
    return { truth: "unknown", reason: "no_videoId" };
  }

  let ownedOffline = null;
  for (const videoId of ids.slice(0, 12)) {
    const player = await postPlayer(videoId);
    const owner = player.channelId || null;
    if (owner && owner !== channelId) continue;
    if (!owner) continue;
    if (player.isLiveNow) {
      return { truth: "live", reason: "player_isLiveNow", videoId, player, htmlOffline, htmlStyleLive };
    }
    if (!ownedOffline) ownedOffline = { videoId, player };
  }

  if (htmlOffline) {
    return {
      truth: "offline",
      reason: "LIVE_STREAM_OFFLINE",
      videoId: ownedOffline?.videoId,
      player: ownedOffline?.player,
      htmlOffline,
      htmlStyleLive,
    };
  }
  if (ownedOffline && (htmlStyleLive || (htmlIsLive && !htmlOffline))) {
    return {
      truth: "live",
      reason: "html_live_signal",
      videoId: ownedOffline.videoId,
      player: ownedOffline.player,
      htmlOffline,
      htmlStyleLive,
      htmlIsLive,
    };
  }
  if (ownedOffline) {
    const status = ownedOffline.player.status || "";
    if (status === "LOGIN_REQUIRED" || status === "UNPLAYABLE" || status === "ERROR") {
      return {
        truth: "offline",
        reason: "vod_or_blocked_" + status,
        videoId: ownedOffline.videoId,
        player: ownedOffline.player,
        htmlOffline,
        htmlStyleLive,
      };
    }
    return {
      truth: "offline",
      reason: "no_live_signals",
      videoId: ownedOffline.videoId,
      player: ownedOffline.player,
      htmlOffline,
      htmlStyleLive,
    };
  }
  if (htmlOffline) return { truth: "offline", reason: "no_owned_video_offline" };
  return { truth: "unknown", reason: "no_owned_videoId" };
}

const channels = await loadYoutubeChannels();
console.log("channels=" + channels.length);

const misses = [];
const falses = [];
const unknowns = [];
const oks = [];

for (const ch of channels) {
  const truth = await groundTruth(ch.id);
  const row = await pullYoutube(ch);
  const weLive = !!row.live;
  const weUp = !!row.upcoming;
  let verdict = "OK";
  if (truth.truth === "live" && !weLive) {
    verdict = "MISS";
    misses.push({ ch, truth, row });
  } else if (truth.truth === "offline" && weLive) {
    verdict = "FALSE_POSITIVE";
    falses.push({ ch, truth, row });
  } else if (truth.truth === "unknown") {
    verdict = weLive ? "UNKNOWN_WE_LIVE" : "UNKNOWN";
    unknowns.push({ ch, truth, weLive, weUp });
  } else {
    oks.push(ch.name);
  }
  console.log(
    verdict,
    ch.name,
    "truth=" + truth.truth + "/" + truth.reason,
    "we=" + (weLive ? "LIVE" : weUp ? "UPCOMING" : "off"),
    truth.videoId || "",
  );
  await new Promise((r) => setTimeout(r, 400));
}

const report = {
  at: new Date().toISOString(),
  channels: channels.length,
  ok: oks.length,
  misses: misses.map((m) => ({ name: m.ch.name, id: m.ch.id, reason: m.truth.reason, videoId: m.truth.videoId })),
  falsePositives: falses.map((m) => ({
    name: m.ch.name,
    id: m.ch.id,
    reason: m.truth.reason,
    ourHref: m.row.live?.href,
    ourTitle: m.row.live?.title,
  })),
  unknowns: unknowns.map((u) => ({
    name: u.ch.name,
    id: u.ch.id,
    reason: u.truth.reason,
    weLive: u.weLive,
  })),
};

fs.writeFileSync(path.join(root, "proof-audit-out.json"), JSON.stringify(report, null, 2));
console.log("---");
console.log("ok=" + report.ok + " miss=" + report.misses.length + " false=" + report.falsePositives.length + " unknown=" + report.unknowns.length);
console.log("wrote proof-audit-out.json");

if (report.misses.length || report.falsePositives.length) {
  console.error("PROOF FAILED");
  process.exit(1);
}
console.log("PROOF PASSED");
