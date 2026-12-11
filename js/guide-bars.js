(() => {
  const hostCfg =
    typeof window !== "undefined" && window.IHMB_GUIDE_BARS && typeof window.IHMB_GUIDE_BARS === "object"
      ? window.IHMB_GUIDE_BARS
      : {};
  const SHARED_FEED = "https://ihelpmaybe.github.io/hex-tv-guide/data/feed.js";
  const SHARED_CONFIG = "https://ihelpmaybe.github.io/hex-tv-guide/data/bars-config.json";
  const SHARED_PAPERBOY = "https://ihelpmaybe.github.io/hex-tv-guide/data/paperboy.json";
  const FEED_URL = hostCfg.feedUrl || SHARED_FEED;
  const PAPERBOY_URL = hostCfg.paperboyUrl || SHARED_PAPERBOY;
  const CONFIG_URL = hostCfg.configUrl || SHARED_CONFIG;
  /** When true, host app paints live bar via setFeed — this kit only owns prices + news (+ optional own feed). */
  const FEED_FROM_HOST = hostCfg.feedFromHost === true;
  /** Host may force-hide prices (e.g. chart masthead). Shared config still owns symbols/speeds. */
  const HOST_ALLOW_PRICES = hostCfg.showPrices !== false;
  const SHOW_NEWS = hostCfg.showNews !== false;
  /** Live + prices re-check often; shared config is the global control plane. */
  const PRICE_MS = 60 * 1000;
  const FEED_MS = 30 * 1000;
  const NEWS_MS = 60 * 1000;
  const CONFIG_MS = 60 * 1000;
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
  const SYMBOL_META = [
    { key: "HEX", label: "$HEX", tone: "hex", token: "0x2b591e99afE9f32eAA6214f7B7629768c40Eeb39" },
    { key: "eHEX", label: "$eHEX", tone: "ehex", token: "0x57fde0a71132198BBeC939B98976993d8D89D225" },
    { key: "PLS", label: "$PLS", tone: "pls", token: "0xA1077a294dDE1B09bB078844df40758a5D0f9a27" },
    { key: "PLSX", label: "$PLSX", tone: "plsx", token: "0x95B303987A60C71504D99Aa1b13B4DA07b0790ab" },
    { key: "INC", label: "$INC", tone: "inc", token: "0x2fa878Ab3F87CC1C9737Fc071108F904C0B0C95d" },
    { key: "PRVX", label: "$PRVX", tone: "prvx", token: "0xf6f8Db0aBa00007681f8fAF16a0Fda1C9b030b11" },
    { key: "pDAI", label: "$pDAI", tone: "pdai", token: "0x75C84Ca7eC3f14e4f53AcaBf6Edd628cD1b22Bc1" },
    { key: "pCOCK", label: "$pCOCK", tone: "pcock", token: "0xc10a4Ed9B4042222d69Ff0b374edDd47eD90Fc1F" },
  ];
  const TOKEN_TO_KEY = Object.fromEntries(
    SYMBOL_META.map((s) => [s.token.toLowerCase(), s.key])
  );
  const DEX_URL =
    "https://api.dexscreener.com/latest/dex/tokens/" +
    SYMBOL_META.map((s) => s.token).join(",");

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

  function applyCrawlSpeed(track, pxPerSec) {
    if (!track) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      track.style.animationDuration = "0s";
      return;
    }
    const speed = clampSpeed(pxPerSec, 40);
    requestAnimationFrame(() => {
      const width = track.scrollWidth / 2;
      if (!width) return;
      const seconds = Math.max(18, Math.min(240, width / speed));
      track.style.animationDuration = seconds + "s";
    });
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

    const soonItems = (src.upcoming || [])
      .map((row) => ({ ...row, _start: Date.parse(row.start || "") }))
      .filter(
        (row) =>
          Number.isFinite(row._start) &&
          row._start >= now &&
          row._start - now <= UPCOMING_WINDOW_MS &&
          safeHttpsUrl(row.href)
      )
      .sort((a, b) => a._start - b._start)
      .map((row) => ({
        mark: "SOON",
        row: { ...row, href: safeHttpsUrl(row.href) },
      }));

    const offlineItems = (src.offline || [])
      .filter((row) => row.platform !== "twitch" && safeHttpsUrl(row.href))
      .map((row) => ({
        mark: "",
        row: { ...row, href: safeHttpsUrl(row.href) },
      }));

    // Guide order: LIVE first, then SOON, then offline crawl when the board is quiet.
    const items = liveItems.length
      ? liveItems.concat(soonItems)
      : soonItems.length
        ? soonItems
        : offlineItems;

    if (!items.length) {
      bar.hidden = true;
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
    const shown = reduce ? items : items.concat(items);
    track.replaceChildren(
      ...shown.map((item, index) => {
        const link = el("a", "tick");
        link.href = item.row.href;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        if (item.mark) link.append(el("b", "", item.mark));
        const text = item.row.title
          ? item.row.name + " — " + item.row.title
          : item.row.name;
        link.append(document.createTextNode((item.mark ? " " : "") + text));
        if (index >= items.length) {
          link.setAttribute("aria-hidden", "true");
          link.tabIndex = -1;
        }
        return link;
      })
    );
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
      track.replaceChildren(el("span", "tick muted", "Prices unavailable"));
      delete track.dataset.sig;
      return;
    }
    const sig = rows.map((row) => [row.label, row.usd, row.dir, row.url].join("\t")).join("\n");
    if (track.dataset.sig === sig) return;
    track.dataset.sig = sig;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const half = [];
    const copies = reduce ? 1 : 4;
    for (let i = 0; i < copies; i++) {
      for (const row of rows) half.push(quoteLink(row, i > 0));
    }
    const rest = reduce
      ? []
      : half.map((node) => {
          const copy = node.cloneNode(true);
          copy.setAttribute("aria-hidden", "true");
          copy.tabIndex = -1;
          return copy;
        });
    track.replaceChildren(...half, ...rest);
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
      track.replaceChildren(empty);
      track.dataset.sig = "empty";
      return;
    }

    const sig = rows.map((r) => r.href + "\t" + r.title).join("\n");
    if (track.dataset.sig === sig) return;
    track.dataset.sig = sig;

    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const copies = reduce ? 1 : 3;
    const half = [];
    for (let i = 0; i < copies; i++) {
      half.push(newsLink({ title: "Pulse Paperboy", href: desk }, i > 0));
      for (const row of rows) half.push(newsLink(row, i > 0));
    }
    const rest = reduce
      ? []
      : half.map((node) => {
          const copy = node.cloneNode(true);
          copy.setAttribute("aria-hidden", "true");
          copy.tabIndex = -1;
          return copy;
        });
    track.replaceChildren(...half, ...rest);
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
    const text = await fetch(FEED_URL, { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error(String(r.status));
      return r.text();
    });
    const m = text.match(/window\.HEX_TV\s*=\s*(\{[\s\S]*\})\s*;?\s*$/);
    if (!m) throw new Error("feed parse");
    return JSON.parse(m[1]);
  }

  async function loadPaperboyFile() {
    try {
      const data = await fetch(PAPERBOY_URL, { cache: "no-store" }).then((r) => {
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
      const data = await fetch(CONFIG_URL, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      });
      applyConfigData(data);
    } catch {
      applyConfigData(null);
    }
    return { paperboy: paperboyEnabled() };
  }

  async function loadPrices() {
    const track = priceTrack();
    const priceWrap = track && track.closest(".price-ticker");
    if (!pricesAllowed()) {
      if (priceWrap) priceWrap.hidden = true;
      if (track) {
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
      const data = await fetch(DEX_URL, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      });
      const best = new Map();
      for (const p of data.pairs || []) {
        const addr = String(p?.baseToken?.address || "").toLowerCase();
        const key = TOKEN_TO_KEY[addr];
        if (!key || !enabledKeys.includes(key)) continue;
        const liq = Number(p.liquidity?.usd || 0);
        const prev = best.get(key);
        if (!prev || liq > prev.liq) {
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

  async function refreshNews() {
    if (!SHOW_NEWS) {
      const bar = newsBar();
      if (bar) bar.hidden = true;
      return;
    }
    await loadConfigMeta();
    const data = await loadPaperboyFile();
    paintNews(data.items, { enabled: paperboyEnabled(), home: data.home });
  }

  async function refresh(manual) {
    if (manual) setRefreshBusy(true);
    try {
      if (!FEED_FROM_HOST) {
        try {
          const feed = await loadFeedJson();
          paintLiveSoon(feed);
        } catch {
          const bar = liveBar();
          if (bar) bar.hidden = true;
        }
      }
    } finally {
      try {
        await refreshNews();
      } catch {
        paintNews([], { enabled: paperboyEnabled(), home: "https://pulsepaperboy.com/" });
      }
      if (manual) setRefreshBusy(false);
    }
  }

  function softRefresh() {
    if (FEED_FROM_HOST || !tabVisible()) return;
    refresh(false).catch(() => {});
  }

  function softPrices() {
    if (!tabVisible()) return;
    loadPrices().catch(() => {});
  }

  function softNews() {
    if (!tabVisible()) return;
    refreshNews().catch(() => {});
  }

  function softConfig() {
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
      if (!FEED_FROM_HOST) refresh(false);
      else refreshNews().catch(() => {});
      loadPrices();
    })
    .catch(() => {
      if (!FEED_FROM_HOST) refresh(false);
      else refreshNews().catch(() => {});
      loadPrices();
    });
  if (!FEED_FROM_HOST) setInterval(softRefresh, FEED_MS);
  setInterval(softPrices, PRICE_MS);
  if (SHOW_NEWS) setInterval(softNews, NEWS_MS);
  setInterval(softConfig, CONFIG_MS);
  document.addEventListener("visibilitychange", () => {
    if (!tabVisible()) return;
    softConfig();
  });
})();
