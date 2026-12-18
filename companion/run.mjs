/**
 * HEX TV Guide companion auditor.
 * Diffs a published feed against player / Twitch truth and board transition law.
 *
 *   node companion/run.mjs              # local data/feed.json
 *   node companion/run.mjs --pages      # public Pages feed
 *   node companion/run.mjs --feed PATH
 *   node companion/run.mjs --probe      # also hit /live for overdue UPCOMING gaps
 *   node companion/run.mjs --pages --report   # Pi: audit Pages + POST alerts to bug bot
 *
 * Writes companion/out/latest.json. Exit 1 when hard fails exist.
 * --report → POST high + selected med findings to Pulse bug-report (:8799), 2h dedupe.
 * Missing REPORT_API_KEY with --report → exit 2 (fail loud).
 * Also diffs Guide Telegram bot announce state (alerted) vs board LIVE.
 * Reuses js/board.js + live-memory proveLiveOwned. Does not run full-sheet refresh.
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { proveLiveOwned } from "../live-memory.mjs";
import { liveKey } from "../telegram-live.mjs";

const require = createRequire(import.meta.url);
const { splitBoard, channelKey } = require("../js/board.js");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "companion", "out");
const PAGES_FEED = "https://raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/feed.json";
const STALE_MS = 90 * 60 * 1000;

const args = process.argv.slice(2);
const usePages = args.includes("--pages");
const doProbe = args.includes("--probe");
const doReport = args.includes("--report");
const feedArg = (() => {
  const i = args.indexOf("--feed");
  return i >= 0 ? args[i + 1] : "";
})();
const REPORT_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const DEFAULT_BUG_URL = "http://127.0.0.1:8799/api/report";
/** Med findings that still need operator eyes (not every med). */
const REPORT_MED_CODES = new Set([
  "FEED_STALE",
  "LIVE_FUTURE_START",
  // TRANSITION_GAP (probe not live) = usual no-show / waiting room — log only, do not bug-bot.
  "TWITCH_CHECK_FAILED",
  "TELEGRAM_MISS",
  "TELEGRAM_ORPHAN",
  "TELEGRAM_NO_SUBS",
]);

const DEFAULT_TG_STATE_CANDIDATES = [
  "/home/aipi/.config/hex-tv-guide/telegram-state.json",
  path.join(root, "data", "telegram-state.json"),
];

function readEnvFile(filePath) {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    const out = {};
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
      if (!m) continue;
      out[m[1]] = m[2].replace(/^["']|["']$/g, "").trim();
    }
    return out;
  } catch {
    return {};
  }
}

function bugReportConfig() {
  const fileEnv = {
    ...readEnvFile("/home/aipi/bug-report/.env"),
    ...readEnvFile(path.join(root, "youtube.env")),
  };
  const url = (process.env.BUG_REPORT_URL || fileEnv.BUG_REPORT_URL || DEFAULT_BUG_URL).trim();
  const key = (
    process.env.BUG_REPORT_API_KEY ||
    process.env.REPORT_API_KEY ||
    fileEnv.REPORT_API_KEY ||
    ""
  ).trim();
  return { url, key };
}

function findingFingerprint(hardFindings) {
  return hardFindings
    .map((f) => [f.code, f.name || "", f.videoId || "", f.login || ""].join(":"))
    .sort()
    .join("|");
}

function fixHint(finding) {
  switch (finding.code) {
    case "FALSE_LIVE":
      return "Refresh should drop LIVE after player prove fails — check sticky/carry.";
    case "LIVE_STALE_HREF":
      return "Board points at an old watch URL; /live has a newer id — re-prove and rewrite LIVE.";
    case "WRONG_OWNER":
      return "LIVE video is another channel’s — ownership gate should have blocked publish.";
    case "LIVE_NO_ID":
    case "LIVE_NO_OWNER":
      return "LIVE card needs UC channel id before paint.";
    case "LIVE_NO_VIDEO":
      return "LIVE href missing ?v= — do not publish bare channel cards as LIVE.";
    case "LIVE_INCONCLUSIVE":
      return "Player inconclusive — fail closed until a clear live prove.";
    case "TRANSITION_MISS":
      return "SOON start passed and channel is live — refresh missed the LIVE promote.";
    case "TRANSITION_GAP":
      return "SOON start passed with no LIVE — confirm ended vs missed detect.";
    case "TWITCH_FALSE_LIVE":
      return "Twitch GQL says offline — do not carry unproven Twitch LIVE.";
    case "LIVE_DUP":
      return "Duplicate LIVE identity — dedupe by UC / login before publish.";
    case "FEED_NO_UPDATED":
      return "feed.updated missing — always write a fresh stamp.";
    case "TELEGRAM_MISS":
      return "Board LIVE was never announced — check telegram-run after refresh / subscribers.";
    case "TELEGRAM_ORPHAN":
      return "Telegram still remembers a LIVE key the board dropped — next notify should prune.";
    case "TELEGRAM_FALSE_ALERT":
      return "Subscribers were told LIVE but player/GQL says offline — scrub board + alerted.";
    case "TELEGRAM_NO_SUBS":
      return "Nobody to message — open the Guide bot and /start, or set TELEGRAM_CHAT_ID.";
    default:
      return "Re-run companion on Pages after the next refresh and compare feed.json.";
  }
}

/** Read telegram-state.json (alerted + chats). Guide checkout may ship an older telegram-live. */
function readTelegramStateFile(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const alerted = Array.isArray(parsed.alerted)
      ? parsed.alerted.filter((entry) => entry && typeof entry.key === "string" && entry.key)
      : null;
    const chats = Array.isArray(parsed.chats) ? parsed.chats : [];
    return { alerted, chats, file };
  } catch {
    return null;
  }
}

/**
 * Local/Pi: merge state.alerted ∪ feed.alerted.
 * Pages: skip state — board lag vs host state caused false TELEGRAM_ORPHAN.
 */
function loadTelegramAudit(feed) {
  const fileEnv = {
    ...readEnvFile("/home/aipi/.config/hex-tv-guide/youtube.env"),
    ...readEnvFile(path.join(root, "youtube.env")),
  };
  const chatId = String(
    process.env.TELEGRAM_CHAT_ID || fileEnv.TELEGRAM_CHAT_ID || "",
  ).trim();
  const fromEnv = String(
    process.env.TELEGRAM_STATE_FILE || fileEnv.TELEGRAM_STATE_FILE || "",
  ).trim();
  const candidates = [fromEnv, ...DEFAULT_TG_STATE_CANDIDATES].filter(Boolean);

  let state = null;
  if (!usePages) {
    for (const file of candidates) {
      if (!fs.existsSync(file)) continue;
      state = readTelegramStateFile(file);
      if (state) break;
    }
  }

  const merged = new Map();
  if (state && Array.isArray(state.alerted)) {
    for (const entry of state.alerted) merged.set(entry.key, entry);
  }
  if (Array.isArray(feed?.alerted)) {
    for (const entry of feed.alerted) {
      if (entry && typeof entry.key === "string" && entry.key && !merged.has(entry.key)) {
        merged.set(entry.key, entry);
      }
    }
  }

  const hasState = Boolean(state);
  const hasFeedAlerted = Array.isArray(feed?.alerted);
  if (!hasState && !hasFeedAlerted) {
    return { alerted: null, chats: [], chatId, source: "", stateFile: "" };
  }

  const sources = [];
  if (state) sources.push(state.file);
  if (hasFeedAlerted) sources.push("feed.alerted");
  return {
    alerted: [...merged.values()],
    chats: state ? state.chats : [],
    chatId,
    source: sources.join("+") || "",
    stateFile: state ? state.file : "",
  };
}

function formatFindingLine(f) {
  const who = f.name || f.login || f.key || "unknown";
  const detail = [
    f.key && f.key !== who && "key " + f.key,
    f.videoId && "video " + f.videoId,
    f.liveVideoId && "liveVideo " + f.liveVideoId,
    f.login && "login " + f.login,
  ]
    .filter(Boolean)
    .join(", ");
  return (
    "• " +
    f.code +
    " — " +
    who +
    (detail ? " (" + detail + ")" : "") +
    "\n  what: " +
    f.message +
    "\n  fix: " +
    fixHint(f)
  );
}

function reportableFindings(findings) {
  return findings.filter(
    (f) => f.severity === "high" || REPORT_MED_CODES.has(f.code),
  );
}

async function reportAlertFindings(alertFindings, meta) {
  if (!alertFindings.length) return { skipped: true, reason: "clean" };
  const fp = findingFingerprint(alertFindings);
  const stampPath = path.join(outDir, "last-bug-report.json");
  try {
    const prior = JSON.parse(fs.readFileSync(stampPath, "utf8"));
    const age = Date.now() - Date.parse(prior.at || "");
    if (prior.fingerprint === fp && Number.isFinite(age) && age < REPORT_COOLDOWN_MS) {
      return { skipped: true, reason: "cooldown", ageMin: Math.round(age / 60000) };
    }
  } catch {
    /* first report */
  }
  const { url, key } = bugReportConfig();
  if (!key) {
    console.error("COMPANION REPORT BLOCKED: REPORT_API_KEY missing");
    return { skipped: true, reason: "no REPORT_API_KEY", fatal: true };
  }
  const hardN = alertFindings.filter((f) => f.severity === "high").length;
  const medN = alertFindings.length - hardN;
  const message =
    "HEX TV Guide companion — alert\n" +
    "when: " +
    (meta.feedUpdated || "?") +
    " (age " +
    (meta.ageMin == null ? "?" : meta.ageMin + "m") +
    ")\n" +
    "source: " +
    (meta.source || "?") +
    "\n" +
    "counts: hard=" +
    hardN +
    " med=" +
    medN +
    "\n\n" +
    alertFindings.map(formatFindingLine).join("\n\n");
  const category = alertFindings.some((f) => /FALSE_LIVE|WRONG_OWNER|LIVE_STALE/.test(f.code))
    ? "false_live"
    : alertFindings.some((f) => /TRANSITION|MISS|LIVE_FUTURE/.test(f.code))
      ? "missing_show"
      : "companion_audit";
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Bug-Report-Key": key,
    },
    body: JSON.stringify({
      app: "hex-tv-guide",
      message,
      url: "https://ihelpmaybe.github.io/hex-tv-guide/",
      source: "guide-companion",
      category,
    }),
  });
  const body = await res.text();
  if (!res.ok) {
    return { skipped: false, ok: false, status: res.status, body: body.slice(0, 200) };
  }
  fs.writeFileSync(stampPath, JSON.stringify({ at: new Date().toISOString(), fingerprint: fp }, null, 2));
  return { skipped: false, ok: true, status: res.status };
}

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
  // WEB is often bot-walled (LOGIN_REQUIRED) from the Pi — try ANDROID / TV before calling offline.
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
      // Bot wall with only a title (no live bit) is inconclusive — never FALSE_LIVE from that.
      if (botWall && !liveSignal) {
        await sleep(200);
        continue;
      }
      return {
        channelId: v.channelId || json.microformat?.playerMicroformatRenderer?.externalChannelId || null,
        title: v.title || "",
        // Prefer liveBroadcastDetails; videoDetails.isLive is the TV-client fallback when WEB is walled.
        isLiveNow: liveSignal,
        start: d?.startTimestamp || null,
        status: status || client.clientName,
        client: client.clientName,
        botWall,
      };
    }
  }
  return null;
}

async function channelLooksLive(channelId) {
  const url = "https://www.youtube.com/channel/" + channelId + "/live";
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0", "Accept-Language": "en" },
    redirect: "follow",
  });
  if (!res.ok) return { ok: false, reason: "http_" + res.status };
  const html = await res.text();
  if (/LIVE_STREAM_OFFLINE/.test(html)) return { ok: true, live: false, reason: "LIVE_STREAM_OFFLINE" };
  const ids = [];
  const finalUrl = res.url || "";
  const fromWatch = finalUrl.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  const fromLive = finalUrl.match(/\/live\/([A-Za-z0-9_-]{11})/);
  const fromCanonical = html.match(/rel="canonical"[^>]+watch\?v=([A-Za-z0-9_-]{11})/i);
  for (const id of [fromWatch?.[1], fromLive?.[1], fromCanonical?.[1]]) {
    if (id && !ids.includes(id)) ids.push(id);
  }
  for (const m of html.matchAll(/"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"/g)) {
    if (!ids.includes(m[1])) ids.push(m[1]);
    if (ids.length >= 6) break;
  }
  if (!ids.length) {
    // Bot pages often stay on /live with no watch redirect — inconclusive, not offline.
    if (/sign in to confirm|LOGIN_REQUIRED|consent\.youtube/i.test(html)) {
      return { ok: false, reason: "bot_wall" };
    }
    return { ok: false, reason: "no_redirect_video" };
  }
  let sawOwnedOffline = false;
  for (const vid of ids) {
    const meta = await playerMeta(vid);
    if (!meta) continue;
    const owned = proveLiveOwned(
      { isLiveNow: meta.isLiveNow, channelId: meta.channelId, start: meta.start },
      channelId,
    );
    if (owned) return { ok: true, live: true, reason: "player_owned_live", videoId: vid, meta };
    if (meta.channelId === channelId) sawOwnedOffline = true;
  }
  if (sawOwnedOffline) return { ok: true, live: false, reason: "not_owned_or_not_live", videoId: ids[0] };
  return { ok: false, reason: "player_inconclusive", videoId: ids[0] };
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
        query:
          "query($login:String!){ user(login:$login){ stream { title viewersCount } } }",
        variables: { login },
      })),
    ),
  });
  if (!res.ok) throw new Error("twitch " + res.status);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : [body];
  const map = new Map();
  logins.forEach((login, i) => {
    const stream = rows[i]?.data?.user?.stream || null;
    map.set(login, stream);
  });
  return map;
}

async function loadFeed() {
  if (feedArg) {
    const text = fs.readFileSync(path.resolve(feedArg), "utf8");
    return { source: path.resolve(feedArg), feed: JSON.parse(text) };
  }
  if (usePages) {
    const res = await fetch(PAGES_FEED, { cache: "no-cache" });
    if (!res.ok) throw new Error("pages feed " + res.status);
    return { source: PAGES_FEED, feed: await res.json() };
  }
  const local = path.join(root, "data", "feed.json");
  return { source: local, feed: JSON.parse(fs.readFileSync(local, "utf8")) };
}

const findings = [];
function add(severity, code, message, extra = {}) {
  findings.push({ severity, code, message, ...extra });
}

const { source, feed } = await loadFeed();
const now = Date.now();
const board = splitBoard(feed, now);
const live = board.live || [];
const upcoming = board.upcoming || [];
const feedUpcoming = feed.upcoming || [];

const updatedMs = Date.parse(feed.updated || "");
const ageMs = Number.isFinite(updatedMs) ? now - updatedMs : Infinity;

console.log(
  "companion source=" +
    source +
    " updated=" +
    (feed.updated || "?") +
    " ageMin=" +
    (Number.isFinite(ageMs) ? Math.round(ageMs / 60000) : "?") +
    " live=" +
    live.length +
    " upcoming=" +
    upcoming.length,
);

if (!Number.isFinite(updatedMs)) {
  add("high", "FEED_NO_UPDATED", "feed.updated missing or unparseable");
} else if (ageMs > STALE_MS) {
  add("med", "FEED_STALE", "feed.updated older than 90 minutes", {
    ageMin: Math.round(ageMs / 60000),
  });
}

// Guide Telegram bot: announced keys vs board LIVE (local feed only — not Pages)
const tgAlert = loadTelegramAudit(feed);
const alertedKeys = new Set(
  (tgAlert.alerted || []).map((e) => e && e.key).filter(Boolean),
);
const liveKeys = new Map();
for (const row of live) {
  const key = liveKey(row);
  if (key) liveKeys.set(key, row);
}
const subCount = (tgAlert.chats || []).length + (tgAlert.chatId ? 1 : 0);
if (usePages) {
  console.log("telegram audit=skip on --pages (avoid state vs Pages lag)");
} else if (Array.isArray(tgAlert.alerted)) {
  console.log(
    "telegram alerted=" +
      alertedKeys.size +
      " source=" +
      (tgAlert.source || "?") +
      " liveKeys=" +
      liveKeys.size +
      " subs=" +
      subCount,
  );
  if (liveKeys.size > 0 && subCount === 0) {
    add("med", "TELEGRAM_NO_SUBS", "Guide bot has nobody to notify (no /start chats, no TELEGRAM_CHAT_ID)", {
      name: "Guide bot",
      live: liveKeys.size,
      stateFile: tgAlert.stateFile || "",
    });
  }
  // Per-row MISS only when someone could have been messaged.
  if (subCount > 0) {
    for (const [key, row] of liveKeys) {
      if (alertedKeys.has(key)) continue;
      add("med", "TELEGRAM_MISS", "board LIVE never announced by Guide bot", {
        name: row.name,
        key,
        href: row.href,
        login: row.login || "",
      });
    }
  }
  for (const key of alertedKeys) {
    if (liveKeys.has(key)) continue;
    add("med", "TELEGRAM_ORPHAN", "Guide bot still remembers LIVE key not on board", {
      key,
    });
  }
} else {
  console.log("telegram alerted=skip (no state / feed.alerted)");
}

function noteTelegramFalseAlert(row, extra = {}) {
  const key = liveKey(row);
  if (!key || !alertedKeys.has(key)) return;
  add("high", "TELEGRAM_FALSE_ALERT", "Guide bot announced LIVE but truth says not live", {
    name: row.name,
    key,
    href: row.href,
    ...extra,
  });
}

// Duplicate LIVE identities (inspect raw feed.live before splitBoard dedupes)
const seenKeys = new Set();
for (const row of feed.live || []) {
  if (!row) continue;
  const key = channelKey(row) || ("href:" + (row.href || row.name || ""));
  if (seenKeys.has(key)) {
    add("high", "LIVE_DUP", "duplicate LIVE identity", { name: row.name, key, href: row.href });
  }
  seenKeys.add(key);
}

// Upcoming whose start already passed on the raw feed (board drops them — transition hole)
for (const row of feedUpcoming) {
  const start = Date.parse(row.start || "");
  if (!Number.isFinite(start) || start > now) continue;
  const key = channelKey(row);
  const stillLive = live.some((l) => {
    const lk = channelKey(l);
    return (key && lk && key === lk) || (row.href && l.href && row.href === l.href);
  });
  if (stillLive) continue;
  const finding = {
    name: row.name,
    start: row.start,
    href: row.href,
    channel: row.channel || "",
    overdueMin: Math.round((now - start) / 60000),
  };
  if (doProbe) {
    const uc = ucFrom(row);
    if (uc) {
      const probe = await channelLooksLive(uc);
      finding.probe = probe;
      if (probe.ok && probe.live) {
        add("high", "TRANSITION_MISS", "UPCOMING start passed, channel is live, feed has no LIVE", finding);
      } else if (probe.ok && !probe.live) {
        // Scheduled start passed and channel is offline — usual no-show / ended early.
        add("med", "TRANSITION_GAP", "UPCOMING start passed and not on LIVE (probe not live)", finding);
      } else {
        add("med", "TRANSITION_GAP", "UPCOMING start passed; live probe inconclusive", finding);
      }
      await sleep(350);
      continue;
    }
  }
  add("med", "TRANSITION_GAP", "UPCOMING start passed and not on LIVE board (no probe)", finding);
}

// Prove YouTube LIVE cards
for (const row of live) {
  if (row.platform === "twitch") continue;
  const name = row.name || "YouTube";
  const vid = watchId(row.href);
  const uc = ucFrom(row);
  if (!vid) {
    add("high", "LIVE_NO_VIDEO", "LIVE card missing watch video id", { name, href: row.href });
    continue;
  }
  if (!uc) {
    add("high", "LIVE_NO_ID", "LIVE card missing channel UC id", { name, href: row.href, channel: row.channel });
  }
  const meta = await playerMeta(vid);
  if (!meta) {
    // Bot wall / empty player — do NOT scrub; refresh + human eyes own the next prove.
    add("med", "LIVE_INCONCLUSIVE", "player inconclusive for LIVE card (bot wall or empty)", {
      name,
      videoId: vid,
    });
    await sleep(300);
    continue;
  }
  if (uc && !proveLiveOwned({ isLiveNow: meta.isLiveNow, channelId: meta.channelId, start: meta.start }, uc)) {
    if (!meta.isLiveNow) {
      // Feed may point at an old watch URL while a newer /live is on air.
      let probe = null;
      try {
        probe = await channelLooksLive(uc);
      } catch (err) {
        probe = { ok: false, reason: String(err && err.message ? err.message : err) };
      }
      if (probe?.ok && probe.live && probe.videoId && probe.videoId !== vid) {
        add("high", "LIVE_STALE_HREF", "feed LIVE video ended; channel /live has a different on-air id", {
          name,
          videoId: vid,
          liveVideoId: probe.videoId,
          title: meta.title || row.title,
          liveTitle: probe.meta?.title || "",
        });
      } else if (probe?.ok && probe.live) {
        add("high", "FALSE_LIVE", "feed LIVE but player isLiveNow=false (channel still looks live)", {
          name,
          videoId: vid,
          title: meta.title || row.title,
          status: meta.status,
          probe,
        });
        noteTelegramFalseAlert(row, { videoId: vid });
      } else {
        add("high", "FALSE_LIVE", "feed LIVE but player isLiveNow=false", {
          name,
          videoId: vid,
          title: meta.title || row.title,
          status: meta.status,
          probe,
        });
        noteTelegramFalseAlert(row, { videoId: vid });
      }
    } else if (meta.channelId && meta.channelId !== uc) {
      add("high", "WRONG_OWNER", "LIVE video owned by another channel", {
        name,
        videoId: vid,
        expected: uc,
        owner: meta.channelId,
        title: meta.title,
      });
    } else if (!meta.channelId) {
      add("high", "LIVE_NO_OWNER", "player withheld channelId — cannot prove ownership", {
        name,
        videoId: vid,
      });
    } else {
      add("med", "LIVE_FUTURE_START", "player still has future start (waiting room)", {
        name,
        videoId: vid,
        start: meta.start,
      });
    }
  } else if (!uc && !meta.isLiveNow) {
    add("high", "FALSE_LIVE", "feed LIVE but player isLiveNow=false (no UC on card)", {
      name,
      videoId: vid,
      title: meta.title || row.title,
    });
    noteTelegramFalseAlert(row, { videoId: vid });
  } else {
    console.log("ok live", name, vid, meta.title || row.title || "");
  }
  await sleep(300);
}

// Twitch LIVE vs GQL
const twLive = live.filter((row) => row.platform === "twitch");
const logins = twLive.map(twitchLogin).filter(Boolean);
try {
  const streams = await twitchStreams(logins);
  for (const row of twLive) {
    const login = twitchLogin(row);
    if (!login) {
      add("med", "TWITCH_NO_LOGIN", "Twitch LIVE missing login", { name: row.name, href: row.href });
      continue;
    }
    const stream = streams.get(login);
    if (!stream) {
      add("high", "TWITCH_FALSE_LIVE", "feed LIVE but GQL stream is null", {
        name: row.name,
        login,
        href: row.href,
      });
      noteTelegramFalseAlert(row, { login });
    } else {
      console.log("ok twitch", row.name, login, stream.title || "");
    }
  }
} catch (err) {
  add("med", "TWITCH_CHECK_FAILED", String(err && err.message ? err.message : err), {
    logins,
  });
}

const hard = findings.filter((f) => f.severity === "high");
const alerts = reportableFindings(findings);
const report = {
  at: new Date().toISOString(),
  source,
  feedUpdated: feed.updated || null,
  ageMin: Number.isFinite(ageMs) ? Math.round(ageMs / 60000) : null,
  counts: {
    live: live.length,
    upcoming: upcoming.length,
    offline: (board.offline || []).length,
    findings: findings.length,
    hard: hard.length,
    alerts: alerts.length,
    telegramAlerted: alertedKeys.size,
  },
  findings,
  hard,
  alerts,
  telegram: Array.isArray(tgAlert.alerted)
    ? {
        source: tgAlert.source,
        alerted: tgAlert.alerted.length,
        subs: subCount,
        pagesSkipped: usePages,
      }
    : { source: "", alerted: null, pagesSkipped: usePages },
  probe: doProbe,
};

fs.mkdirSync(outDir, { recursive: true });
const latestPath = path.join(outDir, "latest.json");
const stampPath = path.join(outDir, "audit-" + report.at.replace(/[:.]/g, "-") + ".json");
fs.writeFileSync(latestPath, JSON.stringify(report, null, 2));
fs.writeFileSync(stampPath, JSON.stringify(report, null, 2));

console.log("---");
console.log(
  "findings=" +
    findings.length +
    " hard=" +
    hard.length +
    " alerts=" +
    alerts.length +
    " wrote companion/out/latest.json",
);
for (const f of findings) {
  console.log(f.severity.toUpperCase(), f.code, f.message, f.name || "");
}

if (doReport) {
  const sent = await reportAlertFindings(alerts, {
    source,
    feedUpdated: feed.updated || null,
    ageMin: report.ageMin,
  });
  console.log("bug-report", JSON.stringify(sent));
  if (sent && sent.fatal) {
    console.error("COMPANION REPORT MISCONFIGURED");
    process.exit(2);
  }
}

if (hard.length) {
  console.error("COMPANION FAILED");
  process.exit(1);
}
console.log("COMPANION PASSED");
