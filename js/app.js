const FIRST_OFFLINE = 12;
const FEED_MS = 60 * 1000;
/** After this age, a failed poll must not keep painting LIVE from lastGoodFeed. */
const FEED_STALE_MS = 3 * 60 * 1000;
/** Live feed published by the refresh loop in the product repo (hub Pages serves static app files). */
const LIVE_FEED_URL =
  "https://raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/feed.json";
const FEED_URL =
  window.IHMB_GUIDE_BARS && typeof window.IHMB_GUIDE_BARS.feedJsonUrl === "string"
    ? window.IHMB_GUIDE_BARS.feedJsonUrl
    : /^(localhost|127\.0\.0\.1)$/i.test(location.hostname) || location.protocol === "file:"
      ? "data/feed.json"
      : LIVE_FEED_URL;
/** Community subs — same set as hub socials Reddit group. */
const REDDIT = [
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
];
const COMMUNITY_THUMBS = {
  "https://t.me/hexcrypto": "assets/hextelegramlogo.webp",
  "https://t.me/pulsechaincom": "assets/pulsechainlogo.webp",
};
const COMMUNITY_TITLES = {
  "https://t.me/hexcrypto": "Official HEX Telegram",
  "https://t.me/pulsechaincom": "Official PulseChain Telegram",
};
/** Same face as the Telegram chats — opens the hub Socials directory. */
const SOCIALS_ROW = {
  name: "Socials",
  href: "https://ihelpmaybe.github.io/socials/",
  platform: "community",
  title: "All HEX & PulseChain chats",
  thumb: "assets/hex-mark.png",
  badge: "Directory",
};
const REDDIT_THUMBS = {
  "r/pulsechain": "assets/reddit-pulsechain.png",
  "r/hexcrypto": "assets/reddit-hex.png",
  "r/pulsex": "assets/reddit-pulsex.png",
  "r/pulsechainaltcoins": "assets/reddit-alts.png",
};
const REDDIT_TITLES = {
  "r/pulsechain": "PulseChain community",
  "r/hexcrypto": "HEX community",
  "r/pulsex": "PulseX community",
  "r/pulsechainaltcoins": "PulseChain alts",
};
/** Guide-local visit pixel → this spreadsheet's Sheet2 only (not a shared product sheet). */
const GUIDE_COUNT_URL =
  "https://script.google.com/macros/s/AKfycbwSS6alY-CPq0jURZY6ktjB2PLqn9rfG3qwEbwdtU8GX1Ld5nk1FXBhZ2-JltZvA0KKJQ/exec";
let offlineOpen = false;
let lastGoodFeed = null;
/** Wall clock when we last successfully applied a feed (client-side freshness for blip handling). */
let lastGoodAt = 0;
/** Last painted LIVE/UPCOMING/OFFLINE lane fingerprint (clock can move the board without feed JSON changing). */
let lastPaintedBoardSig = "";
let refreshBusy = false;
/** Only the latest loadFeed response may paint (blocks poll/visibility races). */
let feedLoadGen = 0;

const Board = window.IHMBGuideBoard || null;
function splitBoard(feed, now) {
  if (Board && typeof Board.splitBoard === "function") return Board.splitBoard(feed, now);
  // Fallback if board.js failed — no clock→LIVE; dedupe LIVE; drop offline twins by href + id.
  const t = Number.isFinite(now) ? now : Date.now();
  const live = [];
  const busy = new Set();
  const seenLive = new Set();
  for (const r of (feed && feed.live) || []) {
    if (!r) continue;
    const idKey = r.id && /^UC[\w-]{20,}$/i.test(r.id) ? "id:" + String(r.id).toLowerCase() : "";
    const hrefKey = r.href ? "href:" + String(r.href) : "";
    const uc = String(r.channel || r.href || "").match(/\/channel\/(UC[\w-]{20,})/i);
    const ucKey = uc ? "id:" + uc[1].toLowerCase() : "";
    const handle = String(r.channel || r.href || "").match(/\/(@[\w.-]+)/);
    const tw = String(r.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    const twKey = tw ? "tw:" + tw[1].toLowerCase() : "";
    if (r.platform !== "twitch" && !idKey && !ucKey && !handle) continue;
    const dedupeKey = idKey || ucKey || twKey || hrefKey;
    if (dedupeKey && seenLive.has(dedupeKey)) continue;
    if (hrefKey && seenLive.has(hrefKey)) continue;
    live.push(r);
    if (dedupeKey) seenLive.add(dedupeKey);
    if (hrefKey) seenLive.add(hrefKey);
    if (hrefKey) busy.add(hrefKey);
    if (idKey) busy.add(idKey);
    if (ucKey) busy.add(ucKey);
    if (twKey) busy.add(twKey);
  }
  const upcoming = ((feed && feed.upcoming) || []).filter((item) => {
    if (!item) return false;
    if (item.href && busy.has("href:" + item.href)) return false;
    const start = new Date(item.start).getTime();
    if (!Number.isFinite(start)) return false;
    // Match board.js: future SOON, or overdue within 30m as due (never clock→LIVE).
    if (!(start > t || t - start <= 30 * 60 * 1000)) return false;
    if (item.href) busy.add("href:" + item.href);
    if (item.id) busy.add("id:" + String(item.id).toLowerCase());
    return true;
  });
  const offline = ((feed && feed.offline) || []).filter((row) => {
    if (!row) return false;
    if (row.href && busy.has("href:" + row.href)) return false;
    const uc = String(row.href || row.channel || "").match(/\/channel\/(UC[\w-]{20,})/i);
    if (uc && busy.has("id:" + uc[1].toLowerCase())) return false;
    if (row.id && busy.has("id:" + String(row.id).toLowerCase())) return false;
    const tw = String(row.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    if (tw && busy.has("tw:" + tw[1].toLowerCase())) return false;
    return true;
  });
  return { live, upcoming, offline };
}
function paintedBoardSig(board) {
  if (Board && typeof Board.paintedBoardSig === "function") return Board.paintedBoardSig(board);
  return JSON.stringify({
    live: (board.live || []).map((r) => r.href),
    upcoming: (board.upcoming || []).map((r) => r.href + "|" + r.start),
    offline: (board.offline || []).map((r) => r.href),
  });
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

/** Only paint absolute https URLs from the feed (blocks javascript:/data: and http). */
function safeHttpsUrl(value) {
  if (!value || typeof value !== "string") return "";
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "https:") return "";
    return url.href;
  } catch {
    return "";
  }
}

/** Guide thumbs: https remote media, or local assets/* only (no path escape). */
function safeThumbUrl(value) {
  const https = safeHttpsUrl(value);
  if (https) return https;
  if (!value || typeof value !== "string") return "";
  const path = value.trim().replace(/\\/g, "/");
  if (!/^assets\/[A-Za-z0-9._/-]+$/i.test(path)) return "";
  if (path.includes("..")) return "";
  return path;
}

/** Fill missing community / Reddit face + blurb so lanes are not letter stubs. */
function decorateLane(item) {
  if (!item || typeof item !== "object") return item;
  const out = { ...item };
  const platform = String(out.platform || "").toLowerCase();
  if (platform === "community") {
    const key = String(out.href || "")
      .trim()
      .toLowerCase()
      .replace(/\/$/, "");
    if (!out.thumb) out.thumb = COMMUNITY_THUMBS[key] || "";
    if (!out.title) out.title = COMMUNITY_TITLES[key] || "Telegram chat";
  } else if (platform === "reddit") {
    const key = String(out.name || "")
      .trim()
      .toLowerCase();
    if (!out.thumb) out.thumb = REDDIT_THUMBS[key] || "";
    if (!out.title) out.title = REDDIT_TITLES[key] || "Subreddit";
  }
  return out;
}

function ago(iso, now = Date.now()) {
  if (!iso) return "offline";
  const ms = now - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "offline";
  const min = Math.floor(ms / 60000);
  if (min < 1) return "1 min ago";
  if (min < 60) return min + " min ago";
  const hrs = Math.floor(min / 60);
  if (hrs < 48) return hrs === 1 ? "1 hr ago" : hrs + " hrs ago";
  const days = Math.floor(hrs / 24);
  if (days < 60) return days === 1 ? "1d ago" : days + "d ago";
  const months = Math.floor(days / 30);
  if (months < 24) return months === 1 ? "1mo ago" : months + "mo ago";
  const years = Math.floor(days / 365);
  return years === 1 ? "1y ago" : years + "y ago";
}

/** Offline meta: say ended/started when we know — clearer than a bare "N hrs ago". */
function offlineAgo(item, now = Date.now()) {
  if (!item || !item.latest) return "";
  const body = ago(item.latest, now);
  if (!body || body === "offline") return body;
  if (item.latestKind === "end") return "ended " + body;
  if (item.latestKind === "start") return "started " + body;
  return body;
}

function ahead(iso, now = Date.now()) {
  const start = new Date(iso).getTime();
  if (!Number.isFinite(start)) return "";
  const min = Math.round((start - now) / 60000);
  if (min <= 0) return "now";
  if (min < 60) return min + " min";
  if (min < 24 * 60) {
    const hrs = Math.floor(min / 60);
    const rem = min % 60;
    const hourLabel = hrs === 1 ? "1 hr" : hrs + " hrs";
    return rem === 0 ? hourLabel : hourLabel + " " + rem + " min";
  }
  return new Date(start).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** ≤15 min → green aura; ≤5 min → faster hot beat. */
function upcomingUrgencyClass(iso, now = Date.now()) {
  const start = new Date(iso).getTime();
  if (!Number.isFinite(start)) return "";
  const min = Math.round((start - now) / 60000);
  if (min <= 5) return " imminent imminent-hot";
  if (min <= 15) return " imminent";
  return "";
}

function count(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  return x.toLocaleString();
}

function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  if (x >= 1) return x.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (x >= 0.01) return x.toFixed(4);
  return x.toFixed(6);
}

function card(raw, kind) {
  const item = decorateLane(raw);
  const href = safeHttpsUrl(item.href);
  if (!href) return el("span", "row dead", item.name || "Unavailable");
  const platform = String(item.platform || "youtube").toLowerCase();
  const a = el(
    "a",
    "row " +
      platform +
      (kind === "upcoming" ? " upcoming" + upcomingUrgencyClass(item.start) : "") +
      (kind === "live" ? " live" : ""),
  );
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const info = el("span", "info");
  info.append(el("span", "name", item.name));
  if (item.title) {
    const title = el("span", "title");
    const track = el("span", "title-track");
    track.append(el("span", "title-text", item.title));
    title.append(track);
    info.append(title);
  }
  const thumb = safeThumbUrl(item.thumb);
  if (thumb) {
    const img = el("img", "icon");
    img.width = 70;
    img.height = 70;
    img.alt = "";
    img.loading = "lazy";
    img.src = thumb;
    a.append(img, info);
  } else {
    const ph = el("span", "icon ph" + (platform === "reddit" || platform === "community" ? " " + platform : ""), (item.name || "?").slice(0, 1).toUpperCase());
    a.append(ph, info);
  }
  let meta = "";
  if (kind === "live") meta = count(item.viewers);
  else if (kind === "offline" && item.latest) meta = offlineAgo(item);
  else if (kind === "video" && item.published) meta = ago(item.published);
  else if (kind === "upcoming") meta = ahead(item.start);
  else if (item.badge) meta = String(item.badge);
  else if (platform === "community") meta = "Telegram";
  else if (platform === "reddit") meta = "Reddit";
  if (meta) a.append(el("span", "meta", meta));
  const lane = kind === "live" ? "live" : kind === "upcoming" ? "upcoming" : kind === "featured" ? "featured" : "";
  const bits = [item.name, item.title, lane, meta].filter(Boolean);
  a.setAttribute("aria-label", bits.join(" — "));
  return a;
}

function titleDelay(seed) {
  let hash = 0;
  const text = String(seed || "");
  for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  // Negative delay starts mid-cycle so titles don't snap in lockstep.
  return -((hash % 900) / 100);
}

function armTitleTickers(root) {
  if (!root) return;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  root.querySelectorAll(".title").forEach((title) => {
    const track = title.querySelector(".title-track");
    const text = title.querySelector(".title-text:not([data-clone])");
    if (!track || !text) return;
    if (reduce) {
      title.classList.remove("is-ticker");
      track.querySelectorAll(".title-text[data-clone='1']").forEach((node) => node.remove());
      track.style.animationDuration = "";
      track.style.animationDelay = "";
      return;
    }
    const overflow = text.scrollWidth - title.clientWidth > 4;
    if (!overflow) {
      title.classList.remove("is-ticker");
      track.querySelectorAll(".title-text[data-clone='1']").forEach((node) => node.remove());
      track.style.animationDuration = "";
      track.style.animationDelay = "";
      delete title.dataset.tickerSig;
      return;
    }
    const seconds = Math.max(10, Math.round(text.scrollWidth / 28));
    const sig = text.textContent + "|" + seconds + "|" + title.clientWidth;
    if (title.dataset.tickerSig === sig && title.classList.contains("is-ticker")) return;
    title.classList.remove("is-ticker");
    track.querySelectorAll(".title-text[data-clone='1']").forEach((node) => node.remove());
    const clone = text.cloneNode(true);
    clone.setAttribute("data-clone", "1");
    clone.setAttribute("aria-hidden", "true");
    track.append(clone);
    track.style.animationDuration = seconds + "s";
    track.style.animationDelay = titleDelay(text.textContent) + "s";
    title.dataset.tickerSig = sig;
    title.classList.add("is-ticker");
  });
}

function fill(id, rows, kind) {
  const box = document.getElementById(id);
  box.replaceChildren(...rows.map((row) => card(row, kind)));
  const note = box.previousElementSibling;
  if (note && note.classList.contains("note")) note.hidden = rows.length > 0;
  requestAnimationFrame(() => armTitleTickers(box));
}

/** Keep primary lanes visible; tuck empty secondary lanes so an empty sheet does not look broken. */
function setSectionVisible(sectionId, show) {
  const section = document.getElementById(sectionId);
  if (section) section.hidden = !show;
}

function setHeadingCount(sectionId, label, count) {
  const h2 = document.querySelector("#" + sectionId + " > h2, #" + sectionId + " summary > h2");
  if (!h2) return;
  h2.textContent = count > 0 ? label + " · " + count : label;
}

function syncGuideBars(feed) {
  const board = splitBoard(feed, Date.now());
  if (window.IHMBGuideBars && typeof window.IHMBGuideBars.setFeed === "function") {
    window.IHMBGuideBars.setFeed({
      live: board.live,
      upcoming: board.upcoming,
      offline: board.offline,
    });
  }
}

function feedBoardSig(feed) {
  if (!feed) return "";
  const { updated, ...rest } = feed;
  return JSON.stringify(rest);
}

function setCardMeta(card, text) {
  if (!card) return;
  let meta = card.querySelector(".meta");
  if (!text) {
    if (meta) meta.remove();
    const base = String(card.getAttribute("data-aria-base") || card.getAttribute("aria-label") || "").replace(/\s+·\s+.*$/, "");
    if (base) card.setAttribute("aria-label", base);
    return;
  }
  if (!meta) {
    meta = el("span", "meta", text);
    card.append(meta);
  } else {
    meta.textContent = text;
  }
  if (!card.getAttribute("data-aria-base")) {
    const cur = String(card.getAttribute("aria-label") || "");
    card.setAttribute("data-aria-base", cur.replace(/\s+·\s+.*$/, "") || cur);
  }
  const base = card.getAttribute("data-aria-base") || "";
  card.setAttribute("aria-label", base ? base + " · " + text : text);
}

/** Soft refresh: keep card DOM; refresh countdown / viewers / ago text in place. */
function refreshLaneMetas(live, upcoming, offlineAll, videos) {
  const ytOffline = (offlineAll || []).filter((row) => row.platform !== "twitch");
  const twitchOff = (offlineAll || []).filter((row) => row.platform === "twitch");
  const upBox = document.getElementById("upcoming");
  if (upBox) {
    const cards = [...upBox.querySelectorAll("a.row")];
    upcoming.forEach((item, i) => {
      const card = cards[i];
      if (!card) return;
      setCardMeta(card, ahead(item.start) || "");
      card.classList.remove("imminent", "imminent-hot");
      const urgency = upcomingUrgencyClass(item.start).trim();
      if (urgency) card.classList.add(...urgency.split(/\s+/));
    });
  }
  const liveBox = document.getElementById("live");
  if (liveBox) {
    const cards = [...liveBox.querySelectorAll("a.row")];
    live.forEach((item, i) => {
      const card = cards[i];
      if (!card) return;
      setCardMeta(card, count(item.viewers) || "");
    });
  }
  const offBox = document.getElementById("offline");
  if (offBox) {
    const cards = [...offBox.querySelectorAll("a.row")];
    ytOffline.forEach((item, i) => {
      const card = cards[i];
      if (!card) return;
      setCardMeta(card, item.latest ? offlineAgo(item) : "");
    });
  }
  const vidBox = document.getElementById("videos");
  if (vidBox) {
    const cards = [...vidBox.querySelectorAll("a.row")];
    (videos || []).forEach((item, i) => {
      const card = cards[i];
      if (!card) return;
      setCardMeta(card, item.published ? ago(item.published) : "");
    });
  }
  const twitchBox = document.getElementById("twitch");
  if (twitchBox) {
    const cards = [...twitchBox.querySelectorAll("a.row")];
    twitchOff.forEach((item, i) => {
      const card = cards[i];
      if (!card) return;
      setCardMeta(card, item.latest ? offlineAgo(item) : "");
    });
  }
}

function setFeedStatus(msg) {
  let node = document.getElementById("feed-status");
  if (!node) {
    const chrome = document.getElementById("lt-guide-bars");
    if (!chrome) return;
    node = document.createElement("p");
    node.id = "feed-status";
    node.className = "feed-status";
    node.setAttribute("role", "status");
    chrome.appendChild(node);
  }
  if (!msg) {
    node.hidden = true;
    node.textContent = "";
    return;
  }
  node.hidden = false;
  node.textContent = msg;
}

function alertsHref(feed) {
  const href = safeHttpsUrl(feed && feed.alerts);
  if (!href) return "";
  try {
    const url = new URL(href);
    if (url.username || url.password || url.port || url.search || url.hash) return "";
    const host = url.hostname.toLowerCase();
    if (host !== "t.me" && host !== "telegram.me") return "";
    if (!/^\/[A-Za-z0-9_]{5,32}\/?$/.test(url.pathname)) return "";
    return "https://t.me" + url.pathname.replace(/\/$/, "");
  } catch {
    return "";
  }
}

function syncLiveAlerts(feed) {
  const link = document.getElementById("live-alerts");
  if (!link) return;
  const href = alertsHref(feed);
  if (!href) {
    link.hidden = true;
    link.removeAttribute("href");
    return;
  }
  link.href = href;
  link.hidden = false;
}

function render(feed) {
  syncLiveAlerts(feed);
  const board = splitBoard(feed, Date.now());
  const live = board.live;
  const upcoming = board.upcoming;
  const onAirKeys = new Set();
  for (const row of live) {
    if (row && row.href) onAirKeys.add("href:" + row.href);
    if (Board && typeof Board.channelKey === "function") {
      const k = Board.channelKey(row);
      if (k) onAirKeys.add(k);
    }
    if (row && row.id) onAirKeys.add("yt:" + String(row.id).toLowerCase());
  }
  function hidesUnderLive(row) {
    if (!row) return false;
    if (row.href && onAirKeys.has("href:" + row.href)) return true;
    if (Board && typeof Board.channelKey === "function") {
      const k = Board.channelKey(row);
      if (k && onAirKeys.has(k)) return true;
    }
    const uc = String(row.href || row.channel || "").match(/\/channel\/(UC[\w-]{20,})/i);
    if (uc && onAirKeys.has("yt:" + uc[1].toLowerCase())) return true;
    return false;
  }
  // Do not re-list an on-air show under VIDEOS / FEATURED (href or channel identity).
  const videos = (feed.videos || []).filter((row) => !hidesUnderLive(row));
  const offlineAll = board.offline;
  const twitchOff = offlineAll.filter((row) => row.platform === "twitch");
  const offline = offlineAll.filter((row) => row.platform !== "twitch");

  const featured = (feed.featured || []).filter((row) => !hidesUnderLive(row));
  const tiktok = feed.tiktok || [];
  const telegram = feed.telegram || [];

  const boardSig = paintedBoardSig(board);
  const feedUnchanged = lastGoodFeed && feedBoardSig(lastGoodFeed) === feedBoardSig(feed);
  const lanesUnchanged = boardSig === lastPaintedBoardSig;
  // Soft path only when feed JSON and clock-driven lanes are both unchanged.
  if (feedUnchanged && lanesUnchanged) {
    refreshLaneMetas(live, upcoming, offlineAll, videos);
    syncGuideBars(feed);
    lastGoodFeed = feed;
    return;
  }

  fill("featured", featured, "featured");
  fill("live", live, "live");
  setSectionVisible("live-section", live.length > 0);
  const liveNote = document.querySelector("#live-section > .note");
  if (liveNote) {
    liveNote.hidden = live.length > 0;
    if (!live.length) {
      liveNote.textContent = upcoming.length
        ? "Nobody live right now — next show is below."
        : "Nobody live right now.";
    }
  }
  // Live Twitch stays in the LIVE hero only — TWITCH lane is offline directory (no duplicate cards).
  const twitchBox = document.getElementById("twitch");
  twitchBox.replaceChildren(...twitchOff.map((row) => card(row, "offline")));
  requestAnimationFrame(() => armTitleTickers(twitchBox));
  const twitchNote = twitchBox.previousElementSibling;
  if (twitchNote && twitchNote.classList.contains("note")) twitchNote.hidden = twitchOff.length > 0;
  fill("upcoming", upcoming, "upcoming");
  fill("videos", videos, "video");

  const communityRows = [...telegram, SOCIALS_ROW];
  const chats = document.getElementById("community-grid");
  if (chats) {
    chats.replaceChildren(...communityRows.map((row) => card(row, "offline")));
    requestAnimationFrame(() => armTitleTickers(chats));
  }
  fill("tiktok", tiktok, "offline");
  const reddit = feed.reddit && feed.reddit.length ? feed.reddit : REDDIT;
  fill("reddit", reddit, "offline");

  setSectionVisible("featured-section", featured.length > 0);
  setSectionVisible("video-section", videos.length > 0);
  setSectionVisible("twitch-section", twitchOff.length > 0);
  setSectionVisible("tiktok-section", tiktok.length > 0);
  setSectionVisible("community", communityRows.length > 0);
  setSectionVisible("reddit-section", reddit.length > 0);

  setHeadingCount("live-section", "LIVE", live.length);
  setHeadingCount("upcoming-section", "UPCOMING", upcoming.length);
  setHeadingCount("offline-section", "OFFLINE", offline.length);
  setHeadingCount("featured-section", "FEATURED", featured.length);
  setHeadingCount("video-section", "VIDEOS", videos.length);
  setHeadingCount("twitch-section", "TWITCH", twitchOff.length);
  setHeadingCount("tiktok-section", "TIKTOK", tiktok.length);
  setHeadingCount("community", "COMMUNITY", communityRows.length);
  setHeadingCount("reddit-section", "REDDIT", reddit.length);

  const box = document.getElementById("offline");
  const more = document.getElementById("show-more");
  const less = document.getElementById("show-less");
  function paint() {
    const slice = offlineOpen ? offline : offline.slice(0, FIRST_OFFLINE);
    box.replaceChildren(...slice.map((row) => card(row, "offline")));
    requestAnimationFrame(() => armTitleTickers(box));
    const note = box.previousElementSibling;
    if (note && note.classList.contains("note")) note.hidden = offline.length > 0;
    const leftover = Math.max(0, offline.length - FIRST_OFFLINE);
    const moreLabel = more.querySelector(".btn-label") || more;
    moreLabel.textContent = leftover ? "View more · " + leftover : "View more";
    more.hidden = offlineOpen || leftover === 0;
    less.hidden = !offlineOpen;
    more.setAttribute("aria-expanded", offlineOpen ? "true" : "false");
    less.setAttribute("aria-expanded", offlineOpen ? "true" : "false");
  }
  more.onclick = () => {
    offlineOpen = true;
    paint();
  };
  less.onclick = () => {
    offlineOpen = false;
    paint();
    document.getElementById("offline-section").scrollIntoView();
  };
  paint();

  lastGoodFeed = feed;
  lastPaintedBoardSig = boardSig;
  setFeedStatus("");
  syncGuideBars(feed);
}

function setRefreshBusy(busy) {
  refreshBusy = busy;
  const btn = document.getElementById("refresh-feed");
  if (!btn) return;
  btn.disabled = busy;
  const label = btn.querySelector(".btn-label") || btn;
  label.textContent = busy ? "Refreshing…" : "Refresh";
}

function feedAgeMs(feed) {
  const t = Date.parse((feed && feed.updated) || "");
  return Number.isFinite(t) ? Date.now() - t : Infinity;
}

/**
 * Failed fetch: drop LIVE only if this tab has not successfully applied a feed recently.
 * Prefer client lastGoodAt over frozen feed.updated (unchanged writes used to skip touching updated).
 */
function paintAfterFailedFetch() {
  if (!lastGoodFeed) return;
  const sinceGood = lastGoodAt ? Date.now() - lastGoodAt : feedAgeMs(lastGoodFeed);
  if (sinceGood <= FEED_STALE_MS) return;
  if (!(lastGoodFeed.live || []).length) return;
  render({ ...lastGoodFeed, live: [] });
}

async function loadFeed(manual) {
  const gen = ++feedLoadGen;
  if (manual) setRefreshBusy(true);
  try {
    // Revalidate via ETag/Last-Modified so unchanged polls return 304 (0 body bytes).
    const res = await fetch(FEED_URL, { cache: "no-cache" });
    if (gen !== feedLoadGen) return;
    if (!res.ok) {
      setFeedStatus("Couldn't refresh — showing the last good list");
      paintAfterFailedFetch();
      return;
    }
    const data = await res.json();
    if (gen !== feedLoadGen) return;
    lastGoodAt = Date.now();
    render(data);
  } catch {
    if (gen !== feedLoadGen) return;
    setFeedStatus("Couldn't refresh — showing the last good list");
    paintAfterFailedFetch();
  } finally {
    if (manual && gen === feedLoadGen) {
      setRefreshBusy(false);
      if (window.IHMBGuideBars && typeof window.IHMBGuideBars.refreshChrome === "function") {
        window.IHMBGuideBars.refreshChrome().catch(() => {});
      }
    }
  }
}

function countVisit() {
  try {
    if (sessionStorage.getItem("hex-tv-visit")) return;
    sessionStorage.setItem("hex-tv-visit", "1");
  } catch {
    return;
  }
  const hit = new Image();
  hit.referrerPolicy = "no-referrer";
  // site=guide keeps rows labeled if Sheet2 is ever migrated; still guide-local Apps Script.
  hit.src = GUIDE_COUNT_URL + "?site=guide&ts=" + Date.now();
}

countVisit();
// Do not paint bundled feed.js first — it can show stale LIVE until feed.json wins.
setFeedStatus("Loading the board…");
const refreshBtn = document.getElementById("refresh-feed");
if (refreshBtn) {
  refreshBtn.addEventListener("click", () => {
    if (refreshBusy) return;
    loadFeed(true);
  });
}
loadFeed().catch(() => {});

function tabVisible() {
  return document.visibilityState !== "hidden";
}

/** Drop overdue upcoming / refresh ago text even when feed.json fetch is slow or failing. */
function paintClock() {
  if (refreshBusy || !tabVisible() || !lastGoodFeed) return;
  render(lastGoodFeed);
}

function softRefresh() {
  if (refreshBusy || !tabVisible()) return;
  loadFeed().catch(() => {});
}

// Pause polling while the tab is hidden; catch up when the visitor returns.
setInterval(softRefresh, FEED_MS);
setInterval(paintClock, FEED_MS);
document.addEventListener("visibilitychange", () => {
  if (!tabVisible()) return;
  paintClock();
  softRefresh();
});

let titleResizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(titleResizeTimer);
  titleResizeTimer = setTimeout(() => armTitleTickers(document.getElementById("main")), 150);
});
