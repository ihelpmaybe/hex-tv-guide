/** Tell Telegram subscribers when a guide channel newly goes live. */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

export const GUIDE_BOT_URL = "https://t.me/HEX_TV_GUIDE_BOT";
const defaultStateFile = path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "telegram-state.json");

const TOKEN_RE = /^\d{8,12}:[A-Za-z0-9_-]{20,}$/;
const CHAT_RE = /^(@[A-Za-z0-9_]{5,32}|-?\d{4,20})$/;
const CHANNEL_RE = /^https:\/\/(?:t\.me|telegram\.me)\/[A-Za-z0-9_]{5,32}\/?$/i;

function oneLine(value, max) {
  return String(value || "")
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Stable id for one on-air show. A new video on the same YouTube channel is a new alert. */
export function liveKey(item) {
  if (!item || typeof item !== "object") return "";
  if (item.platform === "twitch") {
    const login = String(item.login || "").toLowerCase();
    const fromHref = String(item.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    const name = login || (fromHref ? fromHref[1].toLowerCase() : "");
    return name ? "tw:" + name : "";
  }
  const id = item.id && /^UC[\w-]{20,}$/i.test(item.id) ? item.id.toLowerCase() : "";
  const uc = String(item.channel || item.href || "").match(/\/channel\/(UC[\w-]{20,})/i);
  const handle = String(item.channel || "").match(/\/(@[\w.-]+)/i);
  const channel = id
    ? "yt:" + id
    : uc
      ? "yt:" + uc[1].toLowerCase()
      : handle
        ? "yt:" + handle[1].toLowerCase()
        : "";
  const vid = String(item.href || "").match(/[?&]v=([\w-]{6,})/i)?.[1] || "";
  if (channel && vid) return channel + ":" + vid;
  if (channel) return channel;
  const href = String(item.href || "").trim().toLowerCase();
  return href.startsWith("https://") ? "href:" + href : "";
}

export function telegramChannelUrl(raw) {
  const text = String(raw || "").trim();
  if (!CHANNEL_RE.test(text)) return "";
  try {
    const url = new URL(text);
    if (url.username || url.password || url.search || url.hash || url.port) return "";
    const host = url.hostname.toLowerCase();
    if (host !== "t.me" && host !== "telegram.me") return "";
    return "https://t.me" + url.pathname.replace(/\/$/, "");
  } catch {
    return "";
  }
}

export function telegramReady(env) {
  return TOKEN_RE.test(String(env?.TELEGRAM_BOT_TOKEN || "").trim());
}

export function applyUpdates(state, updates) {
  const chats = new Map((state?.chats || []).map((chat) => [String(chat.id), { id: String(chat.id) }]));
  let offset = Number(state?.offset) || 0;
  const replies = [];
  for (const update of updates || []) {
    const updateId = Number(update?.update_id);
    if (Number.isFinite(updateId) && updateId + 1 > offset) offset = updateId + 1;
    const msg = update?.message;
    if (!msg || msg.chat?.type !== "private") continue;
    const id = String(msg.chat.id ?? "").trim();
    if (!CHAT_RE.test(id)) continue;
    const cmd = String(msg.text || "").trim().split(/\s/)[0].split("@")[0].toLowerCase();
    if (cmd === "/start") {
      if (chats.has(id)) continue;
      chats.set(id, { id });
      replies.push({
        id,
        text: "You'll get a message when someone on HEX TV Guide goes live. Send /stop to turn that off.",
      });
    } else if (cmd === "/stop") {
      if (!chats.has(id)) continue;
      chats.delete(id);
      replies.push({ id, text: "Alerts off. Send /start to turn them back on." });
    }
  }
  return { offset, chats: [...chats.values()], replies };
}

/**
 * First publish (no alerted list) records who is already live and sends nothing.
 * Later publishes send only keys that are live now and not yet sent.
 * Returned alerted includes only shows already sent — caller adds keys after a successful send.
 */
export function planAlerts(previous, nextLive, nowIso) {
  const rows = [];
  const seen = new Set();
  for (const item of nextLive || []) {
    const key = liveKey(item);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    rows.push({ item, key });
  }
  const now = nowIso || new Date().toISOString();
  if (!previous || !Array.isArray(previous.alerted)) {
    return {
      send: [],
      baseline: true,
      alerted: rows.map((row) => ({ key: row.key, at: now })),
    };
  }
  const prior = new Map();
  for (const entry of previous.alerted) {
    if (entry && typeof entry.key === "string" && entry.key) prior.set(entry.key, entry.at || now);
  }
  const send = [];
  const alerted = [];
  for (const row of rows) {
    if (prior.has(row.key)) alerted.push({ key: row.key, at: prior.get(row.key) });
    else send.push(row.item);
  }
  return { send, baseline: false, alerted };
}

export function formatLiveAlert(item) {
  const name = oneLine(item?.name, 80) || "Someone";
  const title = oneLine(item?.title, 180);
  const where = item?.platform === "twitch" ? "Twitch" : "YouTube";
  const href = String(item?.href || "").trim();
  const lines = ["LIVE · " + name];
  if (title) lines.push(title);
  lines.push(where);
  if (/^https:\/\/(?:www\.)?(?:youtube\.com|youtu\.be|twitch\.tv)\//i.test(href)) lines.push(href);
  return lines.join("\n").slice(0, 4000);
}

function redact(err, token) {
  const text = String(err?.message || err || "failed");
  return token ? text.split(token).join("bot") : text;
}

export function recipientIds(env, chats) {
  const ids = [];
  const seen = new Set();
  const add = (raw) => {
    const id = String(raw ?? "").trim();
    if (!id || seen.has(id) || !CHAT_RE.test(id)) return;
    seen.add(id);
    ids.push(id);
  };
  for (const chat of chats || []) add(chat?.id ?? chat);
  add(env?.TELEGRAM_CHAT_ID);
  return ids;
}

function signalOrUndefined(ms) {
  return typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
    ? AbortSignal.timeout(ms)
    : undefined;
}

async function telegramApi(token, method, payload, fetchImpl) {
  const res = await fetchImpl("https://api.telegram.org/bot" + token + "/" + method, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    signal: signalOrUndefined(20000),
  });
  const body = await res.json().catch(() => ({}));
  const blocked = res.status === 403 || /blocked|deactivated|chat not found/i.test(String(body.description || ""));
  return { ok: Boolean(res.ok && body.ok !== false), blocked, description: oneLine(body.description, 180), result: body.result };
}

export async function pushLiveAlerts(items, env = process.env, fetchImpl = globalThis.fetch, chatIds = []) {
  const sentKeys = [];
  const blocked = [];
  const ids = recipientIds(env, chatIds);
  if (!items?.length || !telegramReady(env) || !ids.length || typeof fetchImpl !== "function") {
    return { sent: 0, sentKeys, blocked, skipped: true };
  }
  const token = String(env.TELEGRAM_BOT_TOKEN).trim();
  for (const item of items) {
    const key = liveKey(item);
    if (!key) continue;
    const text = formatLiveAlert(item);
    let delivered = false;
    for (const chatId of ids) {
      try {
        const result = await telegramApi(token, "sendMessage", {
          chat_id: chatId,
          text,
          disable_web_page_preview: false,
        }, fetchImpl);
        if (result.blocked) {
          blocked.push(chatId);
          console.error("telegram blocked");
          continue;
        }
        if (!result.ok) {
          console.error("telegram send failed", result.description);
          continue;
        }
        delivered = true;
      } catch (err) {
        console.error("telegram send failed", redact(err, token));
      }
    }
    if (delivered) {
      sentKeys.push(key);
      console.log("telegram live", oneLine(item.name, 80));
    }
  }
  return { sent: sentKeys.length, sentKeys, blocked, skipped: false };
}

function stateFileFrom(env) {
  const raw = String(env?.TELEGRAM_STATE_FILE || "").trim();
  return raw || defaultStateFile;
}

export function loadSubscriberState(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const chats = [];
    const seen = new Set();
    for (const chat of parsed.chats || []) {
      const id = String(chat?.id ?? "").trim();
      if (!CHAT_RE.test(id) || seen.has(id)) continue;
      seen.add(id);
      chats.push({ id });
    }
    const alerted = Array.isArray(parsed.alerted)
      ? parsed.alerted.filter((entry) => entry && typeof entry.key === "string" && entry.key)
      : null;
    return { offset: Number(parsed.offset) || 0, chats, alerted };
  } catch {
    return { offset: 0, chats: [], alerted: null };
  }
}

export function saveSubscriberState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const alerted = Array.isArray(state.alerted)
    ? state.alerted.filter((entry) => entry && typeof entry.key === "string" && entry.key).slice(0, 200)
    : [];
  const tmp = file + ".tmp";
  fs.writeFileSync(
    tmp,
    JSON.stringify({ offset: Number(state.offset) || 0, chats: state.chats || [], alerted }) + "\n",
  );
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* windows hosts ignore the unix mode */
  }
}

function dropBlocked(state, blocked) {
  if (!blocked?.length) return state;
  const gone = new Set(blocked.map((id) => String(id)));
  return { ...state, chats: state.chats.filter((chat) => !gone.has(String(chat.id))) };
}

async function syncSubscribers(state, env, fetchImpl) {
  const kept = state.alerted;
  if (!telegramReady(env) || typeof fetchImpl !== "function") return state;
  const token = String(env.TELEGRAM_BOT_TOKEN).trim();
  const pulled = await telegramApi(token, "getUpdates", {
    offset: state.offset || undefined,
    timeout: 0,
    allowed_updates: ["message"],
  }, fetchImpl);
  if (!pulled.ok) {
    console.error("telegram subscribers failed", pulled.description);
    return state;
  }
  const applied = applyUpdates(state, pulled.result || []);
  let next = { offset: applied.offset, chats: applied.chats, alerted: kept };
  const blocked = [];
  for (const reply of applied.replies) {
    const sent = await telegramApi(token, "sendMessage", {
      chat_id: reply.id,
      text: reply.text,
      disable_web_page_preview: true,
    }, fetchImpl);
    if (sent.blocked) blocked.push(reply.id);
  }
  next = dropBlocked(next, blocked);
  if (applied.replies.length) console.log("telegram subscribers " + next.chats.length);
  return next;
}

/** Pi entry. Reads who is live, messages subscribers, remembers who was already announced. Never throws. */
export async function notifyLiveFeed(feed, env = process.env, fetchImpl = globalThis.fetch) {
  const file = stateFileFrom(env);
  try {
    let state = loadSubscriberState(file);
    try {
      state = await syncSubscribers(state, env, fetchImpl);
    } catch (err) {
      console.error("telegram subscribers failed", redact(err, env?.TELEGRAM_BOT_TOKEN));
    }
    const previous = Array.isArray(state.alerted) ? { alerted: state.alerted } : null;
    const plan = planAlerts(previous, feed?.live, feed?.updated);
    const alerted = plan.alerted.slice();
    const recipients = recipientIds(env, state.chats);
    if (!plan.baseline && plan.send.length && telegramReady(env) && recipients.length) {
      const result = await pushLiveAlerts(plan.send, env, fetchImpl, recipients);
      for (const key of result.sentKeys) alerted.push({ key, at: feed?.updated || new Date().toISOString() });
      state = dropBlocked(state, result.blocked);
      console.log("telegram new=" + plan.send.length + " sent=" + result.sent + " subscribers=" + state.chats.length);
    } else if (plan.baseline) {
      console.log("telegram baseline " + alerted.length);
    } else if (plan.send.length) {
      console.log(
        "telegram waiting recipients=" +
          recipients.length +
          " chats=" +
          state.chats.length +
          " new=" +
          plan.send.length,
      );
    }
    state.alerted = alerted;
    saveSubscriberState(file, state);
  } catch (err) {
    console.error("telegram alerts failed", redact(err, env?.TELEGRAM_BOT_TOKEN));
  }
}

/** Refresh must not also message Telegram. The host runner is the only sender. */
export async function attachTelegram() {
  return;
}
