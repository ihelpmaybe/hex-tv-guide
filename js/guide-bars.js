(() => {
  const hostCfg =
    typeof window !== "undefined" && window.IHMB_GUIDE_BARS && typeof window.IHMB_GUIDE_BARS === "object"
      ? window.IHMB_GUIDE_BARS
      : {};
  const FEED_URL =
    hostCfg.feedUrl || "https://ihelpmaybe.github.io/hex-tv-guide/data/feed.js";
  const PAPERBOY_URL = hostCfg.paperboyUrl || "./paperboy.json";
  const CONFIG_URL = hostCfg.configUrl || "./config.json";
  /** When true, host app paints live bar via setFeed — this kit only owns prices + news (+ optional own feed). */
  const FEED_FROM_HOST = hostCfg.feedFromHost === true;
  const PRICE_MS = 5 * 60 * 1000;
  const FEED_MS = 60 * 1000;
  const NEWS_MS = 2 * 60 * 1000;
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
  const QUOTES = [
    { label: "$PLS", tone: "pls", pair: "0xE56043671df55dE5CDf8459710433C10324DE0aE" },
    { label: "$HEX", tone: "hex", pair: "0xf1f4ee610b2babb05c635f726ef8b0c568c8dc65" },
    { label: "$PLSX", tone: "plsx", pair: "0x1b45b9148791d3a104184Cd5DFE5CE57193a3ee9" },
    { label: "$PRVX", tone: "prvx", pair: "0x7f681a5aD615238357bA148C281E2EAEfd2dE55A" },
  ];

  /** @type {{ live: number, prices: number, news: number }} */
  let barSpeeds = { live: 36, prices: 44, news: 18 };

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
    return true;
  }

  function paintLiveSoon(feed) {
    const bar = liveBar();
    const track = liveTrack();
    if (!bar || !track) return;

    const now = Date.now();
    const liveItems = (feed.live || [])
      .filter((row) => safeHttpsUrl(row.href))
      .map((row) => ({
        mark: "LIVE",
        row: { ...row, href: safeHttpsUrl(row.href) },
      }));

    const soonItems = (feed.upcoming || [])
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

    const offlineItems = (feed.offline || [])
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

  async function loadConfigMeta() {
    if (hostCfg.barSpeeds) barSpeeds = normalizeBarSpeeds(hostCfg.barSpeeds);
    if (typeof hostCfg.paperboy === "boolean") {
      const box = document.getElementById("paperboy-on");
      return { paperboy: box ? !!box.checked : hostCfg.paperboy };
    }
    try {
      const data = await fetch(CONFIG_URL, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      });
      barSpeeds = normalizeBarSpeeds(data.barSpeeds);
      const box = document.getElementById("paperboy-on");
      return {
        paperboy: box ? !!box.checked : !!data.paperboy,
      };
    } catch {
      const box = document.getElementById("paperboy-on");
      return { paperboy: box ? !!box.checked : true };
    }
  }

  async function loadConfigPaperboy() {
    const meta = await loadConfigMeta();
    return meta.paperboy;
  }

  async function loadPrices() {
    try {
      const rows = (
        await Promise.all(
          QUOTES.map(async (quote) => {
            const res = await fetch(
              "https://api.dexscreener.com/latest/dex/pairs/pulsechain/" + quote.pair
            );
            if (!res.ok) return null;
            const json = await res.json();
            const pair = json?.pair ?? json?.pairs?.[0];
            if (!pair?.priceUsd) return null;
            const fallback = "https://dexscreener.com/pulsechain/" + quote.pair;
            const url = safeHttpsUrl(pair.url) || fallback;
            const change = Number(pair.priceChange?.h24);
            const dir = Number.isFinite(change)
              ? change > 0
                ? "up"
                : change < 0
                  ? "down"
                  : "flat"
              : "flat";
            return {
              label: quote.label,
              tone: quote.tone,
              usd: pair.priceUsd,
              url,
              dir,
              change,
            };
          })
        )
      ).filter(Boolean);
      paintPrices(rows);
    } catch {
      paintPrices([]);
    }
  }

  async function refreshNews() {
    const enabled = await loadConfigPaperboy();
    const data = await loadPaperboyFile();
    paintNews(data.items, { enabled, home: data.home });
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
  setInterval(softNews, NEWS_MS);
  document.addEventListener("visibilitychange", () => {
    if (!tabVisible()) return;
    softRefresh();
    softPrices();
    softNews();
  });
})();
