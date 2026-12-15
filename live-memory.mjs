/** Sticky / recall / channel identity — shared by refresh, smoke, and sim. */

export const RECALL_MS = 30 * 60 * 1000;
/** Keep a prior LIVE card across silent scrape misses (no error). Longer than a typical host gap. */
export const STICKY_LIVE_MS = 90 * 60 * 1000;

export function sameLiveChannel(row, item) {
  if (!row || !item) return false;
  const platform = row.platform || (row.login ? "twitch" : "youtube");
  if (item.platform && item.platform !== platform) return false;
  if (platform === "twitch") {
    const login = String(row.login || "").toLowerCase();
    const fromHref = String(item.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    if (login && fromHref && fromHref[1].toLowerCase() === login) return true;
    // Never match Twitch on display name alone (two streamers can share a label).
    return false;
  }
  // YouTube: UC id, channel URL, or /live href — never display-name alone
  // (name collisions sticky/recall the wrong creator's LIVE).
  const rowUc =
    (row.id && /^UC[\w-]{20,}$/i.test(row.id) ? row.id : "") ||
    String(row.href || "").match(/\/channel\/(UC[\w-]{20,})/i)?.[1] ||
    "";
  const itemUc =
    (item.id && /^UC[\w-]{20,}$/i.test(item.id) ? item.id : "") ||
    String(item.channel || item.href || "").match(/\/channel\/(UC[\w-]{20,})/i)?.[1] ||
    "";
  if (rowUc && itemUc && rowUc.toLowerCase() === itemUc.toLowerCase()) return true;
  if (item.channel && row.href && item.channel === row.href) return true;
  if (row.href && item.href && item.channel === row.href) return true;
  const rowHandle = String(row.href || "").match(/\/(@[\w.-]+)/)?.[1]?.toLowerCase();
  const itemHandle =
    String(item.channel || item.href || "").match(/\/(@[\w.-]+)/)?.[1]?.toLowerCase();
  if (rowHandle && itemHandle && rowHandle === itemHandle) return true;
  return false;
}

/**
 * Prefer the last published live[] when present; otherwise fall back to
 * lastLive memory so one empty publish does not kill sticky/prior-live forever.
 */
export function liveMemory(previous) {
  if (!previous) return { items: [], at: "" };
  const live = previous.live || [];
  if (live.length) return { items: live, at: previous.updated || "" };
  const last = previous.lastLive || [];
  if (last.length) return { items: last, at: previous.lastLiveAt || previous.updated || "" };
  return { items: [], at: "" };
}

export function recall(row, previous, now) {
  if (!row?.error || !previous) return row;
  // Confirmed offline (e.g. Twitch batch clearLive) must not resurrect from memory.
  if (row.clearLive) return row;
  const mem = liveMemory(previous);
  const ageAt = mem.at || previous.updated;
  const age = now - new Date(ageAt).getTime();
  if (!Number.isFinite(age) || age < 0 || age > RECALL_MS) return row;
  const platform = row.platform || (row.login ? "twitch" : "youtube");
  const live = mem.items.find((item) => sameLiveChannel(row, item)) || null;
  const upcomingRaw =
    platform === "youtube" ? (previous.upcoming || []).find((item) => sameLiveChannel(row, item)) || null : null;
  // Only recall upcoming if the start is still in the future.
  const upcomingStart = upcomingRaw?.start ? Date.parse(upcomingRaw.start) : NaN;
  const upcoming =
    upcomingRaw && Number.isFinite(upcomingStart) && upcomingStart > now ? upcomingRaw : null;
  const offline =
    (previous.offline || []).find((item) => {
      if (!item || item.platform !== platform) return false;
      if (row.login && item.href === "https://twitch.tv/" + row.login) return true;
      if (row.href && item.href) return item.href === row.href;
      return !row.href && item.name === row.name;
    }) || null;
  if (!live && !upcoming && !offline) return row;
  if (platform === "twitch") {
    // Never recall Twitch LIVE from memory — only GQL stream (or clearLive) is truth.
    return {
      ...row,
      error: null,
      live: null,
      latest: offline?.latest || null,
      latestTitle: offline?.title || "",
      thumb: offline?.thumb || row.thumb || "",
    };
  }
  const title = offline?.title || live?.title || upcoming?.title || "";
  const thumb = offline?.thumb || live?.thumb || upcoming?.thumb || "";
  const published = offline?.latest || null;
  return {
    ...row,
    error: null,
    videos: [
      {
        videoId: "",
        title,
        thumb,
        href: live?.href || upcoming?.href || row.href,
        published: published || new Date(now).toISOString(),
      },
    ],
    streams: published ? [{ videoId: "kept", title, thumb, href: row.href, published }] : [],
    live,
    upcoming,
  };
}

/**
 * Hold a prior LIVE card across a failed probe (row.error), not a clean offline.
 * Successful live=null must not sticky — that republished false LIVE forever
 * (Twitch CryptoCoffee; same trap on YouTube silent "success").
 */
export function stickLive(row, previous, now) {
  if (!row || !previous) return row;
  // clearLive wins even if something already stuffed live onto the row.
  if (row.clearLive) return { ...row, live: null };
  if (row.live) return row;
  if (!row.error) return row;
  // Twitch: GQL either confirmed stream or clearLive. Never sticky across errors —
  // assembly has no second prove (unlike YouTube player gate).
  const platform = row.platform || (row.login ? "twitch" : "youtube");
  if (platform === "twitch") return row;
  const mem = liveMemory(previous);
  if (!mem.items.length) return row;
  const age = now - new Date(mem.at).getTime();
  if (!Number.isFinite(age) || age < 0 || age > STICKY_LIVE_MS) return row;
  const prev = mem.items.find((item) => sameLiveChannel(row, item));
  if (!prev) return row;
  return { ...row, live: { ...prev }, error: null };
}

/**
 * Keep lastLive across an empty publish, but drop channels this pass confirmed offline
 * (clearLive or clean blank YouTube) so recall/sticky cannot resurrect false LIVE.
 */
export function pruneLastLiveMemory(previous, live, ytRows, twRows) {
  if (live && live.length) return live;
  return (previous?.lastLive || previous?.live || []).filter((item) => {
    if (!item) return false;
    if (item.platform === "twitch") {
      const login = String(item.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i)?.[1]?.toLowerCase();
      return !login || !twRows.some((row) => row?.clearLive && !row.live && row.login === login);
    }
    const yt = ytRows.find((row) => row && sameLiveChannel(row, item));
    if (yt && (yt.clearLive || (!yt.live && !yt.error))) return false;
    return true;
  });
}

/**
 * True only when player proves live, channelId matches the sheet UC,
 * and a scheduled start is not still in the future (premiere / waiting room).
 */
export function proveLiveOwned(proved, expectId, now = Date.now()) {
  if (!proved?.isLiveNow) return false;
  if (!expectId || !/^UC[\w-]{20,}$/i.test(expectId)) return false;
  if (proved.channelId !== expectId) return false;
  const startMs = proved.start ? Date.parse(proved.start) : NaN;
  if (Number.isFinite(startMs) && startMs > now) return false;
  return true;
}
