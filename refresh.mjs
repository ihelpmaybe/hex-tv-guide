// Rebuild data/feed.js from the public Google Sheet.
// YouTube tab: YouTube links, plus a Twitch link if that column is filled in.
// Twitch, Telegram, TikTok, and Featured tabs only count their own links.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";

const require = createRequire(import.meta.url);
const { feedFromTabs } = require("./js/sheet.js");
const SHEET_ID = "1cye_PUjUmvki5-V7wlj7Z66XpYA6RaBdFjyHIxZlrhY";

const root = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(root, "data");
const VIDEO_DAYS = 14;
const VIDEO_CAP = 24;
const LIVE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
const UPCOMING_MS = 14 * 24 * 60 * 60 * 1000;
const ON_AIR_MS = 12 * 60 * 60 * 1000;
const RECALL_MS = 30 * 60 * 1000;
/** Keep a prior LIVE card across silent scrape misses (no error). Longer than a typical host gap. */
const STICKY_LIVE_MS = 90 * 60 * 1000;
const POOL = 3;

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

async function loadSheetChannels() {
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
  const twitch = [];
  const telegram = [];
  const tiktok = [];
  const featured = [];
  const seen = new Set();
  for (const item of [...(feed.featured || []), ...(feed.telegram || []), ...(feed.tiktok || []), ...feed.offline, ...feed.live, ...feed.upcoming]) {
    const key = item.platform + ":" + item.href;
    if (seen.has(key)) continue;
    seen.add(key);
    if (item.platform === "youtube") {
      youtube.push({
        id: youtubeIdFromHref(item.href),
        name: item.name,
        href: item.href,
        limit: 1,
      });
    } else if (item.platform === "twitch") {
      const match = String(item.href).match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
      if (!match) continue;
      twitch.push({ login: match[1].toLowerCase(), name: item.name, href: item.href });
    } else if (item.platform === "telegram") {
      telegram.push({ name: item.name, href: item.href });
    } else if (item.platform === "tiktok") {
      tiktok.push({ name: item.name, href: item.href });
    } else if (item.platform === "featured") {
      featured.push({ name: item.name, href: item.href });
    }
  }
  return { youtube, twitch, telegram, tiktok, featured };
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

async function youtubeRss(url) {
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (res.status === 404) return { title: "", videos: [] };
  if (!res.ok) throw new Error(`rss ${res.status}`);
  const xml = await res.text();
  return { title: channelTitle(xml), videos: entries(xml) };
}

function videoPicks(videos, streamIds, live, upcoming, cutoff, limit, now = Date.now()) {
  const blocked = streamIds instanceof Set ? streamIds : new Set(streamIds || []);
  const out = [];
  for (const video of videos || []) {
    if (blocked.has(video.videoId)) continue;
    if (live && live.href === video.href) continue;
    if (upcoming && upcoming.href === video.href) continue;
    const t = new Date(video.published).getTime();
    if (!Number.isFinite(t) || t < cutoff || t > now) continue;
    out.push(video);
    if (out.length >= limit) break;
  }
  return out;
}

function broadcastState(state, now) {
  if (!state) return "offline";
  const startMs = state.start ? new Date(state.start).getTime() : NaN;
  const endMs = state.end ? new Date(state.end).getTime() : NaN;
  // Trust isLiveNow over a past end (premature/scheduled end stamps on co-streams).
  if (state.isLiveNow) return "live";
  if (Number.isFinite(endMs) && endMs <= now) return "offline";
  // Do NOT treat "started within 12h" as live without isLiveNow — that promoted
  // waiting rooms and ended VODs. Live without the flag comes from channelLivePage.
  const endOk = !Number.isFinite(endMs) || endMs > startMs;
  if (state.isLiveContent && Number.isFinite(startMs) && startMs > now && startMs - now < UPCOMING_MS && endOk) {
    return "upcoming";
  }
  return "offline";
}

function stillLive(state, now) {
  return broadcastState(state, now) === "live";
}

function sameBoard(a, b) {
  const body = (feed) => {
    if (!feed) return "";
    const copy = { ...feed };
    delete copy.updated;
    return JSON.stringify(copy);
  };
  return body(a) === body(b);
}

function watchList(videos, streams, now) {
  const recent = (videos || []).filter((video) => {
    const age = now - new Date(video.published).getTime();
    return Number.isFinite(age) && age >= 0 && age < LIVE_WINDOW_MS;
  }).slice(0, 4);
  const seen = new Set(recent.map((video) => video.videoId));
  for (const stream of streams || []) {
    if (!stream || seen.has(stream.videoId)) continue;
    const age = now - new Date(stream.published).getTime();
    if (Number.isFinite(age) && age < UPCOMING_MS && age > -UPCOMING_MS) {
      recent.push(stream);
      seen.add(stream.videoId);
    }
  }
  return recent;
}

function chooseBroadcasts(name, items, now, channel) {
  let live = null;
  let liveRank = -1;
  let liveOrder = -Infinity;
  let upcoming = null;
  let upcomingStart = Infinity;
  const caught = [];
  for (const item of items || []) {
    const state = item?.state;
    const video = item?.video;
    if (!state || !video) continue;
    if (state.isLiveContent) caught.push(video);
    const kind = broadcastState(state, now);
    if (kind === "live") {
      const startMs = new Date(state.start).getTime();
      const startedAlready = Number.isFinite(startMs) && startMs <= now;
      const rank = (startedAlready ? 2 : 0) + (state.isLiveNow ? 1 : 0);
      const order = startedAlready ? (Number.isFinite(startMs) ? startMs : 0) : (Number.isFinite(startMs) ? -startMs : 0);
      if (rank > liveRank || (rank === liveRank && order >= liveOrder)) {
        live = {
          name,
          title: video.title || state.title || "",
          href: video.href,
          thumb: video.thumb,
          viewers: state.views,
          platform: "youtube",
        };
        if (channel) live.channel = channel;
        liveRank = rank;
        liveOrder = order;
      }
    } else if (kind === "upcoming") {
      const startMs = new Date(state.start).getTime();
      if (Number.isFinite(startMs) && startMs < upcomingStart) {
        upcoming = {
          name,
          title: video.title,
          href: video.href,
          thumb: video.thumb,
          start: state.start,
          platform: "youtube",
        };
        if (channel) upcoming.channel = channel;
        upcomingStart = startMs;
      }
    }
  }
  return { live, upcoming, caught };
}

function channelHref(row) {
  return row?.href || (row?.id ? `https://www.youtube.com/channel/${row.id}/live` : "https://www.youtube.com");
}

function offlineCard(row, now) {
  if (!row || row.error || !row.videos) {
    return {
      missed: true,
      card: {
        name: row?.name || "YouTube",
        href: channelHref(row),
        thumb: "",
        latest: null,
        platform: "youtube",
      },
    };
  }
  if (row.live) return { missed: false, card: null };
  const newest = row.videos[0];
  const ended = pastStream(row.streams, row.live, row.upcoming, now);
  if (!row.upcoming) {
    const source = ended || newest;
    return {
      missed: false,
      card: {
        name: row.name,
        href: channelHref(row),
        thumb: ended?.thumb || newest?.thumb || "",
        latest: shownTime(source),
        latestKind: shownKind(source),
        title: ended?.title || "",
        platform: "youtube",
      },
    };
  }
  if (ended) {
    return {
      missed: false,
      card: {
        name: row.name,
        href: channelHref(row),
        thumb: ended.thumb || "",
        latest: shownTime(ended),
        latestKind: shownKind(ended),
        title: ended.title || "",
        platform: "youtube",
      },
    };
  }
  return { missed: false, card: null };
}

function watchVideoId(href) {
  if (!href || typeof href !== "string") return "";
  try {
    const url = new URL(href.trim());
    if (url.hostname === "youtu.be") return url.pathname.replace(/^\//, "").slice(0, 11);
    return url.searchParams.get("v") || "";
  } catch {
    return "";
  }
}

function sameLiveChannel(row, item) {
  if (!row || !item) return false;
  const platform = row.platform || (row.login ? "twitch" : "youtube");
  if (item.platform && item.platform !== platform) return false;
  if (platform === "twitch") {
    if (row.login && item.href === "https://twitch.tv/" + row.login) return true;
    return item.name === row.name;
  }
  if (item.channel && row.href) return item.channel === row.href;
  if (row.href && item.href && item.channel === row.href) return true;
  return item.name === row.name;
}

function recall(row, previous, now) {
  if (!row?.error || !previous) return row;
  const mem = liveMemory(previous);
  const ageAt = mem.at || previous.updated;
  const age = now - new Date(ageAt).getTime();
  if (!Number.isFinite(age) || age < 0 || age > RECALL_MS) return row;
  const platform = row.platform || (row.login ? "twitch" : "youtube");
  const live = mem.items.find((item) => sameLiveChannel(row, item)) || null;
  const upcoming = platform === "youtube" ? (previous.upcoming || []).find((item) => sameLiveChannel(row, item)) || null : null;
  const offline = (previous.offline || []).find((item) => {
    if (!item || item.platform !== platform) return false;
    if (row.login && item.href === "https://twitch.tv/" + row.login) return true;
    if (row.href && item.href) return item.href === row.href;
    return !row.href && item.name === row.name;
  }) || null;
  if (!live && !upcoming && !offline) return row;
  if (platform === "twitch") {
    return {
      ...row,
      error: null,
      live,
      latest: offline?.latest || null,
      latestTitle: offline?.title || "",
      thumb: offline?.thumb || live?.thumb || row.thumb || "",
    };
  }
  const title = offline?.title || live?.title || upcoming?.title || "";
  const thumb = offline?.thumb || live?.thumb || upcoming?.thumb || "";
  const published = offline?.latest || null;
  return {
    ...row,
    error: null,
    videos: [{
      videoId: "",
      title,
      thumb,
      href: live?.href || upcoming?.href || row.href,
      published: published || new Date(now).toISOString(),
    }],
    streams: published ? [{ videoId: "kept", title, thumb, href: row.href, published }] : [],
    live,
    upcoming,
  };
}

/**
 * Prefer the last published live[] when present; otherwise fall back to
 * lastLive memory so one empty publish does not kill sticky/prior-live forever.
 */
function liveMemory(previous) {
  if (!previous) return { items: [], at: "" };
  const live = previous.live || [];
  if (live.length) return { items: live, at: previous.updated || "" };
  const last = previous.lastLive || [];
  if (last.length) return { items: last, at: previous.lastLiveAt || previous.updated || "" };
  return { items: [], at: "" };
}

/**
 * Hold a prior LIVE card across a failed probe (row.error), not a clean offline.
 * Successful live=null must not sticky — that republished false LIVE forever
 * (Twitch CryptoCoffee; same trap on YouTube silent "success").
 */
function stickLive(row, previous, now) {
  if (!row || row.live || row.clearLive || !previous) return row;
  if (!row.error) return row;
  const mem = liveMemory(previous);
  if (!mem.items.length) return row;
  const age = now - new Date(mem.at).getTime();
  if (!Number.isFinite(age) || age < 0 || age > STICKY_LIVE_MS) return row;
  const prev = mem.items.find((item) => sameLiveChannel(row, item));
  if (!prev) return row;
  return { ...row, live: { ...prev }, error: null };
}

/** Extract UC… from a channel URL, or "" when the sheet used @handle /c/user. */
function youtubeIdFromHref(href) {
  const match = String(href || "").match(/\/channel\/(UC[\w-]{20,})/);
  return match ? match[1] : "";
}

/**
 * Resolve @handle /c/user URLs to a UC channel id via redirect + page HTML.
 * Sheet paste often uses handles; pullYoutube needs the id.
 */
async function resolveYoutubeChannelId(href) {
  const known = youtubeIdFromHref(href);
  if (known) return known;
  if (!href) return "";
  try {
    const res = await fetch(href, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
      redirect: "follow",
    });
    if (!res.ok) return "";
    const fromUrl = youtubeIdFromHref(res.url || "");
    if (fromUrl) return fromUrl;
    const html = await res.text();
    const browse = html.match(/"browseId"\s*:\s*"(UC[\w-]{20,})"/);
    if (browse) return browse[1];
    const channelId = html.match(/"channelId"\s*:\s*"(UC[\w-]{20,})"/);
    if (channelId) return channelId[1];
    const path = html.match(/\/channel\/(UC[\w-]{20,})/);
    if (path) return path[1];
  } catch {
    /* leave blank — channel stays unprobed */
  }
  return "";
}

function shownTime(video) {
  if (!video) return null;
  const aired = video.aired ? new Date(video.aired).getTime() : NaN;
  const published = video.published ? new Date(video.published).getTime() : NaN;
  // Real air/end always beats RSS announce time (often days early for scheduled lives).
  if (Number.isFinite(aired)) {
    if (video.airedKind === "end") return video.aired;
    if (!Number.isFinite(published) || aired >= published) return video.aired;
    // Start stamp older than a later RSS publish — still prefer air start over announce.
    if (video.airedKind === "start") return video.aired;
  }
  return video.published || null;
}

function shownKind(video) {
  if (!video) return "published";
  if (video.aired && shownTime(video) === video.aired) {
    return video.airedKind === "end" ? "end" : "start";
  }
  return "published";
}

/** Prefer actual air/end over RSS announce time when picking the last show. */
function pastStream(streams, live, upcoming, now) {
  let best = null;
  let bestT = -Infinity;
  for (const stream of streams || []) {
    if (!stream) continue;
    if (live && live.href === stream.href) continue;
    if (upcoming && upcoming.href === stream.href) continue;
    const t = new Date(shownTime(stream) || 0).getTime();
    if (Number.isFinite(t) && t <= now && t >= bestT) {
      best = stream;
      bestT = t;
    }
  }
  return best;
}

/** Start/end (or live-now) means we can date or place the show. Empty Data API shells are not enough. */
function playerUseful(state) {
  if (!state) return false;
  if (state.isLiveNow) return true;
  return !!(state.start || state.end);
}

/** ISO-8601 duration (PT#H#M#S) → seconds. */
function parseDurationSec(iso) {
  if (!iso || typeof iso !== "string") return 0;
  const m = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!m) return 0;
  return Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0);
}

/**
 * Best clock for offline "ago". Prefer actual end (when the stream stopped).
 * When YouTube withholds actualEndTime, derive end from start + duration.
 * Start-only is a weaker fallback — callers should keep probing for end.
 * Returns { when, kind: "end"|"start" } or null.
 */
function airStampMeta(state, now) {
  if (!state || state.isLiveNow) return null;
  const endMs = state.end ? new Date(state.end).getTime() : NaN;
  const startMs = state.start ? new Date(state.start).getTime() : NaN;
  if (Number.isFinite(endMs) && endMs <= now) return { when: state.end, kind: "end" };
  const dur = Number(state.durationSec) || 0;
  if (Number.isFinite(startMs) && dur > 0) {
    const derived = startMs + dur * 1000;
    if (derived <= now) return { when: new Date(derived).toISOString(), kind: "end" };
  }
  if (state.isLiveContent && Number.isFinite(startMs) && startMs <= now) {
    return { when: state.start, kind: "start" };
  }
  return null;
}

function airStamp(state, now) {
  const meta = airStampMeta(state, now);
  return meta ? meta.when : null;
}

const YOUTUBE_API_KEY = String(process.env.YOUTUBE_API_KEY || "").trim();
/** Once Data API returns quota/forbidden, skip further calls this process (avoid burning the day). */
let dataApiBlocked = false;

function readPlayer(json) {
  if (!json || typeof json !== "object") return null;
  const details = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails || null;
  const micro = json.microformat?.playerMicroformatRenderer || {};
  const video = json.videoDetails || {};
  if (!video.videoId && !details) return null;
  return {
    isLiveNow: details?.isLiveNow === true || video.isLive === true,
    start: details?.startTimestamp || null,
    end: details?.endTimestamp || null,
    durationSec: Number(video.lengthSeconds) || 0,
    views: video.viewCount || "",
    isLiveContent: video.isLiveContent === true || video.isLive === true,
    channelId: video.channelId || micro.externalChannelId || null,
    title: video.title || "",
    source: "innertube",
  };
}

/** Official Data API videos.list item → same shape as readPlayer. */
function readDataApiItem(item) {
  if (!item || typeof item !== "object") return null;
  const live = item.liveStreamingDetails || {};
  const sn = item.snippet || {};
  const broadcast = String(sn.liveBroadcastContent || "none");
  const start = live.actualStartTime || live.scheduledStartTime || null;
  const end = live.actualEndTime || null;
  const isLiveNow = broadcast === "live" || (!!live.actualStartTime && !live.actualEndTime);
  const isLiveContent = isLiveNow || broadcast === "upcoming" || !!live.scheduledStartTime || !!live.actualStartTime;
  return {
    isLiveNow,
    start,
    end,
    durationSec: parseDurationSec(item.contentDetails?.duration),
    views: live.concurrentViewers ? String(live.concurrentViewers) : "",
    isLiveContent,
    channelId: sn.channelId || null,
    title: sn.title || "",
    source: "dataApi",
  };
}

/**
 * Batch-confirm videoIds via YouTube Data API (1 quota unit / call, up to 50 ids).
 * Returns Map<videoId, state>. Empty map if no key or request fails — callers fall back.
 */
async function dataApiVideos(videoIds) {
  const out = new Map();
  if (!YOUTUBE_API_KEY || dataApiBlocked) return out;
  const ids = [...new Set((videoIds || []).filter(Boolean))].slice(0, 50);
  if (!ids.length) return out;
  // YouTube Data API expects the key as a query param (header-only → 403).
  const url =
    "https://www.googleapis.com/youtube/v3/videos?part=snippet,liveStreamingDetails,contentDetails&id=" +
    encodeURIComponent(ids.join(",")) +
    "&key=" +
    encodeURIComponent(YOUTUBE_API_KEY);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": "hex-tv-guide-refresh",
      },
    });
    if (!res.ok) {
      let detail = "";
      try {
        const errBody = await res.json();
        detail = errBody?.error?.message ? " " + errBody.error.message : "";
      } catch {
        /* ignore */
      }
      console.error("dataApi videos.list HTTP " + res.status + detail);
      if (res.status === 403 || /quota/i.test(detail)) {
        dataApiBlocked = true;
        console.error("dataApi blocked for this run — falling back to innertube/watch page");
      }
      return out;
    }
    const json = await res.json();
    for (const item of json.items || []) {
      const state = readDataApiItem(item);
      if (item.id && state) out.set(item.id, state);
    }
  } catch (err) {
    console.error("dataApi videos.list failed", err && err.message ? err.message : err);
  }
  return out;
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

async function innertubePlayer(videoId) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const web = readPlayer(await postPlayer(videoId, "WEB", "2.20251130.01.00", ""));
    if (web && (web.isLiveNow || web.start || web.end)) return web;
    const android = readPlayer(await postPlayer(
      videoId,
      "ANDROID",
      "20.10.38",
      "AIzaSyA8eiZmM1FaDVjRy-df2KTyQ_vz_yYM39w"
    ));
    // Do not let ANDROID isLiveNow override a WEB past end (false LIVE after streams end).
    if (android?.isLiveNow) {
      const webEnd = Date.parse(web?.end || "");
      if (web && web.isLiveNow === false && Number.isFinite(webEnd) && webEnd <= Date.now()) {
        return web;
      }
      return { ...web, ...android, isLiveNow: true, isLiveContent: true };
    }
    if (web || android) return web || android;
    if (attempt === 0) await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

/** Watch HTML often still carries start/end when player endpoints are blocked (GitHub runners). */
async function watchPageTimes(videoId) {
  if (!videoId) return null;
  try {
    const res = await fetch("https://www.youtube.com/watch?v=" + videoId, {
      headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
    });
    if (!res.ok) return null;
    const html = await res.text();
    const start = html.match(/"startTimestamp"\s*:\s*"([^"]+)"/);
    const end = html.match(/"endTimestamp"\s*:\s*"([^"]+)"/);
    if (!start && !end) return null;
    return {
      isLiveNow: false,
      start: start ? start[1] : null,
      end: end ? end[1] : null,
      views: "",
      isLiveContent: true,
      channelId: null,
      title: "",
      source: "watchPage",
    };
  } catch {
    return null;
  }
}

/** Prefer Data API; fall back to Innertube, then watch-page timestamps. */
async function youtubePlayer(videoId) {
  if (!videoId) return null;
  if (YOUTUBE_API_KEY) {
    const map = await dataApiVideos([videoId]);
    const hit = map.get(videoId);
    if (playerUseful(hit)) return hit;
  }
  const tube = await innertubePlayer(videoId);
  if (playerUseful(tube)) return tube;
  return watchPageTimes(videoId);
}

/**
 * Channel /live HTML — finds the current broadcast id when RSS lags.
 * Waiting rooms dump LIVE_STREAM_OFFLINE. Real on-air pages often carry
 * "style":"LIVE". Player isLiveNow is the strongest confirm; style+LIVE
 * without OFFLINE covers premature end stamps mid-stream.
 * First videoId in the HTML can be a recommended OTHER channel's live —
 * only accept a player whose channelId matches this channel.
 */
async function channelLivePage(channelId) {
  if (!channelId) return null;
  const url = "https://www.youtube.com/channel/" + channelId + "/live";
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
    redirect: "follow",
  });
  if (!res.ok) return null;
  const html = await res.text();
  const finalUrl = res.url || "";
  const ids = [];
  const fromWatch = finalUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  const fromLivePath = finalUrl.match(/\/live\/([A-Za-z0-9_-]{11})/);
  if (fromWatch) ids.push(fromWatch[1]);
  if (fromLivePath) ids.push(fromLivePath[1]);
  for (const match of html.matchAll(/"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/g)) {
    if (!ids.includes(match[1])) ids.push(match[1]);
  }
  if (!ids.length) return null;
  const htmlOffline = /LIVE_STREAM_OFFLINE/.test(html);
  const htmlStyleLive = /"style"\s*:\s*"LIVE"/.test(html);
  const htmlIsLive = /"isLive"\s*:\s*true/.test(html);
  const htmlLive = htmlStyleLive || (htmlIsLive && !htmlOffline);
  const titleTag = html.match(/<title>([^<]+)<\/title>/i);
  const pageTitle = titleTag
    ? decode(titleTag[1]).replace(/\s*-\s*YouTube\s*$/i, "").trim()
    : "";

  const trustedIds = new Set([fromWatch?.[1], fromLivePath?.[1]].filter(Boolean));
  const candidates = ids.slice(0, 16);
  const apiMap = await dataApiVideos(candidates);
  for (const videoId of candidates) {
    const state = apiMap.get(videoId) || (await innertubePlayer(videoId));
    if (!state) continue;
    // Hard ownership — never hang another channel's live on this card.
    if (state.channelId && state.channelId !== channelId) continue;
    if (!state.channelId && !trustedIds.has(videoId)) continue;
    const playerLive = state.isLiveNow === true;
    // Waiting rooms always carry LIVE_STREAM_OFFLINE — never promote those.
    if (htmlOffline && !playerLive) continue;
    // HTML LIVE hints alone are not enough — player (or Data API) must confirm on air.
    if (!playerLive) continue;
    const title = (state.title || pageTitle || "Live").trim();
    return {
      videoId,
      title,
      href: "https://www.youtube.com/watch?v=" + videoId,
      thumb: "https://i.ytimg.com/vi/" + videoId + "/hqdefault.jpg",
      state: {
        ...state,
        isLiveNow: true,
        isLiveContent: true,
        end: null,
        views: state.views || "",
      },
    };
  }
  return null;
}

async function pullYoutube(ch) {
  if (!ch.id) return { ...ch, videos: [], streams: [], live: null, upcoming: null, error: null };
  const [feed, liveFeed] = await Promise.all([
    youtubeRss(`https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ch.id)}`),
    youtubeRss(`https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent("UULV" + ch.id.slice(2))}`),
  ]);
  const videos = feed.videos;
  const streams = liveFeed.videos;
  const name = /^UC[\w-]{10,}$/.test(ch.name) && feed.title ? feed.title : ch.name;
  const now = Date.now();
  const items = [];
  const seenIds = new Set();
  const watched = watchList(videos, streams, now);
  const apiMap = await dataApiVideos(watched.map((video) => video.videoId));
  for (const video of watched) {
    seenIds.add(video.videoId);
    const apiState = apiMap.get(video.videoId);
    const state = playerUseful(apiState) ? apiState : await innertubePlayer(video.videoId);
    if (state) items.push({ video, state });
  }
  let chosen = chooseBroadcasts(name, items, now, ch.href || "");
  if (!chosen.live) {
    const page = await channelLivePage(ch.id);
    if (page?.state?.isLiveNow) {
      const state = {
        ...page.state,
        isLiveNow: true,
        isLiveContent: true,
        end: null,
      };
      if (!seenIds.has(page.videoId)) {
        seenIds.add(page.videoId);
        items.push({
          video: {
            videoId: page.videoId,
            title: page.title,
            href: page.href,
            thumb: page.thumb,
            published: new Date(now).toISOString(),
          },
          state,
        });
      } else {
        for (let i = 0; i < items.length; i++) {
          if (items[i].video.videoId === page.videoId) {
            items[i] = {
              video: {
                ...items[i].video,
                title: items[i].video.title || page.title,
                thumb: items[i].video.thumb || page.thumb,
              },
              state,
            };
          }
        }
      }
      chosen = chooseBroadcasts(name, items, now, ch.href || "");
      // Belt: page already proved on-air — never drop it if chooseBroadcasts hesitates.
      if (!chosen.live) {
        chosen = {
          ...chosen,
          live: {
            name,
            title: page.title,
            href: page.href,
            thumb: page.thumb,
            viewers: state.views || "",
            platform: "youtube",
            channel: ch.href || "",
          },
        };
      }
    }
  }
  // videoId → { when, kind }
  const aired = new Map();
  function rememberAir(videoId, meta) {
    if (!videoId || !meta?.when) return;
    const prev = aired.get(videoId);
    // Never downgrade an end stamp to start-only.
    if (prev?.kind === "end" && meta.kind !== "end") return;
    aired.set(videoId, meta);
  }
  for (const item of items) {
    rememberAir(item.video?.videoId, airStampMeta(item.state, now));
  }
  // Batch-stamp recent live uploads (UULV) so offline "ago" is not stuck on channel RSS announce.
  const streamProbe = (streams || []).slice(0, 12);
  const extraIds = streamProbe.map((v) => v.videoId).filter((id) => id && !aired.has(id));
  if (extraIds.length) {
    const extraMap = await dataApiVideos(extraIds);
    for (const id of extraIds) {
      const state = extraMap.get(id) || (await youtubePlayer(id));
      rememberAir(id, airStampMeta(state, now));
    }
  }
  // UULV publish time is near stream end when YouTube withholds liveStreamingDetails.
  // Prefer that over the channel RSS announce clock (often days early).
  for (const video of streamProbe) {
    if (!video?.videoId || aired.has(video.videoId) || !video.published) continue;
    rememberAir(video.videoId, { when: video.published, kind: "end" });
  }
  const stamp = (video) => {
    if (!video) return video;
    const meta = aired.get(video.videoId);
    if (!meta) return video;
    return { ...video, aired: meta.when, airedKind: meta.kind };
  };
  let merged = streams.map(stamp);
  for (const video of chosen.caught) {
    if (!merged.some((item) => item.videoId === video.videoId)) merged.push(stamp(video));
  }
  // Offline "ago" must prefer actual END. Re-probe the last show until we get end,
  // or exhaust player/watch-page (RSS announce alone is last resort).
  const past = pastStream(merged, chosen.live, chosen.upcoming, now);
  if (past?.videoId) {
    const have = aired.get(past.videoId);
    if (!have || have.kind !== "end") {
      const state = await youtubePlayer(past.videoId);
      rememberAir(past.videoId, airStampMeta(state, now));
      const after = aired.get(past.videoId);
      if (!after || after.kind !== "end") {
        const page = await watchPageTimes(past.videoId);
        rememberAir(past.videoId, airStampMeta(page, now));
      }
      merged = merged.map((video) => (video.videoId === past.videoId ? stamp(video) : video));
    }
  }
  return { ...ch, name, videos: videos.map(stamp), streams: merged, live: chosen.live, upcoming: chosen.upcoming, error: null };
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
          "query($login:String!){ user(login:$login){ displayName profileImageURL(width:150) stream { viewersCount title } lastBroadcast { startedAt title } videos(first:1) { edges { node { title publishedAt } } } } }",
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
    const last = user?.lastBroadcast || null;
    const stream = user?.stream || null;
    // Prefer the newer of VOD vs lastBroadcast (some channels keep ancient VODs public).
    const vodAt = vod?.publishedAt ? Date.parse(vod.publishedAt) : 0;
    const lastAt = last?.startedAt ? Date.parse(last.startedAt) : 0;
    const useLast = Number.isFinite(lastAt) && lastAt > (Number.isFinite(vodAt) ? vodAt : 0);
    const latest = useLast ? last.startedAt : vod?.publishedAt || last?.startedAt || null;
    const latestTitle = useLast ? last?.title || "" : vod?.title || last?.title || "";
    // stream:null from a successful GQL user lookup is confirmed offline.
    // Without clearLive, stickLive re-publishes the prior LIVE card and
    // refreshes updated — Twitch sticky never expires (Pages false-live).
    return {
      ...t,
      name: t.name || user?.displayName || t.login,
      thumb: user?.profileImageURL || "",
      gone: !user,
      clearLive: !stream,
      live: stream
        ? {
            name: t.name || user.displayName || t.login,
            title: stream.title || "",
            href: `https://twitch.tv/${t.login}`,
            thumb: user.profileImageURL || "",
            viewers: stream.viewersCount,
            platform: "twitch",
          }
        : null,
      latest,
      latestTitle,
    };
  });
}

function byTimeDesc(a, b) {
  return new Date(b || 0).getTime() - new Date(a || 0).getTime();
}

async function main() {
  console.log("youtube confirm=" + (YOUTUBE_API_KEY ? "dataApi+innertube" : "innertube-only (set YOUTUBE_API_KEY)"));
  const { youtube, twitch, telegram, tiktok, featured } = await loadSheetChannels();
  console.log(`channels youtube=${youtube.length} twitch=${twitch.length} featured=${featured.length}`);

  // Sheet often pastes @handle links — resolve to UC… before any probe.
  let resolvedHandles = 0;
  for (const ch of youtube) {
    if (ch.id) continue;
    const id = await resolveYoutubeChannelId(ch.href);
    if (id) {
      ch.id = id;
      resolvedHandles += 1;
    }
  }
  if (resolvedHandles) console.log("resolved youtube handles", resolvedHandles);
  const unresolved = youtube.filter((ch) => !ch.id).length;
  if (unresolved) console.log("youtube without channel id (skipped probes)", unresolved);

  const [ytRows, twRows] = await Promise.all([
    mapPool(youtube, POOL, pullYoutube),
    pullTwitch(twitch).catch((err) => {
      console.error("twitch batch failed", err.message);
      // clearLive: do not recall/sticky prior LIVE across a total GQL outage (false board).
      return twitch.map((t) => ({
        ...t,
        live: null,
        latest: null,
        thumb: "",
        error: err.message,
        clearLive: true,
      }));
    }),
  ]);

  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(path.join(outDir, "feed.json"), "utf8"));
  } catch {
    /* first build */
  }

  // Pool pressure can miss a real /live. After the batch cools, re-check blanks.
  const blank = ytRows.filter((row) => row && row.id && !row.live && !row.error);
  if (blank.length) {
    const rescued = await mapPool(blank, 2, async (ch) => {
      const page = await channelLivePage(ch.id);
      if (!page?.state?.isLiveNow) return null;
      return pullYoutube(ch);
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
    if (fixed) console.log("rescued live after pool", fixed);
  }

  // Channels that were LIVE last feed (or in lastLive memory) but came back blank — harder second look.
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
          ytRows[idx] = pulled;
          restored += 1;
          continue;
        }
      }
      const vid = watchVideoId(prev.href);
      const state = vid ? await youtubePlayer(vid) : null;
      if (state?.isLiveNow) {
        // Never graft another channel's broadcast onto this card.
        if (state.channelId && state.channelId !== ch.id) {
          ytRows[idx] = { ...ch, clearLive: true };
          cleared += 1;
          continue;
        }
        ytRows[idx] = {
          ...ch,
          live: {
            ...prev,
            title: state.title || prev.title,
            viewers: state.views || prev.viewers || "",
            thumb: prev.thumb || "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg",
          },
        };
        restored += 1;
        continue;
      }
      const endMs = Date.parse(state?.end || "");
      if (state && state.isLiveNow === false && Number.isFinite(endMs) && endMs <= Date.now()) {
        ytRows[idx] = { ...ch, clearLive: true };
        cleared += 1;
      } else if (!ch.live && !ch.error) {
        // Successful blank pull — drop from sticky memory even without an end stamp.
        ytRows[idx] = { ...ch, clearLive: true };
        cleared += 1;
      }
    }
    if (restored || cleared) console.log("prior-live recheck restored=" + restored + " cleared=" + cleared);
  }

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
  const now = Date.now();
  const cutoff = now - VIDEO_DAYS * 24 * 60 * 60 * 1000;

  for (const raw of ytRows) {
    const row = stickLive(recall(raw, previous, now), previous, now);
    const placed = offlineCard(row, now);
    if (placed.missed) missed += 1;
    if (row?.live) live.push(row.live);
    if (row?.upcoming) upcoming.push(row.upcoming);
    if (placed.card) offline.push(placed.card);
    if (placed.missed) continue;
    const streamIds = new Set((row.streams || []).map((stream) => stream.videoId));
    for (const v of videoPicks(row.videos, streamIds, row.live, row.upcoming, cutoff, row.limit || 1)) {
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

  for (const raw of twRows) {
    const row = stickLive(recall(raw, previous, now), previous, now);
    if (row.error) missed += 1;
    if (row.live) live.push(row.live);
    else {
      offline.push({
        name: row.name,
        href: `https://twitch.tv/${row.login}`,
        thumb: row.thumb || "",
        latest: row.latest || null,
        title: row.latestTitle || "",
        platform: "twitch",
      });
    }
  }

  live.sort((a, b) => Number(b.viewers || 0) - Number(a.viewers || 0));
  upcoming.sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  videos.sort((a, b) => byTimeDesc(a.published, b.published));
  offline.sort((a, b) => byTimeDesc(a.latest, b.latest));

  const feedUpdated = new Date().toISOString();
  const feed = {
    updated: feedUpdated,
    videoDays: VIDEO_DAYS,
    missed,
    youtube: youtube.length,
    twitch: twitch.length,
    telegram: (telegram || []).map((item) => {
      const href = String(item.href || "").trim();
      const key = href.toLowerCase().replace(/\/$/, "");
      return {
        name: item.name,
        href,
        platform: "community",
        title:
          key === "https://t.me/hexcrypto"
            ? "Official HEX Telegram"
            : key === "https://t.me/pulsechaincom"
              ? "Official PulseChain Telegram"
              : "Telegram chat",
        thumb:
          key === "https://t.me/hexcrypto"
            ? "assets/hextelegramlogo.webp"
            : key === "https://t.me/pulsechaincom"
              ? "assets/pulsechainlogo.webp"
              : "",
      };
    }),
    tiktok: (tiktok || []).map((item) => ({
      name: item.name,
      href: item.href,
      platform: "tiktok",
      thumb: "",
    })),
    x: [],
    reddit: [
      {
        name: "r/Pulsechain",
        href: "https://www.reddit.com/r/Pulsechain/",
        platform: "reddit",
        title: "PulseChain community",
        thumb: "assets/reddit-pulsechain.png",
      },
      {
        name: "r/HEXcrypto",
        href: "https://www.reddit.com/r/HEXcrypto/",
        platform: "reddit",
        title: "HEX community",
        thumb: "assets/reddit-hex.png",
      },
      {
        name: "r/pulseX",
        href: "https://www.reddit.com/r/pulseX/",
        platform: "reddit",
        title: "PulseX community",
        thumb: "assets/reddit-pulsex.png",
      },
      {
        name: "r/PulsechainAltcoins",
        href: "https://www.reddit.com/r/PulsechainAltcoins/",
        platform: "reddit",
        title: "PulseChain alts",
        thumb: "assets/reddit-alts.png",
      },
    ],
    featured: (featured || []).map((item) => ({
      name: item.name,
      href: item.href,
      platform: "featured",
      thumb: "",
    })),
    live,
    upcoming,
    videos: videos.slice(0, VIDEO_CAP),
    offline,
    // Survive one empty live publish so sticky / prior-live recheck still have memory.
    // Drop channels we just confirmed offline so a later blip cannot resurrect them.
    lastLive: live.length
      ? live
      : (previous?.lastLive || previous?.live || []).filter((item) => {
          if (!item) return false;
          if (item.platform === "twitch") {
            const login = String(item.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i)?.[1]?.toLowerCase();
            return !login || !twRows.some((row) => row?.clearLive && !row.live && row.login === login);
          }
          const yt = ytRows.find((row) => row && sameLiveChannel(row, item));
          if (yt && (yt.clearLive || (!yt.live && !yt.error))) return false;
          return true;
        }),
    lastLiveAt: live.length
      ? feedUpdated
      : previous?.lastLiveAt || (previous?.live?.length ? previous.updated : null),
  };

  if (previous && sameBoard(previous, feed)) {
    console.log("unchanged");
  } else {
    fs.mkdirSync(outDir, { recursive: true });
    const json = JSON.stringify(feed).replace(/</g, "\\u003c");
    fs.writeFileSync(path.join(outDir, "feed.json"), JSON.stringify(feed, null, 2));
    fs.writeFileSync(path.join(outDir, "feed.js"), `window.HEX_TV = ${json};\n`);
  }
  console.log(
    `live=${feed.live.length} upcoming=${feed.upcoming.length} videos=${feed.videos.length} offline=${feed.offline.length} featured=${feed.featured.length} missed=${missed}`
  );
}

const invokedDirectly = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

export {
  videoPicks,
  pastStream,
  stillLive,
  broadcastState,
  watchList,
  chooseBroadcasts,
  offlineCard,
  recall,
  stickLive,
  liveMemory,
  youtubeIdFromHref,
  resolveYoutubeChannelId,
  sameLiveChannel,
  readPlayer,
  readDataApiItem,
  dataApiVideos,
  sameBoard,
  channelLivePage,
  pullYoutube,
  youtubePlayer,
  playerUseful,
  airStamp,
  airStampMeta,
  parseDurationSec,
  shownTime,
  shownKind,
};
