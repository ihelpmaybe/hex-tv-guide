const FIRST_OFFLINE = 12;
const FEED_MS = 60 * 1000;
const PRICE_MS = 5 * 60 * 1000;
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
  else if (kind === "offline" && item.latest) meta = ago(item.latest);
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

function paintTicker(board) {
  const bar = document.getElementById("ticker");
  const track = document.getElementById("ticker-track");
  if (!bar || !track) return;
  const liveItems = (board.live || [])
    .filter((row) => safeHttpsUrl(row.href))
    .map((row) => ({ mark: "LIVE", row: { ...row, href: safeHttpsUrl(row.href) } }));
  const offlineItems = (board.offline || [])
    .filter((row) => row.platform !== "twitch" && safeHttpsUrl(row.href))
    .map((row) => ({ mark: "", row: { ...row, href: safeHttpsUrl(row.href) } }));
  // Keep both crawls: LIVE first when someone is on air, then the offline channel crawl.
  const items = liveItems.concat(offlineItems);
  if (!items.length) {
    bar.hidden = true;
    track.replaceChildren();
    delete track.dataset.sig;
    return;
  }
  const sig = items
    .map((item) => [item.mark, item.row.href, item.row.name, item.row.title || ""].join("\t"))
    .join("\n");
  // Rebuilding the track restarts CSS animation — skip when the crawl is unchanged.
  if (track.dataset.sig === sig && !bar.hidden) return;
  track.dataset.sig = sig;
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

function feedBoardSig(feed) {
  if (!feed) return "";
  const { updated, ...rest } = feed;
  return JSON.stringify(rest);
}

/** Soft refresh: keep card DOM (and its crawls) when only the clock moved. */
function refreshUpcomingTimers(upcoming) {
  const box = document.getElementById("upcoming");
  if (!box) return;
  const cards = [...box.querySelectorAll("a.row")];
  upcoming.forEach((item, i) => {
    const card = cards[i];
    if (!card) return;
    const meta = card.querySelector(".meta");
    if (meta) meta.textContent = ahead(item.start) || "";
    card.classList.remove("imminent", "imminent-hot");
    const urgency = upcomingUrgencyClass(item.start).trim();
    if (urgency) card.classList.add(...urgency.split(/\s+/));
  });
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

  const unchanged = lastGoodFeed && feedBoardSig(lastGoodFeed) === feedBoardSig(feed);
  if (unchanged) {
    refreshUpcomingTimers(upcoming);
    paintTicker(board);
    const when = new Date(feed.updated || Date.now()).toLocaleString();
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
    paintStatus(status);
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
  const twitchLive = live.filter((row) => row.platform === "twitch");
  const twitchBox = document.getElementById("twitch");
  twitchBox.replaceChildren(
    ...twitchLive.map((row) => card(row, "live")),
    ...twitchOff.map((row) => card(row, "offline")),
  );
  requestAnimationFrame(() => armTitleTickers(twitchBox));
  const twitchNote = twitchBox.previousElementSibling;
  if (twitchNote && twitchNote.classList.contains("note")) twitchNote.hidden = twitchLive.length + twitchOff.length > 0;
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
  setSectionVisible("twitch-section", twitchLive.length + twitchOff.length > 0);
  setSectionVisible("tiktok-section", tiktok.length > 0);
  setSectionVisible("community", communityRows.length > 0);
  setSectionVisible("reddit-section", reddit.length > 0);

  setHeadingCount("live-section", "LIVE", live.length);
  setHeadingCount("upcoming-section", "UPCOMING", upcoming.length);
  setHeadingCount("offline-section", "OFFLINE", offline.length);
  setHeadingCount("featured-section", "FEATURED", featured.length);
  setHeadingCount("video-section", "VIDEOS", videos.length);
  setHeadingCount("twitch-section", "TWITCH", twitchLive.length + twitchOff.length);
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
  paintStatus(status);
  paintTicker(board);
}

function paintStatus(text) {
  const track = document.getElementById("status-track");
  if (!track) return;
  // Ignore the rotating "Updated …" clock so soft refresh does not restart the crawl.
  const stable = String(text || "").replace(/^Updated [^·]+·\s*/, "");
  if (track.dataset.sig === stable && track.childElementCount) {
    track.querySelectorAll(".tick").forEach((node) => {
      node.textContent = text;
    });
    return;
  }
  track.dataset.sig = stable;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const copies = reduce ? 1 : 4;
  const half = [];
  for (let i = 0; i < copies; i++) {
    const node = el("span", "tick", text);
    if (i > 0) {
      node.setAttribute("aria-hidden", "true");
      node.tabIndex = -1;
    }
    half.push(node);
  }
  const rest = reduce
    ? []
    : half.map((node) => {
        const copy = node.cloneNode(true);
        copy.setAttribute("aria-hidden", "true");
        copy.tabIndex = -1;
        return copy;
      });
  track.replaceChildren(...half, ...rest);
}

function paintMeta(text) {
  paintStatus(text);
}

function setRefreshBusy(busy) {
  refreshBusy = busy;
  const btn = document.getElementById("refresh-feed");
  if (!btn) return;
  btn.disabled = busy;
  const label = btn.querySelector(".btn-label") || btn;
  label.textContent = busy ? "Refreshing…" : "Refresh";
}

function quoteLink(row, hidden) {
  const link = el("a", "tick");
  link.href = row.url;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.append(el("b", "sym " + row.tone, row.label));
  link.append(document.createTextNode(" "));
  const dir = row.dir === "up" || row.dir === "down" ? row.dir : "flat";
  link.append(el("span", "px " + dir, "$" + quoteMoney(row.usd)));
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
    delete track.dataset.sig;
    return;
  }
  const sig = rows.map((row) => [row.label, row.usd, row.dir, row.url].join("\t")).join("\n");
  if (track.dataset.sig === sig) return;
  track.dataset.sig = sig;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const half = [];
  const copies = reduce ? 1 : 4;
  for (let i = 0; i < copies; i++) {
    for (const row of rows) half.push(quoteLink(row, i > 0));
  }
  const rest = reduce
    ? []
    : half.map((node) => {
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
      const change = Number(pair.priceChange?.h24);
      const dir = Number.isFinite(change) ? (change > 0 ? "up" : change < 0 ? "down" : "flat") : "flat";
      return { label: quote.label, tone: quote.tone, usd: pair.priceUsd, url, dir, change };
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

function tabVisible() {
  return document.visibilityState !== "hidden";
}

function softRefresh() {
  if (refreshBusy || !tabVisible()) return;
  loadFeed().catch(() => {});
}

function softPrices() {
  if (!tabVisible()) return;
  loadPrices().catch(() => {});
}

// Pause polling while the tab is hidden; catch up when he comes back.
setInterval(softRefresh, FEED_MS);
setInterval(softPrices, PRICE_MS);
document.addEventListener("visibilitychange", () => {
  if (!tabVisible()) return;
  softRefresh();
  softPrices();
});

let titleResizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(titleResizeTimer);
  titleResizeTimer = setTimeout(() => armTitleTickers(document.getElementById("main")), 150);
});
