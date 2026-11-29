const SHEET_ID = "1cye_PUjUmvki5-V7wlj7Z66XpYA6RaBdFjyHIxZlrhY";
const SHEET_TZ = "America/Denver";
const LIVE_MS = 3 * 60 * 60 * 1000;

function wallToInstant(y, monthIndex, d, h, min, s, timeZone) {
  const guess = Date.UTC(y, monthIndex, d, h, min, s);
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(new Date(guess))
      .map((part) => [part.type, part.value]),
  );
  let hour = +parts.hour;
  if (hour === 24) hour = 0;
  const asWall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, hour, +parts.minute, +parts.second);
  return new Date(guess - (asWall - guess));
}

function parseWhen(value) {
  if (value == null || value === "") return null;
  if (typeof value === "string") {
    const match = /^Date\((\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+))?\)$/.exec(value.trim());
    if (match) {
      return wallToInstant(+match[1], +match[2], +match[3], +(match[4] || 0), +(match[5] || 0), +(match[6] || 0), SHEET_TZ);
    }
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed);
  }
  return null;
}

function youtubeChannel(raw) {
  let url;
  try {
    url = new URL(String(raw).trim());
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (host !== "youtube.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const head = (parts[0] || "").toLowerCase();
  if (!head || ["watch", "shorts", "playlist", "live", "embed", "feed", "results", "premium", "account", "gaming"].includes(head)) {
    return null;
  }
  if (head === "channel" && /^UC[\w-]{20,}$/.test(parts[1] || "")) {
    const id = parts[1];
    return { name: id, href: "https://www.youtube.com/channel/" + id + "/live", key: id };
  }
  if (parts[0].startsWith("@") && parts[0].length > 1) {
    const handle = parts[0];
    return { name: handle, href: "https://www.youtube.com/" + handle + "/live", key: handle.toLowerCase() };
  }
  if ((head === "c" || head === "user") && parts[1]) {
    const slug = parts[1];
    return {
      name: decodeURIComponent(slug),
      href: "https://www.youtube.com/" + head + "/" + slug + "/live",
      key: head + "/" + slug.toLowerCase(),
    };
  }
  if (parts.length === 1) {
    const slug = parts[0];
    return {
      name: decodeURIComponent(slug),
      href: "https://www.youtube.com/" + slug + "/live",
      key: slug.toLowerCase(),
    };
  }
  return null;
}

function cellValue(cell) {
  if (!cell || cell.v == null) return "";
  return cell.v;
}

function headerColumns(rows) {
  const list = rows || [];
  for (let i = 0; i < Math.min(list.length, 5); i++) {
    const cells = list[i] && list[i].c;
    if (!cells) continue;
    let link = -1;
    let time = -1;
    let name = -1;
    cells.forEach((cell, index) => {
      const text = String(cellValue(cell)).trim().toLowerCase();
      if (text === "youtube channel link") link = index;
      if (text === "start time") time = index;
      if (text === "channel name" || text === "name" || text === "title") name = index;
    });
    if (link >= 0) return { headerRow: i, link, time, name };
  }
  return { headerRow: -1, link: 0, time: 1, name: -1 };
}

function classifyRows(rows, now) {
  const columns = headerColumns(rows);
  const byKey = new Map();
  (rows || []).forEach((row, index) => {
    if (index === columns.headerRow) return;
    const cells = row && row.c;
    if (!cells) return;
    const link = String(cellValue(cells[columns.link])).trim();
    if (!link) return;
    const channel = youtubeChannel(link);
    if (!channel) return;
    const start = columns.time >= 0 ? parseWhen(cellValue(cells[columns.time])) : null;
    const typedName = columns.name >= 0 ? String(cellValue(cells[columns.name])).trim() : "";
    byKey.set(channel.key, {
      name: typedName || channel.name,
      href: channel.href,
      platform: "youtube",
      start: start ? start.toISOString() : "",
    });
  });

  const live = [];
  const upcoming = [];
  const offline = [];
  for (const item of byKey.values()) {
    if (!item.start) {
      offline.push(item);
      continue;
    }
    const startMs = new Date(item.start).getTime();
    if (startMs > now) upcoming.push(item);
    else if (now - startMs <= LIVE_MS) live.push(item);
    else offline.push(item);
  }
  live.sort((a, b) => new Date(b.start) - new Date(a.start));
  upcoming.sort((a, b) => new Date(a.start) - new Date(b.start));
  offline.sort((a, b) => a.name.localeCompare(b.name));
  return { live, upcoming, offline, count: byKey.size };
}

function feedFromSheet(response, now) {
  if (!response || response.status !== "ok") throw new Error("sheet");
  const buckets = classifyRows(response.table && response.table.rows, now);
  return {
    sheet: true,
    updated: new Date(now).toISOString(),
    youtube: buckets.count,
    twitch: 0,
    live: buckets.live,
    upcoming: buckets.upcoming,
    videos: [],
    offline: buckets.offline,
  };
}

function loadSheet(onOk, onErr) {
  let settled = false;
  function finish(fn) {
    if (settled) return;
    settled = true;
    fn();
  }
  const timer = setTimeout(() => finish(onErr), 12000);
  window.handleSheet = function handleSheet(response) {
    clearTimeout(timer);
    try {
      const feed = feedFromSheet(response, Date.now());
      finish(() => onOk(feed));
    } catch {
      finish(onErr);
    }
  };
  const script = document.createElement("script");
  script.src = "https://docs.google.com/spreadsheets/d/" + SHEET_ID + "/gviz/tq?tqx=out:json%3BresponseHandler:handleSheet";
  script.onerror = () => {
    clearTimeout(timer);
    finish(onErr);
  };
  document.head.appendChild(script);
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { classifyRows, youtubeChannel, parseWhen, feedFromSheet, wallToInstant, SHEET_TZ };
}
