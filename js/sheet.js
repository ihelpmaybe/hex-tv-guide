const SHEET_ID = "1cye_PUjUmvki5-V7wlj7Z66XpYA6RaBdFjyHIxZlrhY";
const TAB_NAMES = ["YouTube", "Twitch", "Telegram", "TikTok", "X", "Featured", "Spaces"];
const SHEET_TZ = "America/Denver";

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

function withScheme(raw, hosts) {
  let text = String(raw == null ? "" : raw).trim();
  if (!text || /^[a-z][a-z0-9+.-]*:/i.test(text)) return text;
  const host = text.split("/")[0].replace(/^www\./i, "").replace(/^m\./i, "").toLowerCase();
  return hosts.includes(host) ? "https://" + text : text;
}

function youtubeChannel(raw) {
  let url;
  try {
    url = new URL(withScheme(raw, ["youtube.com"]));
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

function twitchChannel(raw) {
  let url;
  try {
    url = new URL(withScheme(raw, ["twitch.tv"]));
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (host !== "twitch.tv") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 1) return null;
  const login = parts[0] || "";
  const blocked = ["directory", "downloads", "settings", "search", "subscriptions", "inventory", "wallet", "jobs", "p", "videos", "clip", "clips"];
  if (!/^[A-Za-z0-9_]{2,25}$/.test(login) || blocked.includes(login.toLowerCase())) return null;
  return {
    name: login,
    href: "https://www.twitch.tv/" + login,
    key: login.toLowerCase(),
    platform: "twitch",
  };
}

function telegramLink(raw) {
  let text = String(raw).trim();
  if (/^(t\.me|telegram\.me|telegram\.dog)\//i.test(text)) text = "https://" + text;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "");
  if (host !== "t.me" && host !== "telegram.me" && host !== "telegram.dog") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const head = parts[0] || "";
  const blocked = ["share", "addstickers", "iv", "proxy", "socks", "setlanguage", "login", "boost"];
  if (!head || blocked.includes(head.toLowerCase())) return null;
  let key = "";
  let href = "";
  if (head.toLowerCase() === "joinchat" && parts[1]) {
    key = "joinchat/" + parts[1];
    href = "https://t.me/joinchat/" + parts[1];
  } else if (head.startsWith("+") && head.length > 1) {
    key = head;
    href = "https://t.me/" + head;
  } else if (head.toLowerCase() === "s" && parts[1] && /^[A-Za-z0-9_]{3,32}$/.test(parts[1])) {
    key = parts[1].toLowerCase();
    href = "https://t.me/" + parts[1];
  } else if (/^[A-Za-z0-9_]{3,32}$/.test(head)) {
    key = head.toLowerCase();
    href = "https://t.me/" + head;
  } else {
    return null;
  }
  return { name: key, href, key, platform: "telegram" };
}

function tiktokLink(raw) {
  let text = String(raw).trim();
  if (/^@[\w.]{2,24}$/.test(text)) text = "https://www.tiktok.com/" + text;
  else if (/^(www\.|m\.)?tiktok\.com\//i.test(text)) text = "https://" + text;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (host !== "tiktok.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const head = parts[0] || "";
  if (!head.startsWith("@")) return null;
  const handle = head.slice(1);
  if (!/^[\w.]{2,24}$/.test(handle)) return null;
  if (parts.length === 1 || parts[1] === "live") {
    return {
      name: handle,
      href: "https://www.tiktok.com/@" + handle,
      key: handle.toLowerCase(),
      platform: "tiktok",
    };
  }
  if (parts[1] === "video" && parts[2] && /^\d{6,}$/.test(parts[2])) {
    return {
      name: handle,
      href: "https://www.tiktok.com/@" + handle + "/video/" + parts[2],
      key: "video/" + parts[2],
      platform: "tiktok",
    };
  }
  return null;
}

function xLink(raw) {
  let text = String(raw == null ? "" : raw).trim();
  if (!text) return null;
  if (/^@[A-Za-z0-9_]{1,15}$/.test(text)) text = "https://x.com/" + text.slice(1);
  else if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    const host = text.split("/")[0].replace(/^www\./i, "").replace(/^mobile\./i, "").replace(/^m\./i, "").toLowerCase();
    if (host === "x.com" || host === "twitter.com") text = "https://" + text;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/^mobile\./, "").replace(/^m\./, "");
  if (host !== "x.com" && host !== "twitter.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const handle = parts[0] || "";
  const blocked = ["i", "home", "explore", "search", "settings", "intent", "share", "compose", "messages", "notifications", "login", "signup", "tos", "privacy", "jobs", "hashtag", "account"];
  if (!/^[A-Za-z0-9_]{1,15}$/.test(handle) || blocked.includes(handle.toLowerCase())) return null;
  if (parts.length === 1) {
    return {
      name: handle,
      href: "https://x.com/" + handle,
      key: handle.toLowerCase(),
      platform: "x",
    };
  }
  if (parts[1] === "status" && parts[2] && /^\d{6,}$/.test(parts[2])) {
    return {
      name: handle,
      href: "https://x.com/" + handle + "/status/" + parts[2],
      key: "status/" + parts[2],
      platform: "x",
    };
  }
  return null;
}

function featuredLink(raw) {
  let text = String(raw == null ? "" : raw).trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    const host = text.split("/")[0].replace(/^www\./i, "").toLowerCase();
    if (["youtube.com", "youtu.be", "twitch.tv", "clips.twitch.tv", "tiktok.com", "t.me"].includes(host)) text = "https://" + text;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  return {
    name: url.hostname.replace(/^www\./, ""),
    href: url.href,
    key: url.href,
    platform: "featured",
  };
}

function spaceLink(raw) {
  let text = String(raw == null ? "" : raw).trim();
  if (!text) return null;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(text)) {
    const host = text.split("/")[0].replace(/^www\./i, "").replace(/^mobile\./i, "").replace(/^m\./i, "").toLowerCase();
    if (host === "x.com" || host === "twitter.com") text = "https://" + text;
  }
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, "").replace(/^mobile\./, "").replace(/^m\./, "");
  if (host !== "x.com" && host !== "twitter.com") return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const id = parts[2] || "";
  if (parts[0] !== "i" || parts[1] !== "spaces" || !/^[A-Za-z0-9]{8,30}$/.test(id)) return null;
  return {
    name: "Space",
    href: "https://x.com/i/spaces/" + id,
    key: id,
    platform: "space",
  };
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
    let twitch = -1;
    let telegram = -1;
    let tiktok = -1;
    let x = -1;
    let featured = -1;
    let space = -1;
    let time = -1;
    let name = -1;
    cells.forEach((cell, index) => {
      const text = String(cellValue(cell)).trim().toLowerCase();
      if (text === "youtube channel link") link = index;
      if (text === "twitch channel link" || text === "twitch link") twitch = index;
      if (text === "telegram link" || text === "telegram channel link") telegram = index;
      if (text === "tiktok link" || text === "tiktok channel link") tiktok = index;
      if (text === "x link" || text === "twitter link" || text === "x channel link" || text === "twitter channel link") x = index;
      if (text === "featured link" || text === "content link") featured = index;
      if (text === "space link" || text === "spaces link" || text === "twitter space link" || text === "x space link") space = index;
      if (text === "start time") time = index;
      if (text === "channel name" || text === "name" || text === "title") name = index;
    });
    if (link >= 0 || twitch >= 0 || telegram >= 0 || tiktok >= 0 || x >= 0 || featured >= 0 || space >= 0) {
      return { headerRow: i, link, twitch, telegram, tiktok, x, featured, space, time, name };
    }
  }
  return { headerRow: -1, link: 0, time: 1, name: -1, twitch: -1, telegram: -1, tiktok: -1, x: -1, featured: -1, space: -1 };
}

function classifyRows(rows, allow) {
  const columns = headerColumns(rows);
  const allowSet = allow ? new Set(allow) : null;
  const permitted = (platform) => !allowSet || allowSet.has(platform);
  const byKey = new Map();
  (rows || []).forEach((row, index) => {
    if (index === columns.headerRow) return;
    const cells = row && row.c;
    if (!cells) return;
    const typedName = columns.name >= 0 ? String(cellValue(cells[columns.name])).trim() : "";
    const found = [];
    if (columns.link >= 0 && permitted("youtube")) {
      const channel = youtubeChannel(cellValue(cells[columns.link]));
      if (channel) found.push({ ...channel, platform: "youtube" });
    }
    if (columns.twitch >= 0 && permitted("twitch")) {
      const channel = twitchChannel(cellValue(cells[columns.twitch]));
      if (channel) found.push(channel);
    }
    if (columns.telegram >= 0 && permitted("telegram")) {
      const channel = telegramLink(cellValue(cells[columns.telegram]));
      if (channel) found.push(channel);
    }
    if (columns.tiktok >= 0 && permitted("tiktok")) {
      const channel = tiktokLink(cellValue(cells[columns.tiktok]));
      if (channel) found.push(channel);
    }
    if (columns.x >= 0 && permitted("x")) {
      const channel = xLink(cellValue(cells[columns.x]));
      if (channel) found.push(channel);
    }
    if (columns.featured >= 0 && permitted("featured")) {
      const item = featuredLink(cellValue(cells[columns.featured]));
      if (item) found.push(item);
    }
    if (columns.space >= 0 && permitted("space")) {
      const item = spaceLink(cellValue(cells[columns.space]));
      if (item) found.push(item);
    }
    found.forEach((channel) => {
      byKey.set(channel.platform + ":" + channel.key, {
        name: typedName || channel.name,
        href: channel.href,
        platform: channel.platform,
        start: "",
      });
    });
  });

  const live = [];
  const upcoming = [];
  const offline = [];
  const telegram = [];
  const tiktok = [];
  const x = [];
  const featured = [];
  const spaces = [];
  for (const item of byKey.values()) {
    if (item.platform === "telegram") telegram.push(item);
    else if (item.platform === "tiktok") tiktok.push(item);
    else if (item.platform === "x") x.push(item);
    else if (item.platform === "featured") featured.push(item);
    else if (item.platform === "space") spaces.push(item);
    else offline.push(item);
  }
  live.sort((a, b) => new Date(b.start) - new Date(a.start));
  upcoming.sort((a, b) => new Date(a.start) - new Date(b.start));
  offline.sort((a, b) => a.name.localeCompare(b.name));
  const items = [...byKey.values()];
  return {
    live,
    upcoming,
    offline,
    count: items.length,
    youtube: items.filter((item) => item.platform === "youtube").length,
    twitch: items.filter((item) => item.platform === "twitch").length,
    telegram,
    tiktok,
    x,
    featured,
    spaces,
  };
}

function mergeBuckets(parts) {
  const live = [];
  const upcoming = [];
  const offline = [];
  let youtube = 0;
  let twitch = 0;
  const telegram = [];
  const tiktok = [];
  const x = [];
  const featured = [];
  const spaces = [];
  parts.forEach((part) => {
    live.push(...part.live);
    upcoming.push(...part.upcoming);
    offline.push(...part.offline);
    telegram.push(...(part.telegram || []));
    tiktok.push(...(part.tiktok || []));
    x.push(...(part.x || []));
    featured.push(...(part.featured || []));
    spaces.push(...(part.spaces || []));
    youtube += part.youtube;
    twitch += part.twitch;
  });
  live.sort((a, b) => new Date(b.start) - new Date(a.start));
  upcoming.sort((a, b) => new Date(a.start) - new Date(b.start));
  offline.sort((a, b) => a.name.localeCompare(b.name));
  telegram.sort((a, b) => a.name.localeCompare(b.name));
  tiktok.sort((a, b) => a.name.localeCompare(b.name));
  x.sort((a, b) => a.name.localeCompare(b.name));
  return { live, upcoming, offline, youtube, twitch, telegram, tiktok, x, featured, spaces };
}

function feedFromTabs(responses, now, allows) {
  const parts = [];
  (responses || []).forEach((response, index) => {
    if (!response || response.status !== "ok") return;
    parts.push(classifyRows(response.table && response.table.rows, allows && allows[index]));
  });
  if (!parts.length) throw new Error("sheet");
  const buckets = mergeBuckets(parts);
  return {
    sheet: true,
    updated: new Date(now).toISOString(),
    youtube: buckets.youtube,
    twitch: buckets.twitch,
    live: buckets.live,
    upcoming: buckets.upcoming,
    videos: [],
    offline: buckets.offline,
    telegram: buckets.telegram,
    tiktok: buckets.tiktok,
    x: buckets.x,
    featured: buckets.featured,
    spaces: buckets.spaces,
  };
}

function loadSheet(onOk, onErr) {
  let settled = false;
  let pending = TAB_NAMES.length;
  const responses = [];
  function finish(fn) {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    fn();
  }
  const timer = setTimeout(() => finish(onErr), 12000);
  TAB_NAMES.forEach((name, index) => {
    const cb = "handleSheet" + index;
    window[cb] = function handleTab(response) {
      responses[index] = response;
      pending -= 1;
      if (pending > 0) return;
      try {
        finish(() => onOk(feedFromTabs(responses, Date.now())));
      } catch {
        finish(onErr);
      }
    };
    const script = document.createElement("script");
    script.src =
      "https://docs.google.com/spreadsheets/d/" +
      SHEET_ID +
      "/gviz/tq?tqx=out:json%3BresponseHandler:" +
      cb +
      "&sheet=" +
      encodeURIComponent(name);
    script.onerror = () => finish(onErr);
    document.head.appendChild(script);
  });
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { classifyRows, youtubeChannel, twitchChannel, telegramLink, tiktokLink, xLink, featuredLink, spaceLink, parseWhen, feedFromTabs, mergeBuckets, wallToInstant, SHEET_TZ };
}
