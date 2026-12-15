/**
 * HEX TV Guide companion auditor.
 * Diffs a published feed against player / Twitch truth and board transition law.
 *
 *   node companion/run.mjs              # local data/feed.json
 *   node companion/run.mjs --pages      # public Pages feed
 *   node companion/run.mjs --feed PATH
 *   node companion/run.mjs --probe      # also hit /live for overdue UPCOMING gaps
 *   node companion/run.mjs --pages --report   # Pi: audit Pages + POST hard fails to bug bot
 *
 * Writes companion/out/latest.json. Exit 1 when hard fails exist.
 * --report → POST hard findings to Pulse bug-report relay (:8799) with 2h dedupe.
 * Reuses js/board.js + live-memory proveLiveOwned. Does not run full-sheet refresh.
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { proveLiveOwned } from "../live-memory.mjs";

const require = createRequire(import.meta.url);
const { splitBoard, channelKey } = require("../js/board.js");

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "companion", "out");
const PAGES_FEED = "https://ihelpmaybe.github.io/hex-tv-guide/data/feed.json";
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

async function reportHardFindings(hardFindings, meta) {
  if (!hardFindings.length) return { skipped: true, reason: "clean" };
  const fp = findingFingerprint(hardFindings);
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
  if (!key) return { skipped: true, reason: "no REPORT_API_KEY" };
  const lines = hardFindings.map((f) => {
    const bits = [f.code, f.message];
    if (f.name) bits.push("name=" + f.name);
    if (f.videoId) bits.push("video=" + f.videoId);
    if (f.login) bits.push("login=" + f.login);
    if (f.liveVideoId) bits.push("liveVideo=" + f.liveVideoId);
    return "- " + bits.join(" · ");
  });
  const message =
    "HEX TV Guide companion audit (hard fails)\n" +
    "source=" +
    (meta.source || "?") +
    "\nfeedUpdated=" +
    (meta.feedUpdated || "?") +
    "\nageMin=" +
    (meta.ageMin == null ? "?" : meta.ageMin) +
    "\n" +
    lines.join("\n");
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
      category: hardFindings.some((f) => /FALSE_LIVE|WRONG_OWNER|LIVE_STALE/.test(f.code))
        ? "wrong_schedule"
        : hardFindings.some((f) => /TRANSITION|MISS/.test(f.code))
          ? "missing_show"
          : "dead_link",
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
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" },
      body: JSON.stringify({
        context: {
          client: { clientName: "WEB", clientVersion: "2.20251130.01.00", hl: "en", gl: "US" },
        },
        videoId,
      }),
    });
    if (res.ok) {
      const json = await res.json();
      const v = json.videoDetails || {};
      const d = json.microformat?.playerMicroformatRenderer?.liveBroadcastDetails;
      return {
        channelId: v.channelId || json.microformat?.playerMicroformatRenderer?.externalChannelId || null,
        title: v.title || "",
        isLiveNow: d?.isLiveNow === true || v.isLive === true,
        start: d?.startTimestamp || null,
        status: json.playabilityStatus?.status || "",
      };
    }
    await sleep(400);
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
  const fromWatch = (res.url || "").match(/[?&]v=([A-Za-z0-9_-]{11})/);
  const vid = fromWatch?.[1] || "";
  if (!vid) return { ok: true, live: false, reason: "no_redirect_video" };
  const meta = await playerMeta(vid);
  if (!meta) return { ok: false, reason: "player_inconclusive", videoId: vid };
  const owned = proveLiveOwned(
    { isLiveNow: meta.isLiveNow, channelId: meta.channelId, start: meta.start },
    channelId,
  );
  return { ok: true, live: owned, reason: owned ? "player_owned_live" : "not_owned_or_not_live", videoId: vid, meta };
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
    const res = await fetch(PAGES_FEED + "?t=" + Date.now(), { cache: "no-store" });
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

// Duplicate LIVE identities
const seenKeys = new Set();
for (const row of live) {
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
      } else {
        add("med", "TRANSITION_GAP", "UPCOMING start passed and not on LIVE (probe not live)", finding);
      }
      await sleep(350);
      continue;
    }
  }
  add("high", "TRANSITION_GAP", "UPCOMING start passed and not on LIVE board", finding);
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
    add("high", "LIVE_INCONCLUSIVE", "player inconclusive for LIVE card", { name, videoId: vid });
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
      } else {
        add("high", "FALSE_LIVE", "feed LIVE but player isLiveNow=false", {
          name,
          videoId: vid,
          title: meta.title || row.title,
          status: meta.status,
          probe,
        });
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
  },
  findings,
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
    " wrote companion/out/latest.json",
);
for (const f of findings) {
  console.log(f.severity.toUpperCase(), f.code, f.message, f.name || "");
}

if (doReport) {
  const sent = await reportHardFindings(hard, {
    source,
    feedUpdated: feed.updated || null,
    ageMin: report.ageMin,
  });
  console.log("bug-report", JSON.stringify(sent));
}

if (hard.length) {
  console.error("COMPANION FAILED");
  process.exit(1);
}
console.log("COMPANION PASSED");
