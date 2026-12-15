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
   * Prefer UC…, then @handle, then twitch login, then href — never display name.
   */
  function channelKey(row) {
    if (!row) return "";
    const uc =
      (row.id && /^UC[\w-]{20,}$/i.test(row.id) ? row.id : "") ||
      youtubeUc(row.channel) ||
      youtubeUc(row.href);
    if (uc) return "yt:" + uc.toLowerCase();
    const handle = youtubeHandle(row.channel) || youtubeHandle(row.href);
    if (handle) return "yt:" + handle;
    const login = twitchLogin(row);
    if (login) return "tw:" + login;
    // Never key on display name — two creators can share a sheet label.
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
   * LIVE comes only from the server feed — never promote due upcoming by clock
   * (that painted false LIVE when a show was late or cancelled).
   * Overdue upcoming rows drop until refresh confirms live or removes them.
   * Offline drops any channel already on air (by channelKey, not fragile string equality).
   */
  /** Keep overdue SOON visible this long so the lane does not go empty before refresh. */
  const DUE_HOLD_MS = 30 * 60 * 1000;

  function splitBoard(feed, now) {
    const t = Number.isFinite(now) ? now : Date.now();
    const live = [];
    const seen = new Set();
    for (const row of (feed && feed.live) || []) {
      if (!row) continue;
      // YouTube LIVE without UC / @ cannot be owned — do not paint it.
      if (row.platform !== "twitch") {
        const owned =
          (row.id && /^UC[\w-]{20,}$/i.test(row.id)) ||
          youtubeUc(row.channel) ||
          youtubeUc(row.href) ||
          youtubeHandle(row.channel) ||
          youtubeHandle(row.href);
        if (!owned) continue;
      }
      const key = channelKey(row);
      const hrefKey = row.href ? "href:" + String(row.href) : "";
      if ((key && seen.has(key)) || (hrefKey && seen.has(hrefKey))) continue;
      live.push(row);
      if (key) seen.add(key);
      if (hrefKey) seen.add(hrefKey);
    }
    const upcoming = [];
    for (const item of (feed && feed.upcoming) || []) {
      const start = new Date(item.start).getTime();
      const key = channelKey(item);
      const already = (key && seen.has(key)) || (item.href && seen.has("href:" + item.href));
      if (already) continue;
      // Future start stays SOON. Just-overdue stays as due (not LIVE) until refresh proves.
      if (!Number.isFinite(start)) continue;
      if (start > t) {
        upcoming.push(item);
        if (key) seen.add(key);
        if (item.href) seen.add("href:" + String(item.href));
      } else if (t - start <= DUE_HOLD_MS) {
        upcoming.push({ ...item, due: true });
        if (key) seen.add(key);
        if (item.href) seen.add("href:" + String(item.href));
      }
    }
    // Identities busy on LIVE or SOON — offline must not double them.
    const busy = new Set(seen);
    const liveNamesWithUc = new Set();
    function markBusy(row) {
      if (!row) return;
      const key = channelKey(row);
      if (key) busy.add(key);
      const login = twitchLogin(row);
      if (login) busy.add("tw:" + login);
      const uc =
        (row.id && /^UC[\w-]{20,}$/i.test(row.id) ? row.id : "") ||
        youtubeUc(row.channel) ||
        youtubeUc(row.href);
      if (uc) {
        busy.add("yt:" + uc.toLowerCase());
        if (row.name) liveNamesWithUc.add(String(row.name).trim().toLowerCase());
      }
      const handle = youtubeHandle(row.channel) || youtubeHandle(row.href);
      if (handle) busy.add("yt:" + handle);
    }
    for (const row of live) markBusy(row);
    for (const row of upcoming) markBusy(row);
    const offline = ((feed && feed.offline) || []).filter((row) => {
      if (!row) return false;
      const key = channelKey(row);
      if (key && busy.has(key)) return false;
      const login = twitchLogin(row);
      if (login && busy.has("tw:" + login)) return false;
      // LIVE/SOON with UC + offline @handle same display name → one creator, drop offline.
      const handle = youtubeHandle(row.href) || youtubeHandle(row.channel);
      const nm = row.name ? String(row.name).trim().toLowerCase() : "";
      if (handle && nm && liveNamesWithUc.has(nm)) return false;
      return true;
    });
    return { live, upcoming, offline };
  }

  return {
    channelKey,
    youtubeUc,
    paintedBoardSig,
    splitBoard,
  };
});
