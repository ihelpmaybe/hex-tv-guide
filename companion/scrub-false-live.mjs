/**
 * Drop LIVE cards that fail prove right now (YouTube player / Twitch GQL).
 * Companion safety net when refresh is too slow to publish clearLive.
 *
 *   node companion/scrub-false-live.mjs [path/to/feed.json]
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const feedPath = path.resolve(process.argv[2] || path.join(root, "data", "feed.json"));

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function watchId(href) {
  const m = String(href || "").match(/[?&]v=([A-Za-z0-9_-]{11})/);
  return m ? m[1] : "";
}

function ucFrom(row) {
  if (row?.id && /^UC[\w-]{20,}$/i.test(row.id)) return row.id;
  const m = String(row?.channel || row?.href || "").match(/\/channel\/(UC[\w-]{20,})/i);
  return m ? m[1] : "";
}

function twitchLogin(row) {
  if (row?.login) return String(row.login).toLowerCase();
  const m = String(row?.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  return m ? m[1].toLowerCase() : "";
}

async function playerMeta(videoId) {
  const clients = [
    { clientName: "WEB", clientVersion: "2.20251130.01.00", ua: "Mozilla/5.0" },
    {
      clientName: "ANDROID",
      clientVersion: "20.10.38",
      ua: "com.google.android.youtube/20.10.38",
      key: "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w",
    },
    { clientName: "TVHTML5_SIMPLY", clientVersion: "1.0", ua: "Mozilla/5.0" },
  ];
  for (const client of clients) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const url =
        "https://www.youtube.com/youtubei/v1/player?prettyPrint=false" +
        (client.key ? "&key=" + client.key : "");
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": client.ua },
        body: JSON.stringify({
          context: {
            client: {
              clientName: client.clientName,
              clientVersion: client.clientVersion,
              hl: "en",
              gl: "US",
            },
          },
          videoId,
        }),
      });
      if (!res.ok) {
        await sleep(300);
        continue;
      }
      const json = await res.json();
      const status = String(json.playabilityStatus?.status || "");
      const reason = String(json.playabilityStatus?.reason || "");
      const botWall =
        status === "LOGIN_REQUIRED" || /sign in to confirm you.?re not a bot/i.test(reason);
      const v = json.videoDetails || {};
      const d = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
      const liveSignal = d?.isLiveNow === true || v.isLive === true;
      const hasDetails = Boolean(v.videoId || v.title || d);
      if (!hasDetails) {
        await sleep(200);
        continue;
      }
      // Bot wall with title only — inconclusive; do not scrub as offline.
      if (botWall && !liveSignal) {
        await sleep(200);
        continue;
      }
      return {
        channelId: v.channelId || json.microformat?.playerMicroformatRenderer?.externalChannelId || null,
        isLiveNow: liveSignal,
      };
    }
  }
  return null;
}

async function twitchStreams(logins) {
  if (!logins.length) return new Map();
  const res = await fetch("https://gql.twitch.tv/gql", {
    method: "POST",
    headers: {
      "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(
      logins.map((login) => ({
        query: "query($login:String!){ user(login:$login){ stream { title viewersCount } } }",
        variables: { login },
      })),
    ),
  });
  if (!res.ok) throw new Error("twitch " + res.status);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : [body];
  const map = new Map();
  logins.forEach((login, i) => {
    map.set(login, rows[i]?.data?.user?.stream || null);
  });
  return map;
}

function toOffline(row, at) {
  const login = twitchLogin(row);
  const href =
    row.href ||
    (row.platform === "twitch" && login ? "https://twitch.tv/" + login : "") ||
    "";
  return {
    name: row.name,
    href,
    thumb: row.thumb || "",
    title: row.title || "",
    latest: at,
    platform: row.platform === "twitch" ? "twitch" : "youtube",
    ...(row.id ? { id: row.id } : {}),
    ...(row.channel ? { channel: row.channel } : {}),
  };
}

const feed = JSON.parse(fs.readFileSync(feedPath, "utf8"));
const live = Array.isArray(feed.live) ? feed.live : [];
if (!live.length) {
  console.log(JSON.stringify({ changed: false, live: [] }));
  process.exit(0);
}

const twLive = live.filter((r) => r && r.platform === "twitch");
const ytLive = live.filter((r) => r && r.platform !== "twitch");
const streamMap = await twitchStreams(twLive.map(twitchLogin).filter(Boolean));

const kept = [];
const dropped = [];

for (const row of twLive) {
  const login = twitchLogin(row);
  if (login && streamMap.get(login)) kept.push(row);
  else dropped.push({ row, reason: "twitch_gql_null" });
}

for (const row of ytLive) {
  const vid = watchId(row.href);
  if (!vid) {
    dropped.push({ row, reason: "no_video_id" });
    continue;
  }
  const meta = await playerMeta(vid);
  await sleep(250);
  if (!meta) {
    kept.push(row); // inconclusive — leave for refresh
    continue;
  }
  if (!meta.isLiveNow) {
    dropped.push({ row, reason: "player_not_live", videoId: vid });
    continue;
  }
  const uc = ucFrom(row);
  if (uc && meta.channelId && meta.channelId !== uc) {
    dropped.push({ row, reason: "wrong_owner", videoId: vid });
    continue;
  }
  kept.push(row);
}

if (!dropped.length) {
  console.log(JSON.stringify({ changed: false, live: live.map((r) => r.name) }));
  process.exit(0);
}

const at = new Date().toISOString();
feed.live = kept;
const offline = Array.isArray(feed.offline) ? feed.offline.slice() : [];
for (const { row } of dropped) {
  const card = toOffline(row, at);
  if (!card.href) continue;
  const exists = offline.some(
    (o) => o && String(o.href || "").toLowerCase() === card.href.toLowerCase(),
  );
  if (!exists) offline.unshift(card);
}
feed.offline = offline;
feed.updated = at;

const jsPath = feedPath.replace(/\.json$/, ".js");
fs.writeFileSync(feedPath, JSON.stringify(feed, null, 2) + "\n");
fs.writeFileSync(jsPath, "window.HEX_TV = " + JSON.stringify(feed) + ";\n");
console.log(
  JSON.stringify({
    changed: true,
    updated: feed.updated,
    dropped: dropped.map((d) => ({ name: d.row.name, reason: d.reason, videoId: d.videoId || "" })),
    live: feed.live.map((r) => r.name),
  }),
);
