// Rebuild data/feed.js from the public Google Sheet.
// YouTube tab: YouTube links, plus a Twitch link if that column is filled in.
// Twitch, Telegram, TikTok, and Featured tabs only count their own links.
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import {
  RECALL_MS,
  STICKY_LIVE_MS,
  sameLiveChannel,
  liveMemory,
  recall,
  stickLive,
  pruneLastLiveMemory,
  proveLiveOwned,
} from "./live-memory.mjs";
import { attachTelegram } from "./telegram-live.mjs";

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
/** Match js/board.js — keep just-overdue SOON on the feed so refresh can still promote LIVE. */
const DUE_HOLD_MS = 30 * 60 * 1000;
const POOL = 3;
/** Wall clock for YouTube probes — Twitch must still publish clearLive when Data API quota forces slow innertube. */
const YT_PROBE_BUDGET_MS = Math.max(
  60_000,
  Number(process.env.YT_PROBE_BUDGET_MS || 3 * 60 * 1000) || 3 * 60 * 1000,
);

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

async function mapPool(items, n, fn, opts = {}) {
  const ret = new Array(items.length);
  let i = 0;
  const deadline = Number.isFinite(opts.deadlineMs) ? Date.now() + opts.deadlineMs : Infinity;
  let budgetHit = false;
  async function worker() {
    while (i < items.length) {
      if (Date.now() >= deadline) {
        budgetHit = true;
        while (i < items.length) {
          const idx = i++;
          const base = items[idx] && typeof items[idx] === "object" ? items[idx] : {};
          ret[idx] = {
            ...base,
            videos: null,
            live: null,
            error: "youtube probe budget",
          };
        }
        return;
      }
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
  await Promise.all(Array.from({ length: Math.min(n, Math.max(items.length, 1)) }, worker));
  if (budgetHit) console.log("youtube probe budget hit after " + opts.deadlineMs + "ms");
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
  const endOk = !Number.isFinite(endMs) || endMs > startMs;
  // Future start + live bit = premiere / waiting room → SOON, not LIVE.
  if (state.isLiveNow && Number.isFinite(startMs) && startMs > now) {
    if (state.isLiveContent !== false && startMs - now < UPCOMING_MS && endOk) return "upcoming";
    return "offline";
  }
  // Trust isLiveNow over a past end (premature/scheduled end stamps on co-streams).
  if (state.isLiveNow) return "live";
  if (Number.isFinite(endMs) && endMs <= now) return "offline";
  // Do NOT treat "started within 12h" as live without isLiveNow — that promoted
  // waiting rooms and ended VODs. Live without the flag comes from channelLivePage.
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

const GUIDE_PUBLIC = "https://ihelpmaybe.github.io/hex-tv-guide/";

function xmlEscape(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function rssRfc822(iso) {
  const t = Date.parse(iso || "");
  if (!Number.isFinite(t)) return new Date().toUTCString();
  return new Date(t).toUTCString();
}

/** Public subscriber RSS — LIVE, SOON, then recent videos. Written with each feed publish. */
function buildGuideRss(feed) {
  const updated = feed?.updated || new Date().toISOString();
  const items = [];
  for (const row of feed?.live || []) {
    if (!row?.href) continue;
    const title = row.title ? `[LIVE] ${row.name} — ${row.title}` : `[LIVE] ${row.name}`;
    items.push({
      title,
      link: row.href,
      guid: "live:" + (row.id || row.href),
      pubDate: updated,
      description: row.platform === "twitch" ? "Live on Twitch" : "Live on YouTube",
    });
  }
  for (const row of feed?.upcoming || []) {
    if (!row?.href) continue;
    const title = row.title ? `[SOON] ${row.name} — ${row.title}` : `[SOON] ${row.name}`;
    items.push({
      title,
      link: row.href,
      guid: "soon:" + row.href + "|" + (row.start || ""),
      pubDate: row.start || updated,
      description: row.start ? "Starts " + row.start : "Upcoming",
    });
  }
  for (const row of (feed?.videos || []).slice(0, 25)) {
    if (!row?.href) continue;
    const title = row.title ? `${row.name} — ${row.title}` : String(row.name || "Video");
    items.push({
      title,
      link: row.href,
      guid: "video:" + row.href,
      pubDate: row.published || updated,
      description: "Recent upload",
    });
  }
  const body = items
    .map(
      (item) => `    <item>
      <title>${xmlEscape(item.title)}</title>
      <link>${xmlEscape(item.link)}</link>
      <guid isPermaLink="false">${xmlEscape(item.guid)}</guid>
      <pubDate>${xmlEscape(rssRfc822(item.pubDate))}</pubDate>
      <description>${xmlEscape(item.description)}</description>
    </item>`,
    )
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>HEX TV Guide</title>
    <link>${GUIDE_PUBLIC}</link>
    <description>Who is live and what is next on HEX and PulseChain streams. Not financial advice.</description>
    <language>en-us</language>
    <lastBuildDate>${xmlEscape(rssRfc822(updated))}</lastBuildDate>
${body}
  </channel>
</rss>
`;
}

function watchList(videos, streams, now, extra) {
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
  // Previous SOON / due video must stay on the probe list even when RSS lags.
  for (const stream of extra || []) {
    if (!stream || !stream.videoId || seen.has(stream.videoId)) continue;
    recent.push(stream);
    seen.add(stream.videoId);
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
    // Stray isLiveNow on a normal upload (isLiveContent explicitly false) is not LIVE.
    if (kind === "live" && state.isLiveContent === false) continue;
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
  // Prefer UC when known so offline cards share channelKey with LIVE (not @ vs UC twins).
  if (row?.id && /^UC[\w-]{20,}$/i.test(row.id)) {
    return `https://www.youtube.com/channel/${row.id}/live`;
  }
  return row?.href || "https://www.youtube.com";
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

/**
 * Keep a just-overdue SOON card on the feed until due-hold expires or LIVE proves.
 * Dropping it immediately hid TRANSITION_MISS from the next companion pass.
 */
function holdDueUpcoming(row, previous, now) {
  if (!row || row.live || !previous) return row;
  const prev = (previous.upcoming || []).find((item) => sameLiveChannel(row, item)) || null;
  if (!prev) return row;
  const start = Date.parse(prev.start || "");
  if (!Number.isFinite(start) || start > now || now - start > DUE_HOLD_MS) return row;
  if (row.upcoming) {
    const current = Date.parse(row.upcoming.start || "");
    if (Number.isFinite(current) && current > now) return row;
    const prevVid = watchVideoId(prev.href);
    const curVid = watchVideoId(row.upcoming.href);
    if (prevVid && curVid && prevVid === curVid) return row;
  }
  return {
    ...row,
    upcoming: {
      name: row.name || prev.name,
      title: prev.title || row.upcoming?.title || "",
      href: prev.href,
      thumb: prev.thumb || "",
      start: prev.start,
      platform: "youtube",
      channel: prev.channel || row.href || "",
    },
  };
}

function probeRank(ch, previous, now) {
  if (!ch || !previous) return 3;
  const liveHit = liveMemory(previous).items.some(
    (item) => item && item.platform !== "twitch" && sameLiveChannel(ch, item)
  );
  if (liveHit) return 0;
  const up = (previous.upcoming || []).find((item) => sameLiveChannel(ch, item));
  if (!up) return 3;
  const start = Date.parse(up.start || "");
  if (!Number.isFinite(start)) return 2;
  if (start <= now + 10 * 60 * 1000) return 1;
  return 2;
}

function extraWatchFromPrevious(ch, previous) {
  const prev = (previous?.upcoming || []).find((item) => sameLiveChannel(ch, item));
  const videoId = watchVideoId(prev?.href);
  if (!videoId) return [];
  return [
    {
      videoId,
      title: prev.title || "",
      href: prev.href,
      thumb: prev.thumb || "",
      published: prev.start || new Date().toISOString(),
    },
  ];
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

/** Extract UC… from a channel URL, or "" when the sheet used @handle /c/user. */
function youtubeIdFromHref(href) {
  const match = String(href || "").match(/\/channel\/(UC[\w-]{20,})/);
  return match ? match[1] : "";
}

/**
 * Pick UC from redirect URL + HTML. Prefer canonical /channel/UC redirect, then a
 * channelId/browseId near the pasted @handle (avoids first-random UC on the page).
 */
function pickChannelIdFromHtml(href, html, finalUrl) {
  const fromUrl = youtubeIdFromHref(finalUrl || "");
  if (fromUrl) return fromUrl;
  const handle = String(href || "").match(/\/@([\w.-]+)/)?.[1];
  if (handle && html) {
    const needle = "@" + handle.toLowerCase();
    const lower = html.toLowerCase();
    const idx = lower.indexOf(needle);
    if (idx >= 0) {
      // Prefer channel id after the handle (page chrome often lists other UCs first).
      const after = html.slice(idx, idx + 480);
      const near = after.match(/"(?:browseId|channelId)"\s*:\s*"(UC[\w-]{20,})"/);
      if (near) return near[1];
    }
  }
  if (!html) return "";
  const browse = html.match(/"browseId"\s*:\s*"(UC[\w-]{20,})"/);
  if (browse) return browse[1];
  const channelId = html.match(/"channelId"\s*:\s*"(UC[\w-]{20,})"/);
  if (channelId) return channelId[1];
  const path = html.match(/\/channel\/(UC[\w-]{20,})/);
  return path ? path[1] : "";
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
    const html = await res.text();
    return pickChannelIdFromHtml(href, html, res.url || "");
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
  const start = details?.startTimestamp || null;
  const end = details?.endTimestamp || null;
  const endMs = end ? Date.parse(end) : NaN;
  const ended = Number.isFinite(endMs) && endMs <= Date.now();
  let isLiveNow;
  if (details) {
    // Ended stamp wins over a stale isLiveNow bit.
    isLiveNow = details.isLiveNow === true && !ended;
  } else {
    // No liveBroadcastDetails → bare video.isLive is inconclusive here (premieres / VOD junk).
    // TV-client rescue in innertubePlayer may still promote on explicit isLive.
    isLiveNow = false;
  }
  return {
    isLiveNow,
    start,
    end,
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
  const endMs = end ? Date.parse(end) : NaN;
  const ended = Number.isFinite(endMs) && endMs <= Date.now();
  // Stale "live" label after actualEndTime must not publish LIVE.
  // Do not infer LIVE from start-without-end (YouTube often omits actualEndTime on VODs).
  const isLiveNow = broadcast === "live" && !ended;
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

/**
 * Merge WEB + ANDROID player reads. ANDROID-alone LIVE is never enough;
 * a past WEB end wins over ANDROID isLiveNow.
 */
function mergeWebAndroid(web, android, now = Date.now()) {
  if (android?.isLiveNow) {
    if (!web) return { ...android, isLiveNow: false, isLiveContent: true };
    const webEnd = Date.parse(web.end || "");
    if (web.isLiveNow === false && Number.isFinite(webEnd) && webEnd <= now) return web;
    if (web.isLiveNow === true) {
      return { ...web, ...android, isLiveNow: true, isLiveContent: true };
    }
    return web;
  }
  return web || android || null;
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
    const merged = mergeWebAndroid(web, android);
    if (merged && (merged.isLiveNow || merged.start || merged.end)) return merged;
    // WEB/ANDROID often return LOGIN_REQUIRED from the host — TV client still exposes isLive.
    const tvJson = await postPlayer(videoId, "TVHTML5_SIMPLY", "1.0", "");
    const tv = readPlayer(tvJson);
    if (tv && (tv.isLiveNow || tv.start || tv.end || tv.isLiveContent)) {
      const v = tvJson?.videoDetails || {};
      if (v.isLive === true) return { ...tv, isLiveNow: true, source: "innertube-tv" };
      if (tv.isLiveNow) return { ...tv, source: "innertube-tv" };
    }
    if (merged) return merged;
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

/**
 * Data API "not live" / upcoming can lag a show that just went on air.
 * Settled VODs with a past end stamp do not need another player hit.
 */
function dataApiNeedsPlayer(state, now = Date.now()) {
  if (!state) return true;
  if (state.isLiveNow) return true;
  const endMs = Date.parse(state.end || "");
  if (Number.isFinite(endMs) && endMs <= now) return false;
  if (state.isLiveContent) return true;
  const startMs = Date.parse(state.start || "");
  if (Number.isFinite(startMs) && !state.end) return true;
  return false;
}

/**
 * When Data API says LIVE, require Innertube confirm. Tube missing or "not live"
 * → fail closed (stale liveBroadcastContent must not sole-source every prove gate).
 */
function reconcileDataApiLive(dataHit, tube) {
  if (!dataHit) return tube || null;
  if (!dataHit.isLiveNow) return dataHit;
  if (!tube) {
    return {
      ...dataHit,
      isLiveNow: false,
      isLiveContent: true,
      source: "dataApi-unconfirmed",
    };
  }
  if (tube.isLiveNow === false) {
    return {
      ...dataHit,
      isLiveNow: false,
      end: tube.end || dataHit.end,
      start: tube.start || dataHit.start,
      isLiveContent: true,
      source: "dataApi+innertube",
    };
  }
  return dataHit;
}

/**
 * Data API not-live / upcoming may lag. Innertube live can promote; missing tube
 * keeps the Data API read (fail closed for LIVE, same as reconcileDataApiLive).
 */
function crossCheckDataApi(dataHit, tube) {
  if (!dataHit) return tube || null;
  if (dataHit.isLiveNow) return reconcileDataApiLive(dataHit, tube);
  if (!tube) return dataHit;
  if (tube.isLiveNow === true) {
    return {
      ...dataHit,
      ...tube,
      isLiveNow: true,
      isLiveContent: true,
      end: null,
      views: tube.views || dataHit.views || "",
      channelId: tube.channelId || dataHit.channelId || null,
      title: tube.title || dataHit.title || "",
      source: "dataApi+innertube",
    };
  }
  return {
    ...dataHit,
    isLiveNow: false,
    start: tube.start || dataHit.start,
    end: tube.end || dataHit.end,
    isLiveContent: tube.isLiveContent || dataHit.isLiveContent,
    channelId: tube.channelId || dataHit.channelId || null,
    title: tube.title || dataHit.title || "",
    views: tube.views || dataHit.views || "",
    source: "dataApi+innertube",
  };
}

async function playerFromApi(videoId, dataHit) {
  if (dataHit && playerUseful(dataHit) && !dataApiNeedsPlayer(dataHit)) return dataHit;
  if (dataHit && playerUseful(dataHit)) {
    // LIVE claims get an Innertube cross-check; lagging not-live / upcoming does too.
    const tube = await innertubePlayer(videoId);
    const merged = crossCheckDataApi(dataHit, tube);
    if (playerUseful(merged) || merged?.isLiveNow) return merged;
  }
  const tube = await innertubePlayer(videoId);
  if (playerUseful(tube)) return tube;
  return watchPageTimes(videoId);
}

/** Prefer Data API; LIVE claims get an Innertube cross-check; then watch-page timestamps. */
async function youtubePlayer(videoId) {
  if (!videoId) return null;
  let dataHit = null;
  if (YOUTUBE_API_KEY) {
    const map = await dataApiVideos([videoId]);
    dataHit = map.get(videoId) || null;
  }
  return playerFromApi(videoId, dataHit);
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
  const titleTag = html.match(/<title>([^<]+)<\/title>/i);
  const pageTitle = titleTag
    ? decode(titleTag[1]).replace(/\s*-\s*YouTube\s*$/i, "").trim()
    : "";

  const trustedIds = new Set([fromWatch?.[1], fromLivePath?.[1]].filter(Boolean));
  const candidates = ids.slice(0, 16);
  const apiMap = await dataApiVideos(candidates);
  for (const videoId of candidates) {
    const dataHit = apiMap.get(videoId) || null;
    let state;
    if (dataHit?.isLiveNow) {
      // Same law as youtubePlayer — never sole-source LIVE from batch Data API.
      state = reconcileDataApiLive(dataHit, await innertubePlayer(videoId));
    } else if (dataHit && playerUseful(dataHit) && !dataApiNeedsPlayer(dataHit)) {
      state = dataHit;
    } else if (dataHit) {
      // Data API not-live can lag a show that /live already started — ask the player.
      state = crossCheckDataApi(dataHit, await innertubePlayer(videoId));
    } else {
      state = await innertubePlayer(videoId);
    }
    if (!state) continue;
    // Hard ownership — never hang another channel's live on this card.
    if (state.channelId && state.channelId !== channelId) continue;
    if (!state.channelId && !trustedIds.has(videoId)) continue;
    const playerLive = state.isLiveNow === true;
    // Waiting rooms carry LIVE_STREAM_OFFLINE — never promote, even if a player bit lies.
    if (htmlOffline) continue;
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
  // Unresolved @handle /c/user — mark missed, never a quiet fake offline.
  if (!ch.id) {
    return { ...ch, videos: null, streams: [], live: null, upcoming: null, error: "no channel id" };
  }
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
  const watched = watchList(videos, streams, now, ch.extraWatch);
  const apiMap = await dataApiVideos(watched.map((video) => video.videoId));
  for (const video of watched) {
    seenIds.add(video.videoId);
    const apiState = apiMap.get(video.videoId);
    const state = await playerFromApi(video.videoId, apiState || null);
    if (state) items.push({ video, state });
  }
  let chosen = chooseBroadcasts(name, items, now, ch.href || "");
  let triedLivePage = false;
  // Stale RSS/innertube LIVE can win — re-check the claimed video only (one player hit).
  if (chosen.live) {
    const vid = watchVideoId(chosen.live.href);
    const state = vid ? await youtubePlayer(vid) : null;
    // Drop early if not live OR not owned — otherwise we skip /live and miss the real stream.
    if (!proveLiveOwned(state, ch.id)) chosen = { ...chosen, live: null };
  }
  if (!chosen.live) {
    triedLivePage = true;
    const page = await channelLivePage(ch.id);
    if (page?.state?.isLiveNow) {
      // Keep player state as returned — do not force live/clear end (that hid ended shows).
      const state = { ...page.state, isLiveContent: true };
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
      // Always re-confirm /live-derived LIVE with the player (chooseBroadcasts can agree on a forced state).
      if (chosen.live || page?.videoId) {
        const confirmId = watchVideoId(chosen.live?.href) || page.videoId;
        const confirm = confirmId ? await youtubePlayer(confirmId) : null;
        if (proveLiveOwned(confirm, ch.id)) {
          chosen = {
            ...chosen,
            live: {
              name,
              title: page.title || confirm.title || chosen.live?.title || "",
              href: page.href || chosen.live?.href,
              thumb: page.thumb || chosen.live?.thumb,
              viewers: confirm.views || state.views || "",
              platform: "youtube",
              channel: ch.href || "",
              id: ch.id || "",
            },
          };
        } else {
          chosen = { ...chosen, live: null };
        }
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
  // Hard gate: every LIVE card must pass one last player prove with channel ownership.
  let liveOut = null;
  if (chosen.live) {
    const vid = watchVideoId(chosen.live.href);
    const proved = vid ? await youtubePlayer(vid) : null;
    // No sheet UC or missing player channelId → fail closed (never publish).
    if (proveLiveOwned(proved, ch.id)) {
      liveOut = {
        ...chosen.live,
        id: ch.id || chosen.live.id || "",
        channel: chosen.live.channel || ch.href || "",
        title: chosen.live.title || proved.title || "",
        viewers: proved.views || chosen.live.viewers || "",
      };
    }
  }
  // Ownership failed on an RSS pick can skip /live — try once so a real stream is not missed.
  if (!liveOut && !triedLivePage) {
    const page = await channelLivePage(ch.id);
    if (page?.videoId) {
      const confirm = await youtubePlayer(page.videoId);
      if (proveLiveOwned(confirm, ch.id)) {
        liveOut = {
          name,
          title: page.title || confirm.title || "",
          href: page.href,
          thumb: page.thumb,
          viewers: confirm.views || "",
          platform: "youtube",
          channel: ch.href || "",
          id: ch.id || "",
        };
      }
    }
  }
  return { ...ch, name, videos: videos.map(stamp), streams: merged, live: liveOut, upcoming: chosen.upcoming, error: null };
}

async function pullTwitch(list) {
  // Helix/official Twitch API parked until credentials exist — GQL stream is the on-air signal.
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
  // One result per login — a single error object must not mark every row gone.
  if (!Array.isArray(body) || body.length !== list.length) {
    throw new Error(
      `twitch bad batch shape got=${Array.isArray(body) ? body.length : typeof body} want=${list.length}`,
    );
  }
  const rows = body;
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

async function reconfirmTwitchLive(rows) {
  const claimed = (rows || []).filter((row) => row && row.live && row.login);
  if (!claimed.length) return rows;
  const fresh = await pullTwitch(claimed);
  const byLogin = new Map(fresh.map((row) => [String(row.login || "").toLowerCase(), row]));
  return (rows || []).map((row) => {
    if (!row?.live) return row;
    const next = byLogin.get(String(row.login || "").toLowerCase());
    if (!next?.live) {
      console.log("twitch reconfirm dropped " + (row.login || row.name || ""));
      return {
        ...row,
        live: null,
        clearLive: true,
        latest: next?.latest || row.latest || null,
        latestTitle: next?.latestTitle || row.latestTitle || "",
        thumb: next?.thumb || row.thumb || "",
      };
    }
    return {
      ...row,
      live: next.live,
      latest: next.latest || row.latest,
      latestTitle: next.latestTitle || row.latestTitle,
      thumb: next.thumb || row.thumb,
      clearLive: false,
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

  // One probe per UC… — sheet often lists @handle and /channel/UC for the same creator.
  const seenYt = new Set();
  const youtubeUnique = [];
  for (const ch of youtube) {
    const key = ch.id ? "id:" + ch.id.toLowerCase() : "href:" + String(ch.href || "").toLowerCase();
    if (seenYt.has(key)) continue;
    seenYt.add(key);
    youtubeUnique.push(ch);
  }
  if (youtubeUnique.length !== youtube.length) {
    console.log("deduped youtube channels", youtube.length, "→", youtubeUnique.length);
  }

  // Need prior board before pulls so a Twitch (or YouTube) outage cannot wipe the other side.
  let previous = null;
  try {
    previous = JSON.parse(fs.readFileSync(path.join(outDir, "feed.json"), "utf8"));
  } catch {
    /* first build */
  }

  const rankNow = Date.now();
  for (const ch of youtubeUnique) {
    ch.extraWatch = extraWatchFromPrevious(ch, previous);
  }
  youtubeUnique.sort((a, b) => probeRank(a, previous, rankNow) - probeRank(b, previous, rankNow));

  function twitchLoginKey(row) {
    if (row?.login) return String(row.login).toLowerCase();
    const m = String(row?.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    return m ? m[1].toLowerCase() : "";
  }

  /**
   * When Twitch GQL batch fails, keep offline directory meta — do not republish LIVE.
   * Carried LIVE with no second prove is false-LIVE; blank LIVE during an outage is safer.
   */
  function carryTwitchFromPrevious(list, prev, errMsg) {
    return list.map((t) => {
      const login = String(t.login || "").toLowerCase();
      const prevLive = (prev?.live || []).find(
        (item) => item && item.platform === "twitch" && twitchLoginKey(item) === login
      );
      const prevOff = (prev?.offline || []).find(
        (item) => item && item.platform === "twitch" && twitchLoginKey(item) === login
      );
      return {
        ...t,
        name: (prevLive || prevOff)?.name || t.name,
        live: null,
        clearLive: true,
        latest: prevOff?.latest || null,
        latestTitle: prevOff?.title || prevLive?.title || "",
        thumb: prevOff?.thumb || prevLive?.thumb || t.thumb || "",
        error: errMsg || "twitch batch failed",
        carried: true,
      };
    });
  }

  /** When every YouTube probe errors, keep prior YouTube LIVE rows for re-prove — do not wipe Twitch. */
  function carryYoutubeLiveFromPrevious(rows, prev) {
    if (!prev?.live?.length) return rows;
    return rows.map((row) => {
      if (!row?.error || row.live) return row;
      const prevLive = (prev.live || []).find(
        (item) => item && item.platform !== "twitch" && sameLiveChannel(row, item)
      );
      if (!prevLive) return row;
      return { ...row, live: { ...prevLive } };
    });
  }

  // Twitch first (fast GQL). Never let a slow YouTube quota/innertube pass block Twitch clearLive.
  let twRows;
  try {
    twRows = await pullTwitch(twitch);
  } catch (err) {
    console.error("twitch batch failed", err.message);
    console.log("twitch batch failed — carrying prior Twitch board");
    twRows = carryTwitchFromPrevious(twitch, previous, err.message || "twitch batch failed");
  }

  const ytStarted = Date.now();
  let ytRows = await mapPool(youtubeUnique, POOL, pullYoutube, { deadlineMs: YT_PROBE_BUDGET_MS });
  if (ytRows.length && ytRows.every((row) => row && row.error)) {
    console.log("youtube all errored — carrying prior YouTube LIVE for assembly re-prove");
    ytRows = carryYoutubeLiveFromPrevious(ytRows, previous);
  }

  const ytBudgetLeft = () => Date.now() - ytStarted < YT_PROBE_BUDGET_MS;

  // Pool pressure can miss a real /live. After the batch cools, re-check blanks.
  const blank = ytRows.filter((row) => row && row.id && !row.live && !row.error);
  if (blank.length && ytBudgetLeft()) {
    const rescued = await mapPool(blank, 2, async (ch) => {
      const page = await channelLivePage(ch.id);
      if (!page?.state?.isLiveNow) return null;
      return pullYoutube(ch);
    }, { deadlineMs: Math.max(5_000, YT_PROBE_BUDGET_MS - (Date.now() - ytStarted)) });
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
  } else if (blank.length) {
    console.log("skip youtube rescue — probe budget exhausted");
  }

  // Channels that were LIVE last feed (or in lastLive memory) but came back blank — harder second look.
  const priorLive = liveMemory(previous).items.filter((item) => item && item.platform !== "twitch");
  if (priorLive.length && ytBudgetLeft()) {
    let restored = 0;
    let cleared = 0;
    for (const prev of priorLive) {
      if (!ytBudgetLeft()) {
        console.log("skip prior-live recheck remainder — probe budget exhausted");
        break;
      }
      const idx = ytRows.findIndex((row) => row && sameLiveChannel(row, prev));
      if (idx < 0) continue;
      const ch = ytRows[idx];
      if (!ch || ch.live || !ch.id) continue;
      const page = await channelLivePage(ch.id);
      if (page?.state?.isLiveNow) {
        const pulled = await pullYoutube(ch);
        if (pulled?.live) {
          ytRows[idx] = pulled;
          restored += 1;
          continue;
        }
      }
      // Do not restore from a stale prior watch URL — only a fresh /live win counts.
      ytRows[idx] = { ...ch, clearLive: true };
      cleared += 1;
    }
    if (restored || cleared) console.log("prior-live recheck restored=" + restored + " cleared=" + cleared);
  } else if (priorLive.length) {
    console.log("skip prior-live recheck — probe budget exhausted");
  }

  // SOON whose start is due/overdue — second /live look before we drop the card.
  const priorUpcoming = (previous?.upcoming || []).filter((item) => item && item.platform !== "twitch");
  if (priorUpcoming.length && ytBudgetLeft()) {
    let promoted = 0;
    for (const prev of priorUpcoming) {
      if (!ytBudgetLeft()) {
        console.log("skip due-upcoming recheck remainder — probe budget exhausted");
        break;
      }
      const start = Date.parse(prev.start || "");
      if (!Number.isFinite(start) || start > Date.now() + 10 * 60 * 1000) continue;
      const idx = ytRows.findIndex((row) => row && sameLiveChannel(row, prev));
      if (idx < 0) continue;
      const ch = ytRows[idx];
      if (!ch || ch.live || !ch.id) continue;
      const page = await channelLivePage(ch.id);
      if (page?.state?.isLiveNow) {
        const pulled = await pullYoutube(ch);
        if (pulled?.live) {
          ytRows[idx] = pulled;
          promoted += 1;
        }
      }
    }
    if (promoted) console.log("due-upcoming recheck promoted=" + promoted);
  } else if (priorUpcoming.length) {
    console.log("skip due-upcoming recheck — probe budget exhausted");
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
    let row = stickLive(recall(raw, previous, now), previous, now);
    // Recall/sticky can republish LIVE without pullYoutube's hard gate — prove or drop.
    if (row?.live) {
      const vid = watchVideoId(row.live.href);
      const proved = vid ? await youtubePlayer(vid) : null;
      const expectId = row.id || "";
      // No UC id / ownership → do not publish from sticky/recall.
      if (!proveLiveOwned(proved, expectId)) {
        row = { ...row, live: null, clearLive: true, error: null };
      } else {
        row = {
          ...row,
          live: {
            ...row.live,
            title: row.live.title || proved.title || "",
            viewers: proved.views || row.live.viewers || "",
            id: expectId || row.live.id || "",
          },
          error: null,
        };
      }
    }
    row = holdDueUpcoming(row, previous, now);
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

  // YouTube work can take minutes — re-query GQL so a stream that ended mid-refresh is not published LIVE.
  try {
    twRows = await reconfirmTwitchLive(twRows);
  } catch (err) {
    console.error("twitch reconfirm failed", err && err.message ? err.message : err);
    twRows = (twRows || []).map((row) =>
      row?.live ? { ...row, live: null, clearLive: true } : row
    );
  }

  for (const raw of twRows) {
    const row = stickLive(recall(raw, previous, now), previous, now);
    if (row.error) missed += 1;
    // Deleted / unknown Twitch login — do not leave a dead offline card on the board.
    if (row.gone) {
      missed += 1;
      continue;
    }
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

  // Sheet can list the same creator twice (@handle + UC…) — one LIVE card only.
  const liveSeen = new Set();
  const liveUnique = [];
  for (const row of live) {
    const id = row.id && /^UC[\w-]{20,}$/i.test(row.id) ? row.id.toLowerCase() : "";
    const uc = String(row.channel || row.href || "").match(/\/channel\/(UC[\w-]{20,})/i);
    const handle = String(row.channel || row.href || "").match(/\/(@[\w.-]+)/);
    const tw = String(row.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    const key = id
      ? "yt:" + id
      : uc
        ? "yt:" + uc[1].toLowerCase()
        : handle
          ? "yt:" + handle[1].toLowerCase()
          : tw
            ? "tw:" + tw[1].toLowerCase()
            : "href:" + String(row.href || row.name || "").toLowerCase();
    if (liveSeen.has(key)) continue;
    liveSeen.add(key);
    liveUnique.push(row);
  }
  live.length = 0;
  live.push(...liveUnique);

  // Final YouTube prove at publish — a stream can end while later channels are still probing.
  for (let i = live.length - 1; i >= 0; i--) {
    const row = live[i];
    if (!row || row.platform === "twitch") continue;
    const vid = watchVideoId(row.href);
    const proved = vid ? await youtubePlayer(vid) : null;
    // Inconclusive player (bot wall) must not unwind a LIVE card this cycle already proved.
    if (!proved) continue;
    if (!proveLiveOwned(proved, row.id || "")) {
      live.splice(i, 1);
      const alreadyOff = offline.some((item) => sameLiveChannel(item, row));
      if (!alreadyOff) {
        offline.push({
          name: row.name,
          href: row.channel || row.href,
          thumb: row.thumb || "",
          latest: null,
          title: row.title || "",
          platform: "youtube",
        });
      }
      continue;
    }
    live[i] = {
      ...row,
      title: row.title || proved.title || "",
      viewers: proved.views || row.viewers || "",
    };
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
    lastLive: pruneLastLiveMemory(previous, live, ytRows, twRows),
    lastLiveAt: live.length
      ? feedUpdated
      : previous?.lastLiveAt || (previous?.live?.length ? previous.updated : null),
  };

  await attachTelegram(feed, previous);

  // Always write — even when body is unchanged — so `updated` stays fresh.
  // Skipping the write froze `updated` and let a brief client fetch blip strip LIVE.
  if (previous && sameBoard(previous, feed)) {
    console.log("unchanged (touched updated)");
  }
  fs.mkdirSync(outDir, { recursive: true });
  const json = JSON.stringify(feed).replace(/</g, "\\u003c");
  const feedJsonPath = path.join(outDir, "feed.json");
  const feedJsPath = path.join(outDir, "feed.js");
  const feedRssPath = path.join(outDir, "feed.rss");
  // Atomic writes — temp then rename so a crash cannot leave feed.json ≠ feed.js / feed.rss.
  const tmpJson = feedJsonPath + ".tmp";
  const tmpJs = feedJsPath + ".tmp";
  const tmpRss = feedRssPath + ".tmp";
  fs.writeFileSync(tmpJson, JSON.stringify(feed, null, 2));
  fs.writeFileSync(tmpJs, `window.HEX_TV = ${json};\n`);
  fs.writeFileSync(tmpRss, buildGuideRss(feed));
  fs.renameSync(tmpJson, feedJsonPath);
  fs.renameSync(tmpJs, feedJsPath);
  fs.renameSync(tmpRss, feedRssPath);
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
  holdDueUpcoming,
  dataApiNeedsPlayer,
  crossCheckDataApi,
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
  pruneLastLiveMemory,
  reconcileDataApiLive,
  proveLiveOwned,
  DUE_HOLD_MS,
  RECALL_MS,
  STICKY_LIVE_MS,
  mergeWebAndroid,
  channelHref,
  pickChannelIdFromHtml,
  buildGuideRss,
};
