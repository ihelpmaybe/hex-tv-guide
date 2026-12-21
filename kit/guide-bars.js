(() => {
  const hostCfg =
    typeof window !== "undefined" && window.IHMB_GUIDE_BARS && typeof window.IHMB_GUIDE_BARS === "object"
      ? window.IHMB_GUIDE_BARS
      : {};
  const SHARED_FEED = "https://raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/feed.js";
  const SHARED_CONFIG = "https://raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/bars-config.json";
  const SHARED_PAPERBOY = "https://raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/paperboy.json";
  const FEED_URL = hostCfg.feedUrl || SHARED_FEED;
  const PAPERBOY_URL = hostCfg.paperboyUrl || SHARED_PAPERBOY;
  const CONFIG_URL = hostCfg.configUrl || SHARED_CONFIG;
  /** When true, host app paints live bar via setFeed — this kit only owns prices + news (+ optional own feed). */
  const FEED_FROM_HOST = hostCfg.feedFromHost === true;
  /** Host may force-hide prices (e.g. chart masthead). Shared config still owns symbols/speeds. */
  const HOST_ALLOW_PRICES = hostCfg.showPrices !== false;
  const SHOW_NEWS = hostCfg.showNews !== false;
  /** Live + prices re-check every minute; news + shared config poll less often (all 304-cached). */
  const PRICE_MS = 60 * 1000;
  const FEED_MS = 60 * 1000;
  const NEWS_MS = 5 * 60 * 1000;
  const CONFIG_MS = 5 * 60 * 1000;
  const UPCOMING_WINDOW_MS = 12 * 60 * 60 * 1000;

  function $(id) {
    return document.getElementById(id);
  }
  function liveBar() {
    return $("lt-live-bar") || $("ticker");
  }
  function liveTrack() {
    return $("lt-live-track") || $("ticker-track");
  }
  function priceTrack() {
    return $("lt-price-track") || $("price-track");
  }
  function newsBar() {
    return $("lt-news-ticker") || $("lt-status-ticker") || $("status-ticker");
  }
  function newsTrack() {
    return $("lt-news-track") || $("lt-status-track") || $("status-track");
  }
  function refreshBtn() {
    return $("lt-refresh-feed") || $("refresh-feed");
  }
  function chromeRoot() {
    return $("lt-guide-bars") || document.querySelector("header.board-chrome");
  }
  // Keep in lockstep with live-ticker editor SYMBOL_KEYS (HEX · PLS · PLSX · INC · PRVX).
  const SYMBOL_META = [
    { key: "HEX", label: "$HEX", tone: "hex", token: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39" },
    { key: "PLS", label: "$PLS", tone: "pls", token: "0xA1077a294dDE1B09bB078844df40758a5D0f9a27" },
    { key: "PLSX", label: "$PLSX", tone: "plsx", token: "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab" },
    { key: "INC", label: "$INC", tone: "inc", token: "0x2fa878Ab3F87CC1C9737Fc071108F904C0B0C95d" },
    { key: "PRVX", label: "$PRVX", tone: "prvx", token: "0xf6f8Db0aBa00007681f8fAF16a0Fda1C9b030b11" },
  ];
  const TOKEN_TO_KEY = Object.fromEntries(
    SYMBOL_META.map((s) => [s.token.toLowerCase(), s.key])
  );
  const DEX_TOKEN_URL = "https://api.dexscreener.com/latest/dex/tokens/";

  /** @type {{ live: number, prices: number, news: number }} */
  let barSpeeds = { live: 36, prices: 44, news: 18 };
  /** @type {Record<string, boolean>} */
  let symbolFlags = Object.fromEntries(SYMBOL_META.map((s) => [s.key, true]));
  let pricesEnabled = true;
  let paperboyEnabledFlag = true;
  let hexTvEnabled = true;
  /** @type {any} */
  let lastFeed = null;

  function clampSpeed(n, fallback) {
    const x = Number(n);
    if (!Number.isFinite(x)) return fallback;
    return Math.max(12, Math.min(120, Math.round(x)));
  }

  function normalizeBarSpeeds(raw) {
    const o = raw && typeof raw === "object" ? raw : {};
    return {
      live: clampSpeed(o.live, 36),
      prices: clampSpeed(o.prices, 44),
      news: clampSpeed(o.news, 18),
    };
  }

  const crawlState = new WeakMap();

  function crawlHost(track) {
    return track && track.parentElement;
  }

  function reduceMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function stopCrawl(track) {
    const state = track && crawlState.get(track);
    if (state && state.raf) cancelAnimationFrame(state.raf);
    if (track) crawlState.delete(track);
    const host = crawlHost(track);
    if (host) host.scrollLeft = 0;
    if (track) {
      track.style.transform = "";
      track.style.animation = "";
    }
  }

  function crawlPaused(track) {
    if (!tabVisible()) return true;
    const host = crawlHost(track);
    if (!host) return true;
    if (host.matches(":hover") || host.matches(":focus-within")) return true;
    const bar = host.closest(".ticker, .price-ticker, .news-ticker, .status-ticker");
    return !!(bar && (bar.matches(":hover") || bar.matches(":focus-within")));
  }

  function hideClone(node) {
    const copy = node.cloneNode(true);
    copy.setAttribute("aria-hidden", "true");
    copy.tabIndex = -1;
    return copy;
  }

  /** Repeat one sequence until the half fills the bar, then duplicate for a seamless loop. */
  function mountLoop(track, sequenceFactory) {
    const host = crawlHost(track);
    const need = Math.max((host && host.clientWidth) || 0, 320) + 32;
    const half = [];
    let copies = 0;
    do {
      const hidden = copies > 0;
      for (const node of sequenceFactory(hidden)) half.push(node);
      track.replaceChildren(...half);
      copies += 1;
    } while (half.length && track.scrollWidth < need && copies < 16);
    track.replaceChildren(...half, ...half.map(hideClone));
  }

  function applyCrawlSpeed(track, pxPerSec) {
    if (!track) return;
    stopCrawl(track);
    if (reduceMotion()) {
      track.style.animation = "none";
      return;
    }
    const speed = clampSpeed(pxPerSec, 40);
    const host = crawlHost(track);
    if (!host) return;
    // JS scroll crawl — CSS transform on a 100k-px strip can freeze the bars.
    track.style.animation = "none";
    track.style.transform = "none";
    const state = { speed, last: performance.now(), raf: 0, carry: 0 };
    crawlState.set(track, state);
    const step = (now) => {
      const cur = crawlState.get(track);
      if (!cur) return;
      const dt = Math.min(0.064, (now - cur.last) / 1000);
      cur.last = now;
      if (!crawlPaused(track)) {
        const half = track.scrollWidth / 2;
        if (half > 1) {
          // Some hosts round scrollLeft to whole pixels; keep the leftover.
          cur.carry += cur.speed * dt;
          const dx = Math.floor(cur.carry);
          if (dx) {
            cur.carry -= dx;
            host.scrollLeft += dx;
            if (host.scrollLeft >= half) host.scrollLeft -= half;
          }
        }
      }
      cur.raf = requestAnimationFrame(step);
    };
    state.raf = requestAnimationFrame(step);
  }

  function applyAllCrawlSpeeds() {
    applyCrawlSpeed(liveTrack(), barSpeeds.live);
    applyCrawlSpeed(priceTrack(), barSpeeds.prices);
    applyCrawlSpeed(newsTrack(), barSpeeds.news);
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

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

  /** Strip X-handle wrapping underscores: `_name_ — title` → `name — title`. */
  function cleanHeadline(text) {
    const raw = String(text || "").trim();
    if (!raw) return "";
    const parts = raw.split(/\s+[—–-]\s+/);
    if (parts.length < 2) return raw.replace(/^_+|_+$/g, "");
    const who = parts[0].replace(/^_+|_+$/g, "");
    const rest = parts.slice(1).join(" — ");
    return (who ? who + " — " : "") + rest;
  }

  function quoteMoney(n) {
    const x = Number(n);
    if (!Number.isFinite(x)) return "";
    if (x >= 1) return x.toLocaleString(undefined, { maximumFractionDigits: 2 });
    if (x >= 0.01) return x.toFixed(4);
    if (x >= 0.0001) return x.toFixed(6);
    return x.toFixed(8);
  }

  function tabVisible() {
    return document.visibilityState !== "hidden";
  }

  function paperboyEnabled() {
    const box = document.getElementById("paperboy-on");
    if (box) return !!box.checked;
    return paperboyEnabledFlag;
  }

  function pricesAllowed() {
    const box = document.getElementById("prices-on");
    if (box) return HOST_ALLOW_PRICES && !!box.checked;
    return HOST_ALLOW_PRICES && pricesEnabled;
  }

  function hexTvAllowed() {
    const box = document.getElementById("hextv-on");
    if (box) return !!box.checked;
    return hexTvEnabled;
  }

  function paintLiveSoon(feed) {
    const bar = liveBar();
    const track = liveTrack();
    if (!bar || !track) return;
    if (feed) lastFeed = feed;

    if (!hexTvAllowed()) {
      bar.hidden = true;
      stopCrawl(track);
      track.replaceChildren();
      delete track.dataset.sig;
      return;
    }

    const src = feed || lastFeed;
    if (!src) {
      bar.hidden = true;
      return;
    }

    const now = Date.now();
    const liveItems = (src.live || [])
      .filter((row) => safeHttpsUrl(row.href))
      .map((row) => ({
        mark: "LIVE",
        row: { ...row, href: safeHttpsUrl(row.href) },
      }));

    // Same law as Guide UPCOMING: any future start (no 12h cap). LIVE is server-only;
    // this chrome must not invent due→live promotion.
    const soonItems = (src.upcoming || [])
      .map((row) => ({ ...row, _start: Date.parse(row.start || "") }))
      .filter(
        (row) =>
          Number.isFinite(row._start) &&
          row._start >= now &&
          safeHttpsUrl(row.href)
      )
      .sort((a, b) => a._start - b._start)
      .map((row) => ({
        mark: "SOON",
        row: { ...row, href: safeHttpsUrl(row.href) },
      }));

    const Board = typeof window !== "undefined" ? window.IHMBGuideBoard : null;
    const priority = liveItems.concat(soonItems);
    const priorityKeys = new Set();
    for (const item of priority) {
      const row = item.row;
      if (!row) continue;
      if (row.href) priorityKeys.add("href:" + row.href);
      if (Board && typeof Board.channelKey === "function") {
        const k = Board.channelKey(row);
        if (k) priorityKeys.add(k);
      }
      // Do not key on display name — shared labels must not hide other offline crawls.
    }
    const offlineItems = (src.offline || [])
      .filter((row) => {
        if (row.platform === "twitch" || !safeHttpsUrl(row.href)) return false;
        if (priorityKeys.has("href:" + row.href)) return false;
        if (Board && typeof Board.channelKey === "function") {
          const k = Board.channelKey(row);
          if (k && priorityKeys.has(k)) return false;
        }
        return true;
      })
      .map((row) => ({
        mark: "",
        row: { ...row, href: safeHttpsUrl(row.href) },
      }));

    // LIVE + SOON take precedence. When both active and offline exist, alternate
    // (active, offline, active, offline…) so people on air stay every other tick.
    let items;
    if (priority.length && offlineItems.length) {
      items = [];
      const slots = Math.max(priority.length, offlineItems.length);
      for (let i = 0; i < slots; i++) {
        items.push(priority[i % priority.length]);
        items.push(offlineItems[i % offlineItems.length]);
      }
    } else if (priority.length) {
      items = priority.slice();
    } else {
      items = offlineItems.slice();
    }

    if (!items.length) {
      bar.hidden = true;
      stopCrawl(track);
      track.replaceChildren();
      delete track.dataset.sig;
      return;
    }

    const sig = items
      .map((item) => [item.mark, item.row.href, item.row.name, item.row.title || ""].join("\t"))
      .join("\n");
    if (track.dataset.sig === sig && !bar.hidden) return;
    track.dataset.sig = sig;
    bar.hidden = false;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function tickNode(item, hidden) {
      const link = el("a", "tick");
      link.href = item.row.href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      if (item.mark) link.append(el("b", "", item.mark));
      const text = item.row.title
        ? item.row.name + " — " + item.row.title
        : item.row.name;
      link.append(document.createTextNode((item.mark ? " " : "") + text));
      if (hidden) {
        link.setAttribute("aria-hidden", "true");
        link.tabIndex = -1;
      }
      return link;
    }

    if (reduce) {
      // Prefer active rows; keep a short offline tail for context.
      const shown = priority.length
        ? priority.concat(offlineItems.slice(0, 8))
        : offlineItems;
      stopCrawl(track);
      track.replaceChildren(...shown.map((item) => tickNode(item, false)));
      applyCrawlSpeed(track, barSpeeds.live);
      return;
    }

    mountLoop(track, (hidden) => items.map((item) => tickNode(item, hidden)));
    applyCrawlSpeed(track, barSpeeds.live);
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
    const track = priceTrack();
    if (!track) return;
    if (!rows.length) {
      stopCrawl(track);
      track.replaceChildren(el("span", "tick muted", "Prices unavailable"));
      delete track.dataset.sig;
      return;
    }
    const sig = rows.map((row) => [row.label, row.usd, row.dir, row.url].join("\t")).join("\n");
    if (track.dataset.sig === sig) return;
    track.dataset.sig = sig;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      stopCrawl(track);
      track.replaceChildren(...rows.map((row) => quoteLink(row, false)));
      applyCrawlSpeed(track, barSpeeds.prices);
      return;
    }
    mountLoop(track, (hidden) => rows.map((row) => quoteLink(row, hidden)));
    applyCrawlSpeed(track, barSpeeds.prices);
  }

  function newsLink(item, hidden) {
    const link = el("a", "tick");
    link.href = item.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.append(el("b", "news", "NEWS"));
    link.append(document.createTextNode(" " + item.title));
    if (hidden) {
      link.setAttribute("aria-hidden", "true");
      link.tabIndex = -1;
    }
    return link;
  }

  function paintNews(items, { enabled, home } = {}) {
    const bar = newsBar();
    const track = newsTrack();
    if (!bar || !track) return;

    if (!enabled) {
      bar.hidden = true;
      stopCrawl(track);
      track.replaceChildren();
      delete track.dataset.sig;
      return;
    }

    bar.hidden = false;
    const desk = safeHttpsUrl(home) || "https://pulsepaperboy.com/";
    const rows = (items || [])
      .map((n) => ({
        title: cleanHeadline(n?.t),
        href: safeHttpsUrl(n?.u),
      }))
      .filter((n) => n.title && n.href);

    if (!rows.length) {
      const empty = el("a", "tick muted");
      empty.href = desk;
      empty.target = "_blank";
      empty.rel = "noopener noreferrer";
      empty.append(el("b", "news", "NEWS"));
      empty.append(document.createTextNode(" No headlines yet — edit the list below or open Pulse Paperboy"));
      stopCrawl(track);
      track.replaceChildren(empty);
      track.dataset.sig = "empty";
      return;
    }

    const sig = rows.map((r) => r.href + "\t" + r.title).join("\n");
    if (track.dataset.sig === sig) return;
    track.dataset.sig = sig;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      stopCrawl(track);
      const shown = [newsLink({ title: "Pulse Paperboy", href: desk }, false)];
      for (const row of rows) shown.push(newsLink(row, false));
      track.replaceChildren(...shown);
      applyCrawlSpeed(track, barSpeeds.news);
      return;
    }
    mountLoop(track, (hidden) => {
      const seq = [newsLink({ title: "Pulse Paperboy", href: desk }, hidden)];
      for (const row of rows) seq.push(newsLink(row, hidden));
      return seq;
    });
    applyCrawlSpeed(track, barSpeeds.news);
  }

  function setRefreshBusy(busy) {
    const btn = refreshBtn();
    if (!btn) return;
    btn.disabled = busy;
    const label = btn.querySelector(".btn-label") || btn;
    label.textContent = busy ? "Refreshing…" : "Refresh";
  }

  async function loadFeedJson() {
    const text = await fetch(FEED_URL, { cache: "no-cache" }).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    });
    const m = text.match(/window\.HEX_TV\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
    if (!m) throw new Error("feed parse");
    return JSON.parse(m[1]);
  }

  async function loadPaperboyFile() {
    try {
      const data = await fetch(PAPERBOY_URL, { cache: "no-cache" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      });
      return {
        items: Array.isArray(data.items) ? data.items : [],
        home: typeof data.home === "string" ? data.home : "https://pulsepaperboy.com/",
      };
    } catch {
      return { items: [], home: "https://pulsepaperboy.com/" };
    }
  }

  function applyConfigData(data) {
    if (data && data.barSpeeds) barSpeeds = normalizeBarSpeeds(data.barSpeeds);
    else if (hostCfg.barSpeeds) barSpeeds = normalizeBarSpeeds(hostCfg.barSpeeds);

    if (data && data.symbols && typeof data.symbols === "object") {
      for (const s of SYMBOL_META) {
        if (typeof data.symbols[s.key] === "boolean") symbolFlags[s.key] = data.symbols[s.key];
      }
    }

    if (data && typeof data.prices === "boolean") pricesEnabled = data.prices;
    if (data && typeof data.hexTv === "boolean") hexTvEnabled = data.hexTv;
    if (data && typeof data.paperboy === "boolean") paperboyEnabledFlag = data.paperboy;
    else if (typeof hostCfg.paperboy === "boolean") paperboyEnabledFlag = hostCfg.paperboy;

    applyAllCrawlSpeeds();
    const priceWrap = priceTrack() && priceTrack().closest(".price-ticker");
    if (priceWrap) priceWrap.hidden = !pricesAllowed();
  }

  async function loadConfigMeta() {
    try {
      const data = await fetch(CONFIG_URL, { cache: "no-cache" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      });
      applyConfigData(data);
    } catch {
      applyConfigData(null);
    }
    return { paperboy: paperboyEnabled() };
  }

  function absorbDexPairs(best, pairs, allowedKeys) {
    for (const p of pairs || []) {
      const addr = String(p?.baseToken?.address || "").toLowerCase();
      const key = TOKEN_TO_KEY[addr];
      if (!key || (allowedKeys && !allowedKeys.includes(key))) continue;
      const liq = Number(p.liquidity?.usd || 0);
      const prev = best.get(key);
      if (prev && !(liq > prev.liq)) continue;
      const change = Number(p.priceChange?.h24);
      const dir = Number.isFinite(change)
        ? change > 0
          ? "up"
          : change < 0
            ? "down"
            : "flat"
        : "flat";
      best.set(key, {
        liq,
        usd: p.priceUsd,
        url: safeHttpsUrl(p.url) || "https://dexscreener.com/pulsechain/" + (p.pairAddress || ""),
        dir,
        change,
      });
    }
  }

  async function fetchDexBest(enabledKeys) {
    const best = new Map();
    // One DexScreener request per listed symbol. A single multi-token URL
    // drops quieter markets when busy pools fill the reply.
    const metas = SYMBOL_META.filter((s) => enabledKeys.includes(s.key));
    await Promise.all(
      metas.map(async (meta) => {
        try {
          const data = await fetch(DEX_TOKEN_URL + meta.token, { cache: "no-store" }).then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.json();
          });
          absorbDexPairs(best, data.pairs, enabledKeys);
        } catch {
          /* leave gap for this symbol */
        }
      })
    );
    return best;
  }

  async function loadPrices() {
    const track = priceTrack();
    const priceWrap = track && track.closest(".price-ticker");
    if (!pricesAllowed()) {
      if (priceWrap) priceWrap.hidden = true;
      if (track) {
        stopCrawl(track);
        track.replaceChildren();
        delete track.dataset.sig;
      }
      return;
    }
    if (priceWrap) priceWrap.hidden = false;
    const enabledKeys = SYMBOL_META.map((s) => s.key).filter((k) => symbolFlags[k] !== false);
    if (!enabledKeys.length) {
      paintPrices([]);
      return;
    }
    try {
      const best = await fetchDexBest(enabledKeys);
      const rows = enabledKeys
        .map((key) => {
          const meta = SYMBOL_META.find((s) => s.key === key);
          const hit = best.get(key);
          if (!meta || !hit || !hit.usd) return null;
          return {
            label: meta.label,
            tone: meta.tone,
            usd: hit.usd,
            url: hit.url,
            dir: hit.dir,
            change: hit.change,
          };
        })
        .filter(Boolean);
      paintPrices(rows);
    } catch {
      paintPrices([]);
    }
  }

  async function refreshNews(opts) {
    if (!SHOW_NEWS) {
      const bar = newsBar();
      if (bar) bar.hidden = true;
      return;
    }
    if (!opts || !opts.skipConfig) await loadConfigMeta();
    const data = await loadPaperboyFile();
    paintNews(data.items, { enabled: paperboyEnabled(), home: data.home });
  }

  async function refreshFeedOnly() {
    if (FEED_FROM_HOST) return;
    try {
      const feed = await loadFeedJson();
      paintLiveSoon(feed);
    } catch {
      const bar = liveBar();
      if (bar) bar.hidden = true;
    }
  }

  async function refresh(manual) {
    if (manual) setRefreshBusy(true);
    try {
      await refreshFeedOnly();
    } finally {
      try {
        await refreshNews({ skipConfig: !manual });
      } catch {
        paintNews([], { enabled: paperboyEnabled(), home: "https://pulsepaperboy.com/" });
      }
      if (manual) setRefreshBusy(false);
    }
  }

  function softRefresh() {
    if (FEED_FROM_HOST || !tabVisible()) return;
    refreshFeedOnly().catch(() => {});
  }

  function softPrices() {
    if (!tabVisible()) return;
    loadPrices().catch(() => {});
  }

  function softNews() {
    if (!tabVisible()) return;
    refreshNews({ skipConfig: true }).catch(() => {});
  }

  function softConfig() {
    if (!tabVisible()) return;
    const prevPrices = pricesAllowed();
    const prevNews = paperboyEnabled();
    const prevHexTv = hexTvAllowed();
    loadConfigMeta()
      .then(() => {
        if (FEED_FROM_HOST) paintLiveSoon(lastFeed);
        else if (!prevHexTv && hexTvAllowed()) softRefresh();
        if (!prevPrices && pricesAllowed()) softPrices();
        if (!prevNews && paperboyEnabled()) softNews();
      })
      .catch(() => {});
  }

  function catchUpVisible() {
    if (!tabVisible()) return;
    loadConfigMeta()
      .then(() => {
        if (FEED_FROM_HOST) paintLiveSoon(lastFeed);
        else softRefresh();
        softPrices();
        softNews();
      })
      .catch(() => {});
  }

  const chrome = chromeRoot();
  if (!chrome) return;

  const btn = refreshBtn();
  if (btn && !FEED_FROM_HOST) {
    btn.addEventListener("click", () => {
      refresh(true);
      loadPrices();
    });
  }

  const paperboyBox = document.getElementById("paperboy-on");
  if (paperboyBox) {
    paperboyBox.addEventListener("change", () => {
      refreshNews().catch(() => {});
    });
  }
  const pricesBox = document.getElementById("prices-on");
  if (pricesBox) {
    pricesBox.addEventListener("change", () => {
      loadPrices().catch(() => {});
    });
  }
  const hexTvBox = document.getElementById("hextv-on");
  if (hexTvBox) {
    hexTvBox.addEventListener("change", () => {
      softRefresh();
    });
  }

  window.addEventListener("lt-bar-speeds", (ev) => {
    barSpeeds = normalizeBarSpeeds(ev && ev.detail);
    applyAllCrawlSpeeds();
  });

  window.IHMBGuideBars = {
    setFeed(feed) {
      if (feed) paintLiveSoon(feed);
    },
    refreshNews,
    loadPrices,
    refreshChrome() {
      return Promise.all([refreshNews(), loadPrices()]);
    },
  };

  loadConfigMeta()
    .then(() => {
      if (!FEED_FROM_HOST) refreshFeedOnly().catch(() => {});
      refreshNews({ skipConfig: true }).catch(() => {});
      loadPrices();
    })
    .catch(() => {
      if (!FEED_FROM_HOST) refreshFeedOnly().catch(() => {});
      refreshNews({ skipConfig: true }).catch(() => {});
      loadPrices();
    });
  if (!FEED_FROM_HOST) setInterval(softRefresh, FEED_MS);
  setInterval(softPrices, PRICE_MS);
  if (SHOW_NEWS) setInterval(softNews, NEWS_MS);
  setInterval(softConfig, CONFIG_MS);
  document.addEventListener("visibilitychange", () => {
    if (!tabVisible()) return;
    catchUpVisible();
  });
})();
