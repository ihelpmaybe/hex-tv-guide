/**
 * One board law for HEX TV Guide.
 * Shared by the Guide face, guide-bars chrome, Lab, smoke, and sim.
 * Browser: window.IHMBGuideBoard · Node: module.exports
 */
(function (root, factory) {
  const api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.IHMBGuideBoard = api;
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this, function () {
  /** Promote due upcoming → live when start is within this window. */
  const ON_AIR_MS = 12 * 60 * 60 * 1000;

  function youtubeUc(value) {
    const m = String(value || "").match(/\/channel\/(UC[\w-]{20,})/i);
    return m ? m[1] : "";
  }

  function youtubeHandle(value) {
    const m = String(value || "").match(/\/(@[\w.-]+)/);
    return m ? m[1].toLowerCase() : "";
  }

  function twitchLogin(row) {
    if (row && row.login) return String(row.login).toLowerCase();
    const m = String((row && row.href) || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
    return m ? m[1].toLowerCase() : "";
  }

  /**
   * Stable identity for LIVE / SOON / OFFLINE dedupe.
   * Prefer UC…, then @handle, then twitch login, then name, then href.
   */
  function channelKey(row) {
    if (!row) return "";
    const uc =
      youtubeUc(row.channel) ||
      youtubeUc(row.href) ||
      (row.id && /^UC[\w-]{20,}$/i.test(row.id) ? row.id : "");
    if (uc) return "yt:" + uc.toLowerCase();
    const handle = youtubeHandle(row.channel) || youtubeHandle(row.href);
    if (handle) return "yt:" + handle;
    const login = twitchLogin(row);
    if (login) return "tw:" + login;
    if (row.platform === "twitch" && row.name) return "tw-name:" + String(row.name).trim().toLowerCase();
    if (row.name) return "name:" + String(row.name).trim().toLowerCase();
    if (row.href) return "href:" + String(row.href).trim().toLowerCase().replace(/\/$/, "");
    return "";
  }

  function paintedBoardSig(board) {
    if (!board) return "";
    const hrefs = (rows) =>
      (rows || [])
        .map((row) => channelKey(row) || row.href || row.name || "")
        .join("\n");
    return [
      hrefs(board.live),
      (board.upcoming || [])
        .map((row) => (channelKey(row) || row.href || "") + "|" + (row.start || ""))
        .join("\n"),
      hrefs(board.offline),
    ].join("||");
  }

  /**
   * Split feed.live / upcoming / offline into the painted board.
   * - Due upcoming (started ≤ now, within ON_AIR_MS) promote into live.
   * - Offline drops any channel already on air (by channelKey, not fragile string equality).
   */
  function splitBoard(feed, now) {
    const t = Number.isFinite(now) ? now : Date.now();
    const live = [...((feed && feed.live) || [])];
    const seen = new Set();
    for (const row of live) {
      const key = channelKey(row);
      if (key) seen.add(key);
      if (row && row.href) seen.add("href:" + String(row.href));
    }
    const upcoming = [];
    for (const item of (feed && feed.upcoming) || []) {
      const start = new Date(item.start).getTime();
      const key = channelKey(item);
      const due = Number.isFinite(start) && start <= t && t - start <= ON_AIR_MS;
      const already = (key && seen.has(key)) || (item.href && seen.has("href:" + item.href));
      if (due && !already) {
        live.push(item);
        if (key) seen.add(key);
        if (item.href) seen.add("href:" + item.href);
      } else if (!Number.isFinite(start) || start > t) {
        upcoming.push(item);
      }
    }
    const onAir = new Set();
    for (const row of live) {
      const key = channelKey(row);
      if (key) onAir.add(key);
    }
    const offline = ((feed && feed.offline) || []).filter((row) => {
      if (!row) return false;
      if (row.platform === "twitch") return true;
      const key = channelKey(row);
      // Same identity only — never hide a different UC/@ behind a shared display name.
      if (key && onAir.has(key)) return false;
      return true;
    });
    return { live, upcoming, offline };
  }

  return {
    ON_AIR_MS,
    channelKey,
    youtubeUc,
    paintedBoardSig,
    splitBoard,
  };
});
