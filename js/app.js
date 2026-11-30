const FIRST_OFFLINE = 8;
const FEED_MS = 60 * 1000;
let offlineOpen = false;
const HEX_PAIR = "0xf1f4ee610b2babb05c635f726ef8b0c568c8dc65";

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function ago(iso) {
  if (!iso) return "offline";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 0) return "offline";
  const min = Math.round(ms / 60000);
  if (min < 60) return min + " min ago";
  const hrs = Math.round(min / 60);
  if (hrs < 48) return hrs + " hrs ago";
  const days = Math.round(hrs / 24);
  if (days < 60) return days + "d ago";
  const months = Math.round(days / 30);
  if (months < 24) return months + "mo ago";
  return Math.round(days / 365) + "y ago";
}

function ahead(iso) {
  const min = Math.round((new Date(iso).getTime() - Date.now()) / 60000);
  if (!Number.isFinite(min)) return "";
  if (min < 90) return Math.max(min, 0) + " min";
  return Math.round(min / 60) + " hrs";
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

function card(item, kind) {
  const a = el("a", "row " + (item.platform || "youtube") + (kind === "upcoming" ? " upcoming" : "") + (kind === "live" ? " live" : ""));
  a.href = item.href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  const info = el("span", "info");
  info.append(el("span", "name", item.name));
  if (item.title) info.append(el("span", "title", item.title));
  if (item.thumb) {
    const img = el("img", "icon");
    img.width = 70;
    img.height = 70;
    img.alt = "";
    img.loading = "lazy";
    img.src = item.thumb;
    a.append(img, info);
  } else {
    a.append(el("span", "icon ph", (item.name || "?").slice(0, 1).toUpperCase()), info);
  }
  let meta = "";
  if (kind === "live") meta = count(item.viewers);
  else if (kind === "offline" && item.latest) meta = ago(item.latest);
  else if (kind === "upcoming") meta = ahead(item.start);
  if (meta) a.append(el("span", "meta", meta));
  return a;
}

function fill(id, rows, kind) {
  const box = document.getElementById(id);
  box.replaceChildren(...rows.map((row) => card(row, kind)));
  const note = box.previousElementSibling;
  if (note && note.classList.contains("note")) note.hidden = rows.length > 0;
}

function render(feed) {
  const live = feed.live || [];
  const upcoming = feed.upcoming || [];
  const videos = feed.videos || [];
  const offlineAll = feed.offline || [];
  const twitchOff = offlineAll.filter((row) => row.platform === "twitch");
  const offline = offlineAll.filter((row) => row.platform !== "twitch");

  fill("featured", feed.featured || [], "featured");
  fill("spaces", feed.spaces || [], "space");
  fill("live", live, "live");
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
  if (chats) chats.replaceChildren(...(feed.telegram || []).map((row) => card(row, "offline")));
  fill("tiktok", feed.tiktok || [], "offline");
  fill("x", feed.x || [], "offline");

  const box = document.getElementById("offline");
  const more = document.getElementById("show-more");
  const less = document.getElementById("show-less");
  function paint() {
    const slice = offlineOpen ? offline : offline.slice(0, FIRST_OFFLINE);
    box.replaceChildren(...slice.map((row) => card(row, "offline")));
    const note = box.previousElementSibling;
    if (note && note.classList.contains("note")) note.hidden = offline.length > 0;
    more.hidden = offlineOpen || offline.length <= FIRST_OFFLINE;
    less.hidden = !offlineOpen;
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

  const when = feed.updated ? new Date(feed.updated).toLocaleString() : "unknown";
  const updated = document.getElementById("updated");
  const head = [
    "Updated " + when,
    (feed.youtube || 0) + " YouTube",
    feed.twitch ? feed.twitch + " Twitch" : "",
  ].filter(Boolean).join(" · ");
  const tail = [
    videos.length ? "videos from the last " + (feed.videoDays || 14) + " days" : "no uploads in that window",
    feed.missed ? feed.missed + " feeds missed" : "",
  ].filter(Boolean).join(" · ");
  updated.replaceChildren(document.createTextNode(head + " ·"), document.createElement("br"), document.createTextNode(tail));
  if (live.length) document.title = "HEX TV Guide · " + live.length + " live";
  else if (document.title.startsWith("HEX TV Guide ·")) document.title = "HEX TV Guide";
}

function renderPrice(usd, url) {
  const text = "HEX $" + money(usd);
  document.getElementById("price-num").textContent = text;
  if (url) document.getElementById("price").href = url;
  if (!document.title.startsWith("HEX TV Guide ·")) document.title = "HEX TV Guide $" + money(usd);
}

async function loadPrice() {
  try {
    const res = await fetch("https://api.dexscreener.com/latest/dex/pairs/pulsechain/" + HEX_PAIR);
    if (!res.ok) return;
    const json = await res.json();
    const pair = json?.pair ?? json?.pairs?.[0];
    if (pair?.priceUsd) renderPrice(pair.priceUsd, pair.url);
  } catch {
    /* price is extra; the guide still stands */
  }
}

async function loadFeed() {
  const res = await fetch("data/feed.json?ts=" + Date.now(), { cache: "no-store" });
  if (!res.ok) return;
  render(await res.json());
}

loadPrice();
try {
  if (window.HEX_TV) render(window.HEX_TV);
  else document.getElementById("updated").textContent = "Couldn't read the list.";
} catch {
  document.getElementById("updated").textContent = "Couldn't read the list.";
}
loadFeed().catch(() => {});
setInterval(() => {
  loadFeed().catch(() => {});
}, FEED_MS);
