// Rebuild data/feed.js from data/channels.json.
// youtube: [{ "id": "UC...", "name": "Name" }]
// twitch: [{ "login": "name" }]
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(root, "data");
const VIDEO_DAYS = 14;
const VIDEO_CAP = 24;
const LIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const UPCOMING_MS = 36 * 60 * 60 * 1000;
const POOL = 6;

function loadChannels() {
  const data = JSON.parse(fs.readFileSync(path.join(outDir, "channels.json"), "utf8"));
  const youtube = [];
  const seenY = new Set();
  for (const c of data.youtube || []) {
    const id = String(c.id || c.channelId || "").trim();
    if (!id.startsWith("UC") || seenY.has(id)) continue;
    seenY.add(id);
    youtube.push({
      id,
      name: fixText(c.name || id),
      limit: Number(c.limit) > 0 ? Number(c.limit) : 1,
    });
  }
  const twitch = [];
  const seenT = new Set();
  for (const t of data.twitch || []) {
    const login = String(t.login || "").trim().toLowerCase();
    if (!login || seenT.has(login)) continue;
    seenT.add(login);
    twitch.push({ login, name: fixText(t.name || login) });
  }
  return { youtube, twitch };
}

function fixText(s) {
  return String(s || "").replace(/\\u([0-9a-fA-F]{4})/g, (_, h) =>
    String.fromCharCode(parseInt(h, 16))
  );
}

function decode(s) {
  return String(s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

function channelTitle(xml) {
  const head = xml.split("<entry>")[0];
  const m = head.match(/<title>([^<]+)<\/title>/);
  return m ? decode(m[1].trim()) : "";
}

function entries(xml) {
  const out = [];
  const re = /<entry>([\s\S]*?)<\/entry>/g;
  let m;
  while ((m = re.exec(xml))) {
    const b = m[1];
    const grab = (tag) => {
      const mm = b.match(new RegExp(`<${tag}[^>]*>([^<]*)`));
      return mm ? decode(mm[1].trim()) : "";
    };
    const thumb = b.match(/<media:thumbnail url="([^"]+)"/);
    const videoId = grab("yt:videoId");
    if (!videoId) continue;
    out.push({
      videoId,
      title: grab("title") || grab("media:title"),
      published: grab("published"),
      thumb: thumb ? thumb[1] : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      href: `https://www.youtube.com/watch?v=${videoId}`,
    });
  }
  return out;
}

async function mapPool(items, n, fn) {
  const ret = new Array(items.length);
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i++;
      try {
        ret[idx] = await fn(items[idx]);
      } catch (err) {
        const base = items[idx] && typeof items[idx] === "object" ? items[idx] : {};
        ret[idx] = {
          ...base,
          videos: null,
          error: String(err && err.message ? err.message : err),
        };
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return ret;
}

async function youtubeRss(channelId) {
  const url = `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`rss ${res.status}`);
  const xml = await res.text();
  return { title: channelTitle(xml), videos: entries(xml) };
}

async function youtubePlayer(videoId) {
  const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: "2.20241120.01.00", hl: "en" } },
      videoId,
    }),
  });
  if (!res.ok) return null;
  const json = await res.json();
  const micro = json?.microformat?.playerMicroformatRenderer;
  const details = micro?.liveBroadcastDetails || null;
  return {
    isLiveNow: details?.isLiveNow === true,
    start: details?.startTimestamp || null,
    end: details?.endTimestamp || null,
    views: json?.videoDetails?.viewCount || "",
    isLiveContent: json?.videoDetails?.isLiveContent === true,
  };
}

async function pullYoutube(ch) {
  const feed = await youtubeRss(ch.id);
  const videos = feed.videos;
  const name = /^UC[\w-]{10,}$/.test(ch.name) && feed.title ? feed.title : ch.name;
  const newest = videos[0] || null;
  let live = null;
  let upcoming = null;
  if (newest) {
    const age = Date.now() - new Date(newest.published).getTime();
    if (Number.isFinite(age) && age >= 0 && age < LIVE_WINDOW_MS) {
      const state = await youtubePlayer(newest.videoId);
      if (state?.isLiveNow) {
        live = {
          name,
          title: newest.title,
          href: newest.href,
          thumb: newest.thumb,
          viewers: state.views,
          platform: "youtube",
        };
      } else if (state?.start && !state.end && !state.isLiveNow) {
        const startMs = new Date(state.start).getTime();
        if (startMs > Date.now() && startMs - Date.now() < UPCOMING_MS) {
          upcoming = {
            name,
            title: newest.title,
            href: newest.href,
            thumb: newest.thumb,
            start: state.start,
            platform: "youtube",
          };
        }
      }
    }
  }
  return { ...ch, name, videos, live, upcoming, error: null };
}

async function pullTwitch(list) {
  if (!list.length) return [];
  const res = await fetch("https://gql.twitch.tv/gql", {
    method: "POST",
    headers: {
      "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(
      list.map((t) => ({
        query:
          "query($login:String!){ user(login:$login){ displayName profileImageURL(width:150) stream { viewersCount title } videos(first:1) { edges { node { title publishedAt } } } } }",
        variables: { login: t.login },
      }))
    ),
  });
  if (!res.ok) throw new Error(`twitch ${res.status}`);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : [body];
  return list.map((t, i) => {
    const user = rows[i]?.data?.user || null;
    const vod = user?.videos?.edges?.[0]?.node || null;
    const stream = user?.stream || null;
    return {
      ...t,
      name: user?.displayName || t.name,
      thumb: user?.profileImageURL || "",
      gone: !user,
      live: stream
        ? {
            name: user.displayName || t.name,
            title: stream.title || "",
            href: `https://twitch.tv/${t.login}`,
            thumb: user.profileImageURL || "",
            viewers: stream.viewersCount,
            platform: "twitch",
          }
        : null,
      latest: vod?.publishedAt || null,
      latestTitle: vod?.title || "",
    };
  });
}

function byTimeDesc(a, b) {
  return new Date(b || 0).getTime() - new Date(a || 0).getTime();
}

async function main() {
  const { youtube, twitch } = loadChannels();
  console.log(`channels youtube=${youtube.length} twitch=${twitch.length}`);

  const [ytRows, twRows] = await Promise.all([
    mapPool(youtube, POOL, pullYoutube),
    pullTwitch(twitch).catch((err) => {
      console.error("twitch batch failed", err.message);
      return twitch.map((t) => ({ ...t, live: null, latest: null, thumb: "", error: err.message }));
    }),
  ]);

  const live = [];
  const upcoming = [];
  const videos = [];
  const offline = [];
  const reasons = {};
  for (const row of ytRows) {
    if (row?.error) reasons[row.error] = (reasons[row.error] || 0) + 1;
  }
  if (Object.keys(reasons).length) console.log("youtube errors", reasons);

  let missed = 0;
  const cutoff = Date.now() - VIDEO_DAYS * 24 * 60 * 60 * 1000;

  for (const row of ytRows) {
    if (!row || row.error || !row.videos) {
      missed += 1;
      if (row?.error === "rss 404") continue;
      offline.push({
        name: row?.name || "YouTube",
        href: row?.id ? `https://www.youtube.com/channel/${row.id}` : "https://www.youtube.com",
        thumb: "",
        ago: "",
        latest: null,
        platform: "youtube",
      });
      continue;
    }
    if (row.live) live.push(row.live);
    if (row.upcoming) upcoming.push(row.upcoming);
    const newest = row.videos[0];
    if (!row.live) {
      offline.push({
        name: row.name,
        href: newest?.href || `https://www.youtube.com/channel/${row.id}`,
        thumb: newest?.thumb || "",
        latest: newest?.published || null,
        platform: "youtube",
      });
    }
    const take = row.videos.slice(0, row.limit);
    for (const v of take) {
      const t = new Date(v.published).getTime();
      if (!Number.isFinite(t) || t < cutoff) continue;
      if (row.live && row.live.href === v.href) continue;
      videos.push({
        name: row.name,
        title: v.title,
        href: v.href,
        thumb: v.thumb,
        published: v.published,
        platform: "youtube",
      });
    }
  }

  for (const row of twRows) {
    if (row.error) missed += 1;
    if (row.live) live.push(row.live);
    else {
      offline.push({
        name: row.name,
        href: `https://twitch.tv/${row.login}`,
        thumb: row.thumb || "",
        latest: row.latest || null,
        platform: "twitch",
      });
    }
  }

  live.sort((a, b) => Number(b.viewers || 0) - Number(a.viewers || 0));
  upcoming.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  videos.sort((a, b) => byTimeDesc(a.published, b.published));
  offline.sort((a, b) => byTimeDesc(a.latest, b.latest));

  const feed = {
    updated: new Date().toISOString(),
    videoDays: VIDEO_DAYS,
    missed,
    youtube: youtube.length,
    twitch: twitch.length,
    live,
    upcoming,
    videos: videos.slice(0, VIDEO_CAP),
    offline,
  };

  fs.mkdirSync(outDir, { recursive: true });
  const json = JSON.stringify(feed).replace(/</g, "\\u003c");
  fs.writeFileSync(path.join(outDir, "feed.json"), JSON.stringify(feed, null, 2));
  fs.writeFileSync(path.join(outDir, "feed.js"), `window.HEX_TV = ${json};\n`);
  console.log(
    `live=${feed.live.length} upcoming=${feed.upcoming.length} videos=${feed.videos.length} offline=${feed.offline.length} missed=${missed}`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
