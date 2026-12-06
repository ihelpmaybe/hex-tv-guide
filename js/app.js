const FIRST_OFFLINE = 12;
const FEED_MS = 60 * 1000;
/** Community subs — same set as hub socials Reddit group. */
const REDDIT = [
  { name: "r/Pulsechain", href: "https://www.reddit.com/r/Pulsechain/", platform: "reddit" },
  { name: "r/HEXcrypto", href: "https://www.reddit.com/r/HEXcrypto/", platform: "reddit" },
  { name: "r/pulseX", href: "https://www.reddit.com/r/pulseX/", platform: "reddit" },
  { name: "r/PulsechainAltcoins", href: "https://www.reddit.com/r/PulsechainAltcoins/", platform: "reddit" },
];
/** Guide-local visit pixel → this spreadsheet's Sheet2 only (not a shared product sheet). */
const GUIDE_COUNT_URL =
  "https://script.google.com/macros/s/AKfycbwSS6alY-CPq0jURZY6ktjB2PLqn9rfG3qwEbwdtU8GX1Ld5nk1FXBhZ2-JltZvA0KKJQ/exec";
let offlineOpen = false;
let lastGoodFeed = null;
let refreshBusy = false;
const QUOTES = [
  { label: "$PLS", tone: "pls", pair: "0xE56043671df55dE5CDf8459710433C10324DE0aE" },
  { label: "$HEX", tone: "hex", pair: "0xf1f4ee610b2babb05c635f726ef8b0c568c8dc65" },
  { label: "$PLSX", tone: "plsx", pair: "0x1b45b9148791d3a104184Cd5DFE5CE57193a3ee9" },
  { label: "$PRVX", tone: "prvx", pair: "0x7f681a5aD615238357bA148C281E2EAEfd2dE55A" },
];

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

function count(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  return x.toLocaleString();
}

function quoteMoney(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  if (x >= 1) return x.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (x >= 0.01) return x.toFixed(4);
  if (x >= 0.0001) return x.toFixed(6);
  return x.toFixed(8);
}

function money(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return "";
  if (x >= 1) return x.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (x >= 0.01) return x.toFixed(4);
  return x.toFixed(6);
}

function card(item, kind) {
  const href = safeHttpsUrl(item.href);
  if (!href) return el("span", "row dead", item.name || "Unavailable");
  const a = el("a", "row " + (item.platform || "youtube") + (kind === "upcoming" ? " upcoming" : "") + (kind === "live" ? " live" : ""));
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const info = el("span", "info");
  info.append(el("span", "name", item.name));
  if (item.title) info.append(el("span", "title", item.title));
  const thumb = safeHttpsUrl(item.thumb);
  if (thumb) {
    const img = el("img", "icon");
    img.width = 70;
    img.height = 70;
    img.alt = "";
    img.loading = "lazy";
    img.src = thumb;
    a.append(img, info);
  } else {
    a.append(el("span", "icon ph", (item.name || "?").slice(0, 1).toUpperCase()), info);
  }
  let meta = "";
  if (kind === "live") meta = count(item.viewers);
  else if (kind === "offline" && item.latest) meta = ago(item.latest);
  else if (kind === "upcoming") meta = ahead(item.start);
  if (meta) a.append(el("span", "meta", meta));
  const lane = kind === "live" ? "live" : kind === "upcoming" ? "upcoming" : kind === "featured" ? "featured" : "";
  const bits = [item.name, item.title, lane, meta].filter(Boolean);
  a.setAttribute("aria-label", bits.join(" — "));
  return a;
}

function fill(id, rows, kind) {
  const box = document.getElementById(id);
  box.replaceChildren(...rows.map((row) => card(row, kind)));
  const note = box.previousElementSibling;
  if (note && note.classList.contains("note")) note.hidden = rows.length > 0;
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

function paintTicker(feed, liveCount) {
  const bar = document.getElementById("ticker");
  const track = document.getElementById("ticker-track");
  if (!bar || !track) return;
  // While someone is LIVE, keep the job above the fold — hide the offline crawl.
  if (liveCount > 0) {
    bar.hidden = true;
    track.replaceChildren();
    return;
  }
  const items = (feed.offline || [])
    .filter((row) => row.platform !== "twitch" && safeHttpsUrl(row.href))
    .map((row) => ({ mark: "", row: { ...row, href: safeHttpsUrl(row.href) } }));
  if (!items.length) {
    bar.hidden = true;
    track.replaceChildren();
    return;
  }
  bar.hidden = false;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shown = reduce ? items : items.concat(items);
  track.replaceChildren(...shown.map((item, index) => {
    const link = el("a", "tick");
    link.href = item.row.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    if (item.mark) link.append(el("b", "", item.mark));
    const text = item.row.title ? item.row.name + " — " + item.row.title : item.row.name;
    link.append(document.createTextNode((item.mark ? " " : "") + text));
    if (index >= items.length) {
      link.setAttribute("aria-hidden", "true");
      link.tabIndex = -1;
    }
    return link;
  }));
  track.style.animationDuration = Math.max(28, items.length * 6) + "s";
}

function splitBoard(feed, now) {
  const onAirMs = 12 * 60 * 60 * 1000;
  const live = [...(feed.live || [])];
  const seen = new Set(live.map((row) => row.href));
  const upcoming = [];
  for (const item of feed.upcoming || []) {
    const start = new Date(item.start).getTime();
    const due = Number.isFinite(start) && start <= now && now - start <= onAirMs;
    if (due && !seen.has(item.href)) {
      live.push(item);
      seen.add(item.href);
    } else if (!Number.isFinite(start) || start > now) upcoming.push(item);
  }
  const onAirChannels = new Set(live.map((row) => row.channel).filter(Boolean));
  const onAirNames = new Set(live.filter((row) => row.platform !== "twitch" && !row.channel).map((row) => row.name));
  const offline = (feed.offline || []).filter((row) => {
    if (row.platform === "twitch") return true;
    if (row.href && onAirChannels.has(row.href)) return false;
    return !onAirNames.has(row.name);
  });
  return { live, upcoming, offline };
}

function render(feed) {
  const board = splitBoard(feed, Date.now());
  const live = board.live;
  const upcoming = board.upcoming;
  const videos = feed.videos || [];
  const offlineAll = board.offline;
  const twitchOff = offlineAll.filter((row) => row.platform === "twitch");
  const offline = offlineAll.filter((row) => row.platform !== "twitch");

  const featured = feed.featured || [];
  const tiktok = feed.tiktok || [];
  const telegram = feed.telegram || [];

  fill("featured", featured, "featured");
  fill("live", live, "live");
  const liveNote = document.querySelector("#live-section > .note");
  if (liveNote && !live.length) {
    liveNote.textContent = upcoming.length
      ? "Nobody live right now — next show is below."
      : "Nobody live right now.";
  }
  const twitchLive = live.filter((row) => row.platform === "twitch");
  const twitchBox = document.getElementById("twitch");
  twitchBox.replaceChildren(
    ...twitchLive.map((row) => card(row, "live")),
    ...twitchOff.map((row) => card(row, "offline")),
  );
  const twitchNote = twitchBox.previousElementSibling;
  if (twitchNote && twitchNote.classList.contains("note")) twitchNote.hidden = twitchLive.length + twitchOff.length > 0;
  fill("upcoming", upcoming, "upcoming");
  fill("videos", videos, "video");

  const chats = document.getElementById("community-grid");
  if (chats) chats.replaceChildren(...telegram.map((row) => card(row, "offline")));
  fill("tiktok", tiktok, "offline");
  const reddit = feed.reddit && feed.reddit.length ? feed.reddit : REDDIT;
  fill("reddit", reddit, "offline");

  setSectionVisible("featured-section", featured.length > 0);
  setSectionVisible("video-section", videos.length > 0);
  setSectionVisible("twitch-section", twitchLive.length + twitchOff.length > 0);
  setSectionVisible("tiktok-section", tiktok.length > 0);
  setSectionVisible("community", telegram.length > 0);
  setSectionVisible("reddit-section", reddit.length > 0);

  setHeadingCount("live-section", "LIVE", live.length);
  setHeadingCount("upcoming-section", "UPCOMING", upcoming.length);
  setHeadingCount("offline-section", "OFFLINE", offline.length);
  setHeadingCount("featured-section", "FEATURED", featured.length);
  setHeadingCount("video-section", "VIDEOS", videos.length);
  setHeadingCount("twitch-section", "TWITCH", twitchLive.length + twitchOff.length);
  setHeadingCount("tiktok-section", "TIKTOK", tiktok.length);
  setHeadingCount("community", "COMMUNITY", telegram.length);
  setHeadingCount("reddit-section", "REDDIT", reddit.length);

  const box = document.getElementById("offline");
  const more = document.getElementById("show-more");
  const less = document.getElementById("show-less");
  function paint() {
    const slice = offlineOpen ? offline : offline.slice(0, FIRST_OFFLINE);
    box.replaceChildren(...slice.map((row) => card(row, "offline")));
    const note = box.previousElementSibling;
    if (note && note.classList.contains("note")) note.hidden = offline.length > 0;
    const leftover = Math.max(0, offline.length - FIRST_OFFLINE);
    more.textContent = leftover ? "View more · " + leftover : "View more";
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
  const when = feed.updated ? new Date(feed.updated).toLocaleString() : "unknown";
  const emptyBoard =
    !live.length && !upcoming.length && !offline.length && !videos.length && !featured.length;
  const status = emptyBoard
    ? ["Updated " + when, "Channel list starts empty", "Suggest a channel in the footer"].join(" · ")
    : [
        "Updated " + when,
        (feed.youtube || 0) + " YouTube",
        feed.twitch ? feed.twitch + " Twitch" : "",
        videos.length ? "videos · last " + (feed.videoDays || 14) + " days" : "no recent uploads",
        feed.missed ? feed.missed + " feeds missed" : "",
      ].filter(Boolean).join(" · ");
  paintMeta(status);
  paintTicker({ offline: board.offline }, live.length);
}

function paintMeta(text) {
  const line = document.getElementById("meta-line");
  if (line) line.textContent = text;
}

function setRefreshBusy(busy) {
  refreshBusy = busy;
  const btn = document.getElementById("refresh-feed");
  if (!btn) return;
  btn.disabled = busy;
  btn.textContent = busy ? "Refreshing…" : "Refresh";
}

function quoteLink(row, hidden) {
  const link = el("a", "tick");
  link.href = row.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.append(el("b", "sym " + row.tone, row.label));
  link.append(document.createTextNode(" $" + quoteMoney(row.usd)));
  if (hidden) {
    link.setAttribute("aria-hidden", "true");
    link.tabIndex = -1;
  }
  return link;
}

function paintPrices(rows) {
  const track = document.getElementById("price-track");
  if (!track) return;
  if (!rows.length) {
    track.replaceChildren(el("span", "tick muted", "Prices unavailable"));
    return;
  }
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const half = [];
  const copies = reduce ? 1 : 4;
  for (let i = 0; i < copies; i++) {
    for (const row of rows) half.push(quoteLink(row, i > 0));
  }
  const rest = reduce ? [] : half.map((node) => {
    const copy = node.cloneNode(true);
    copy.setAttribute("aria-hidden", "true");
    copy.tabIndex = -1;
    return copy;
  });
  track.replaceChildren(...half, ...rest);
}

async function loadPrices() {
  try {
    const rows = (await Promise.all(QUOTES.map(async (quote) => {
      const res = await fetch("https://api.dexscreener.com/latest/dex/pairs/pulsechain/" + quote.pair);
      if (!res.ok) return null;
      const json = await res.json();
      const pair = json?.pair ?? json?.pairs?.[0];
      if (!pair?.priceUsd) return null;
      const fallback = "https://dexscreener.com/pulsechain/" + quote.pair;
      const url = safeHttpsUrl(pair.url) || fallback;
      return { label: quote.label, tone: quote.tone, usd: pair.priceUsd, url };
    }))).filter(Boolean);
    paintPrices(rows);
  } catch {
    paintPrices([]);
  }
}

async function loadFeed(manual) {
  if (manual) setRefreshBusy(true);
  try {
    const res = await fetch("data/feed.json?ts=" + Date.now(), { cache: "no-store" });
    if (!res.ok) {
      paintMeta(
        lastGoodFeed
          ? "Couldn't refresh — showing the last good list. Try Refresh."
          : "Couldn't load the list. Try Refresh.",
      );
      return;
    }
    render(await res.json());
  } catch {
    paintMeta(
      lastGoodFeed
        ? "Couldn't refresh — showing the last good list. Try Refresh."
        : "Couldn't load the list. Try Refresh.",
    );
  } finally {
    if (manual) setRefreshBusy(false);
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
loadPrices();
try {
  if (window.HEX_TV) render(window.HEX_TV);
  else paintMeta("Couldn't read the list. Try Refresh.");
} catch {
  paintMeta("Couldn't read the list. Try Refresh.");
}
const refreshBtn = document.getElementById("refresh-feed");
if (refreshBtn) {
  refreshBtn.addEventListener("click", () => {
    if (refreshBusy) return;
    loadFeed(true);
  });
}
loadFeed().catch(() => {});
setInterval(() => {
  if (refreshBusy) return;
  loadFeed().catch(() => {});
}, FEED_MS);
