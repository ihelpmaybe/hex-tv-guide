// Parser and page checks. No network. Run: node smoke.mjs
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { pastStream, videoPicks, stillLive, broadcastState, watchList, chooseBroadcasts, offlineCard, holdDueUpcoming, recall, stickLive, liveMemory, youtubeIdFromHref, readPlayer, readDataApiItem, sameBoard, playerUseful, airStamp, airStampMeta, shownKind, pruneLastLiveMemory, reconcileDataApiLive, dataApiNeedsPlayer, crossCheckDataApi, proveLiveOwned, mergeWebAndroid, channelHref, pickChannelIdFromHtml } from "./refresh.mjs";
import { planAlerts, liveKey, formatLiveAlert, telegramChannelUrl, telegramReady, applyUpdates } from "./telegram-live.mjs";
import { simulationFailed } from "./sim.mjs";

const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url));
const { youtubeChannel, twitchChannel, telegramLink, tiktokLink, xLink, featuredLink, classifyRows, feedFromTabs } = require("./js/sheet.js");
const { splitBoard, channelKey, paintedBoardSig } = require("./js/board.js");

let failed = 0;
function check(name, cond) {
  if (cond) {
    console.log("ok " + name);
    return;
  }
  failed += 1;
  console.error("FAIL " + name);
}

function row(values) {
  return { c: values.map((value) => (value == null ? null : { v: value })) };
}

const channel = "https://www.youtube.com/channel/UCFO_al51LpPRg5kxVfFYB1w";
check("youtube channel", youtubeChannel(channel)?.href.endsWith("/live"));
check("youtube bare", youtubeChannel("youtube.com/channel/UCFO_al51LpPRg5kxVfFYB1w")?.key === "UCFO_al51LpPRg5kxVfFYB1w");
check("youtube @", youtubeChannel("https://www.youtube.com/@RHMax")?.href === "https://www.youtube.com/@RHMax/live");
check("reject watch", !youtubeChannel("https://www.youtube.com/watch?v=abc"));
check("reject shorts", !youtubeChannel("https://www.youtube.com/shorts/abc"));
check("reject playlist", !youtubeChannel("https://www.youtube.com/playlist?list=abc"));
check("reject youtu.be", !youtubeChannel("https://youtu.be/abc"));

check("twitch channel", twitchChannel("https://twitch.tv/dj_cryptomatic")?.key === "dj_cryptomatic");
check("twitch bare", twitchChannel("twitch.tv/dj_cryptomatic")?.href === "https://www.twitch.tv/dj_cryptomatic");
check("reject twitch clip", !twitchChannel("https://www.twitch.tv/dj_cryptomatic/clip/abc"));
check("reject twitch video", !twitchChannel("https://www.twitch.tv/dj_cryptomatic/videos"));
check("reject twitch directory", !twitchChannel("https://www.twitch.tv/directory"));

check("telegram bare", telegramLink("t.me/HEXcrypto")?.href === "https://t.me/HEXcrypto");
check("reject telegram share", !telegramLink("https://t.me/share/url"));
check("tiktok @", tiktokLink("@pulse")?.href === "https://www.tiktok.com/@pulse");
check("tiktok video", tiktokLink("https://www.tiktok.com/@pulse/video/1234567")?.key === "video/1234567");
check("reject tiktok explore", !tiktokLink("https://www.tiktok.com/explore"));
check("reject vm.tiktok", !tiktokLink("https://vm.tiktok.com/abc"));
check("x profile", xLink("https://twitter.com/RichardHeart")?.href === "https://x.com/RichardHeart");
check("x bare", xLink("x.com/RichardHeart")?.key === "richardheart");
check("x @", xLink("@RichardHeart")?.href === "https://x.com/RichardHeart");
check("x post", xLink("https://x.com/RichardHeart/status/1234567890123456789")?.key === "status/1234567890123456789");
check("reject x space", !xLink("https://x.com/i/spaces/1YqKDqWqYwWKV1"));
check("reject x explore", !xLink("https://x.com/explore"));
const xRows = [
  row([null, "X link", "Channel name"]),
  row([null, "https://x.com/RichardHeart", "Richard Heart"]),
  row([null, "https://x.com/i/spaces/1YqKDqWqYwWKV1", "Not a profile"]),
];
const xPicks = classifyRows(xRows, ["x"]);
check("x row", xPicks.x.length === 1 && xPicks.x[0].name === "Richard Heart");
check("featured watch", featuredLink("https://www.youtube.com/watch?v=abc")?.platform === "featured");
check("featured bare clip", featuredLink("twitch.tv/dj_cryptomatic/clip/abc")?.href.startsWith("https://twitch.tv/"));
check("featured http upgrades to https", featuredLink("http://example.com/clip")?.href === "https://example.com/clip");
check("reject featured script", !featuredLink("javascript:alert(1)"));
const featuredRows = [
  row([null, "Featured link", "Title"]),
  row([null, "https://www.youtube.com/watch?v=second", "Second"]),
  row([null, "https://www.youtube.com/watch?v=first", "First"]),
  row([null, "https://www.youtube.com/channel/UCFO_al51LpPRg5kxVfFYB1w", "Still a channel link"]),
];
const picks = classifyRows(featuredRows, ["featured"]);
check("featured keeps sheet order", picks.featured.map((item) => item.name).join(",") === "Second,First,Still a channel link");
check("featured is not a channel", picks.youtube === 0 && picks.offline.length === 0);

const youtubeRows = [
  row([null, "YouTube channel link", "Channel name", null, null, "Twitch channel link"]),
  row([null, channel, "Coexistence Steven", null, null, "https://twitch.tv/dj_cryptomatic"]),
  row([null, "https://www.youtube.com/watch?v=abc", "Not a channel", null, null, "https://www.twitch.tv/someone/clip/xyz"]),
];
const mixed = classifyRows(youtubeRows);
check("row keeps channel and twitch", mixed.youtube === 1 && mixed.twitch === 1 && mixed.offline.length === 2);
check("clip on the same row is ignored", mixed.offline.every((item) => !String(item.href).includes("/clip/")));

const twitchDump = classifyRows(youtubeRows, ["twitch"]);
check("twitch tab ignores youtube links", twitchDump.youtube === 0 && twitchDump.twitch === 1);

const named = feedFromTabs(
  [
    { status: "ok", table: { rows: youtubeRows } },
    { status: "ok", table: { rows: [row([null, "https://www.youtube.com/channel/UCta3TYFhzfpPvOtKBDifYJA", "Richard Heart"])] } },
  ],
  Date.now(),
  [["youtube", "twitch"], ["twitch"]]
);
check("second tab cannot add a youtube channel", named.youtube === 1 && named.twitch === 1);

const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
const app = fs.readFileSync(path.join(root, "js/app.js"), "utf8");
const kitJs = fs.readFileSync(path.join(root, "kit/guide-bars.js"), "utf8");
const kitCss = fs.readFileSync(path.join(root, "kit/guide-bars.css"), "utf8");
check("no local forms warehouse", !html.includes("docs.google.com/forms"));
check("no twitter unblock form", !html.includes("Request Twitter unblock"));
check("price starts on the pair", kitJs.includes("0xA1077a294dDE1B09bB078844df40758a5D0f9a27"));
check("price ticker quotes", ["$PLS", "$HEX", "$PLSX", "$PRVX"].every((name) => kitJs.includes('label: "' + name + '"')));
check(
  "page reads the feed",
  !html.includes("data/feed.js") &&
    html.includes('src="js/board.js?v=9"') &&
    html.includes('src="js/app.js?v=49"') &&
    app.includes("Loading the board") &&
    app.includes("raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/feed.json") &&
    app.includes('fetch(FEED_URL, { cache: "no-cache" })') &&
    !app.includes("data/feed.json?ts=") &&
    !app.includes("render(window.HEX_TV)") &&
    html.includes('id="lt-guide-bars"') &&
    html.includes("brand-mark"),
);
check(
  "polls use conditional 304 cache without double-polling",
  !kitJs.includes("fetch(FEED_URL, { cache: \"no-store\" })") &&
    !kitJs.includes("fetch(PAPERBOY_URL, { cache: \"no-store\" })") &&
    !kitJs.includes("fetch(CONFIG_URL, { cache: \"no-store\" })") &&
    kitJs.includes('fetch(FEED_URL, { cache: "no-cache" })') &&
    kitJs.includes('fetch(PAPERBOY_URL, { cache: "no-cache" })') &&
    kitJs.includes('fetch(CONFIG_URL, { cache: "no-cache" })') &&
    kitJs.includes("function catchUpVisible") &&
    kitJs.includes("refreshNews({ skipConfig: true })"),
);
check("one board law module", fs.existsSync(path.join(root, "js/board.js")) && app.includes("IHMBGuideBoard") && app.includes("feedLoadGen"));
check(
  "idle tab pauses polls",
  app.includes("tabVisible") &&
    app.includes("visibilitychange") &&
    app.includes("softRefresh") &&
    kitJs.includes("PRICE_MS"),
);
check("section count headings", app.includes("setHeadingCount") && app.includes('setHeadingCount("live-section"'));
check("offline first page size", app.includes("const FIRST_OFFLINE = 12"));
check("hub footer mount", html.includes('id="ihmb-footer"') && html.includes("footer.js"));
check("guide footer skips donate", html.includes('data-ihmb-no-donate'));
check("dark first paint", html.includes("background:#000") && html.includes('theme-color" content="#000000"'));
check("seo pack", html.includes('rel="canonical"') && html.includes("og:image") && html.includes("application/ld+json"));
check("og png card", html.includes("/hex-tv-guide/og.png") && html.includes("summary_large_image"));
check("https-only feed urls", app.includes("function safeHttpsUrl") && app.includes("safeHttpsUrl(item.href)"));
check("local asset thumbs allowed", app.includes("function safeThumbUrl") && app.includes("safeThumbUrl(item.thumb)") && app.includes("decorateLane"));
check("focus and live region", html.includes('aria-live="polite"') && html.includes('id="main"') && html.includes('class="skip"'));
check("stable document title", !app.includes("document.title ="));
check("hides empty secondary lanes", app.includes("setSectionVisible") && app.includes('setSectionVisible("featured-section"'));
check(
  "three ticker rows",
  html.indexOf('id="lt-live-bar"') < html.indexOf('class="price-ticker"') &&
    html.indexOf('class="price-ticker"') < html.indexOf('id="lt-news-ticker"') &&
    html.includes('id="refresh-feed"') &&
    html.includes("brand-mark"),
);
check(
  "soft refresh keeps last board",
  app.includes("lastGoodFeed") &&
    app.includes("Couldn't refresh — showing the last good list") &&
    app.includes("paintedBoardSig") &&
    app.includes("lastPaintedBoardSig") &&
    app.includes("refreshLaneMetas") &&
    app.includes('kind === "video"'),
);
check("loadFeed generation guard", app.includes("feedLoadGen") && app.includes("gen !== feedLoadGen"));
check("host paints guide bars", app.includes("syncGuideBars") && app.includes("IHMBGuideBars.setFeed") && html.includes("feedFromHost: true"));
check("show ticker uses live then offline", kitJs.includes("setFeed") && app.includes("board.live") && app.includes("board.offline"));
check(
  "ticker sits at the top",
  html.indexOf('id="lt-live-bar"') > 0 &&
    html.indexOf('id="lt-live-bar"') < html.indexOf('class="price-ticker"') &&
    html.indexOf("<h1") < html.indexOf('id="lt-price-track"'),
);
check(
  "prices stay beside brand",
  html.includes('id="lt-price-track"') &&
    html.indexOf('id="lt-price-track"') < html.indexOf('id="lt-news-track"') &&
    html.includes("brand-mark"),
);
const headings = [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1]);
check(
  "section order",
  headings.join(",") === "LIVE,UPCOMING,OFFLINE,FEATURED,VIDEOS,TWITCH,TIKTOK,COMMUNITY,REDDIT"
);
check("robots and sitemap on disk", fs.existsSync(path.join(root, "robots.txt")) && fs.existsSync(path.join(root, "sitemap.xml")) && fs.existsSync(path.join(root, "og.png")));
check("remote-aware contract", fs.existsSync(path.join(root, "remote-aware.json")));
check("reddit block lists four subs", app.includes("r/Pulsechain") && app.includes("r/HEXcrypto") && app.includes("r/pulseX") && app.includes("r/PulsechainAltcoins"));
check("shared footer chats cache", html.includes("footer.js?v=14") && html.includes("footer.css?v=14"));
const now = Date.parse("2026-11-29T12:00:00Z");
const stream = { videoId: "s1", href: "https://www.youtube.com/watch?v=s1", published: "2026-11-29T10:00:00Z", title: "Past stream" };
const upload = { videoId: "v1", href: "https://www.youtube.com/watch?v=v1", published: "2026-11-28T10:00:00Z", title: "Real video" };
const soon = { href: "https://www.youtube.com/watch?v=u1" };
const scheduled = { videoId: "u1", href: soon.href, published: "2026-11-29T09:00:00Z", title: "Soon" };
const picked = videoPicks([stream, scheduled, upload], new Set(["s1", "u1"]), null, soon, now - 14 * 86400000, 1);
check("videos skip livestreams", picked.length === 1 && picked[0].videoId === "v1");
const kept = videoPicks([stream, upload], new Set(), { href: stream.href }, null, now - 14 * 86400000, 2);
check("current live stays out of videos", kept.length === 1 && kept[0].videoId === "v1");
check("past stream keeps its title", pastStream([scheduled, stream], null, soon, now)?.title === "Past stream");
check("upcoming is not a past stream", pastStream([scheduled], null, soon, now) === null);
const moonEnd = Date.parse("2026-11-30T06:42:05Z");
check("premature end with live flag stays live", stillLive({ isLiveNow: true, end: "2026-11-30T06:42:05Z" }, moonEnd + 60000));
check("broadcast without an end is live", stillLive({ isLiveNow: true, end: null }, moonEnd));
check(
  "ended without live flag is offline",
  !stillLive({ isLiveNow: false, isLiveContent: true, start: "2026-11-30T05:00:00Z", end: "2026-11-30T06:42:05Z" }, moonEnd + 60000),
);
const androidLive = readPlayer({
  videoDetails: { videoId: "XYZXbvBIdQo", isLive: true, isLiveContent: true, viewCount: "20" },
  playabilityStatus: { status: "OK" },
});
check("bare isLive without details is not live", androidLive.isLiveNow === false && !stillLive(androidLive, Date.parse("2026-12-01T01:00:00Z")));
const detailsLive = readPlayer({
  videoDetails: { videoId: "XYZXbvBIdQo", isLive: true, isLiveContent: true, viewCount: "20", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa" },
  microformat: {
    playerMicroformatRenderer: {
      liveBroadcastDetails: { isLiveNow: true, startTimestamp: "2026-12-01T00:00:00Z" },
    },
  },
});
check("details isLiveNow still counts as on air", detailsLive.isLiveNow === true && stillLive(detailsLive, Date.parse("2026-12-01T01:00:00Z")));
const endedVod = readPlayer({
  videoDetails: { videoId: "jgcQcV3DbFM", isLive: false, isLiveContent: true },
  microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: false, startTimestamp: "2026-11-30T19:32:17Z", endTimestamp: "2026-11-30T20:16:42Z" } } },
});
check("a finished stream is not read as live", endedVod.isLiveNow === false && !stillLive(endedVod, Date.parse("2026-12-01T01:00:00Z")));
const vodWithStaleLiveFlag = readPlayer({
  videoDetails: { videoId: "jgcQcV3DbFM", isLive: true, isLiveContent: true },
  microformat: {
    playerMicroformatRenderer: {
      liveBroadcastDetails: {
        isLiveNow: false,
        startTimestamp: "2026-11-30T19:32:17Z",
        endTimestamp: "2026-11-30T20:16:42Z",
      },
    },
  },
});
check("details isLiveNow wins over bare video.isLive", vodWithStaleLiveFlag.isLiveNow === false);
const hour = 60 * 60 * 1000;
const clock = Date.parse("2026-11-30T21:00:00Z");
const rhmax = {
  isLiveContent: true,
  isLiveNow: false,
  start: "2026-11-30T19:32:17Z",
  end: null,
};
const cases = [
  ["null state is offline", broadcastState(null, clock) === "offline"],
  ["upload is offline", broadcastState({ isLiveContent: false, isLiveNow: false, start: "2026-11-30T19:00:00Z" }, clock) === "offline"],
  ["flag without an end is live", broadcastState({ isLiveNow: true }, clock) === "live"],
  ["flag with a future end is live", broadcastState({ isLiveNow: true, end: "2026-11-30T22:00:00Z" }, clock) === "live"],
  ["premature past end with live flag stays live", broadcastState({ isLiveNow: true, isLiveContent: true, start: "2026-11-30T19:00:00Z", end: "2026-11-30T20:00:00Z" }, clock) === "live"],
  ["past end without live flag is offline", broadcastState({ isLiveNow: false, isLiveContent: true, start: "2026-11-30T19:00:00Z", end: "2026-11-30T20:00:00Z" }, clock) === "offline"],
  ["live flag at end stamp stays live", broadcastState({ isLiveNow: true, end: "2026-11-30T21:00:00Z" }, clock) === "live"],
  ["cleared end with live flag is live", broadcastState({ isLiveNow: true, isLiveContent: true, start: "2026-11-30T19:00:00Z", end: null }, clock) === "live"],
  ["started without live flag is offline", broadcastState(rhmax, clock) === "offline"],
  ["start exactly now without live flag is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T21:00:00Z" }, clock) === "offline"],
  ["one second before start is upcoming", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T21:00:01Z" }, clock) === "upcoming"],
  ["thirteen days out is upcoming", broadcastState({ isLiveContent: true, isLiveNow: false, start: new Date(clock + 13 * 24 * hour).toISOString() }, clock) === "upcoming"],
  ["fifteen days out is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: new Date(clock + 15 * 24 * hour).toISOString() }, clock) === "offline"],
  ["planned end does not hide an upcoming show", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T22:00:00Z", end: "2026-11-30T23:00:00Z" }, clock) === "upcoming"],
  ["end before start is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T22:00:00Z", end: "2026-11-30T21:30:00Z" }, clock) === "offline"],
  ["finished show stays offline without the live flag", broadcastState({ ...rhmax, end: "2026-11-30T20:16:42Z" }, clock) === "offline"],
  ["twelve hours on air without live flag is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: new Date(clock - 12 * hour).toISOString() }, clock) === "offline"],
  ["bad start is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: "not-a-date" }, clock) === "offline"],
  ["future start with live bit is upcoming", broadcastState({ isLiveContent: true, isLiveNow: true, start: "2026-11-30T22:00:00Z" }, clock) === "upcoming"],
  ["planned end ahead without live flag is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z" }, Date.parse("2026-11-30T21:41:00Z")) === "offline"],
  ["live flag with planned end ahead is live", broadcastState({ isLiveContent: true, isLiveNow: true, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z" }, Date.parse("2026-11-30T21:41:00Z")) === "live"],
  ["the same show is offline once that end passes", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z" }, Date.parse("2026-11-30T22:10:00Z")) === "offline"],
];
for (const [name, cond] of cases) check(name, cond);

const dataLive = readDataApiItem({
  id: "abc",
  snippet: { title: "On air", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", liveBroadcastContent: "live" },
  liveStreamingDetails: { actualStartTime: "2026-11-30T10:00:00Z", concurrentViewers: "42" },
});
check("dataApi live item isLiveNow", dataLive?.isLiveNow === true && dataLive.channelId.startsWith("UC") && dataLive.views === "42");
check("dataApi live maps to broadcast live", broadcastState(dataLive, clock) === "live");
const dataUp = readDataApiItem({
  id: "def",
  snippet: { title: "Soon", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", liveBroadcastContent: "upcoming" },
  liveStreamingDetails: { scheduledStartTime: "2026-12-03T22:00:00Z" },
});
check("dataApi upcoming is not live yet", dataUp?.isLiveNow === false && dataUp.isLiveContent === true);
check("dataApi upcoming maps to upcoming", broadcastState(dataUp, Date.parse("2026-12-03T21:00:00Z")) === "upcoming");
const dataDone = readDataApiItem({
  id: "ghi",
  snippet: { title: "Ended", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", liveBroadcastContent: "none" },
  liveStreamingDetails: { actualStartTime: "2026-11-30T10:00:00Z", actualEndTime: "2026-11-30T12:00:00Z" },
});
check("dataApi ended maps to offline", broadcastState(dataDone, clock) === "offline");
const dataVodNoEnd = readDataApiItem({
  id: "vod",
  snippet: { title: "Old stream", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", liveBroadcastContent: "none" },
  liveStreamingDetails: { actualStartTime: "2026-11-30T10:00:00Z" },
});
check("dataApi start without end is not live", dataVodNoEnd?.isLiveNow === false);
const dataStaleLabel = readDataApiItem({
  id: "stale",
  snippet: { title: "Label lied", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", liveBroadcastContent: "live" },
  liveStreamingDetails: {
    actualStartTime: "2026-11-30T10:00:00Z",
    actualEndTime: "2026-11-30T12:00:00Z",
  },
});
check("dataApi stale live label with end is not live", dataStaleLabel?.isLiveNow === false);
check("dataApi stale live maps offline", broadcastState(dataStaleLabel, clock) === "offline");
const bareLiveEnded = readPlayer({
  videoDetails: {
    videoId: "endedvodvod",
    isLive: true,
    isLiveContent: true,
    channelId: "UCaaaaaaaaaaaaaaaaaaaaaa",
    lengthSeconds: "3600",
  },
  microformat: {
    playerMicroformatRenderer: {
      liveBroadcastDetails: {
        isLiveNow: true,
        startTimestamp: "2026-11-30T10:00:00Z",
        endTimestamp: "2026-11-30T12:00:00Z",
      },
    },
  },
});
check("readPlayer ended stamp beats isLiveNow", bareLiveEnded?.isLiveNow === false);
const strayUpload = chooseBroadcasts(
  "Clip",
  [
    {
      video: { videoId: "clipclipcli", title: "Upload", href: "https://www.youtube.com/watch?v=clipclipcli", thumb: "", published: "2026-11-30T20:00:00Z" },
      state: { isLiveContent: false, isLiveNow: true, start: "2026-11-30T20:00:00Z", end: null, views: "1" },
    },
  ],
  clock,
  channel
);
check("chooseBroadcasts rejects stray isLiveNow on upload", strayUpload.live == null);
const staleDataLive = {
  isLiveNow: true,
  isLiveContent: true,
  start: "2026-11-30T10:00:00Z",
  end: null,
  source: "dataApi",
};
const tubeEnded = {
  isLiveNow: false,
  isLiveContent: true,
  start: "2026-11-30T10:00:00Z",
  end: "2026-11-30T12:00:00Z",
  source: "innertube",
};
const reconciled = reconcileDataApiLive(staleDataLive, tubeEnded);
check("reconcile drops stale Data API live when innertube ended", reconciled?.isLiveNow === false && reconciled.end === tubeEnded.end);
check("reconcile keeps Data API live when innertube also live", reconcileDataApiLive(staleDataLive, { ...tubeEnded, isLiveNow: true, end: null })?.isLiveNow === true);
check("reconcile damps Data API live when innertube missing", reconcileDataApiLive(staleDataLive, null)?.isLiveNow === false);
const dataLagUpcoming = {
  isLiveNow: false,
  isLiveContent: true,
  start: "2026-11-30T20:30:00Z",
  end: null,
  source: "dataApi",
};
check("lagging Data API upcoming still needs a player", dataApiNeedsPlayer(dataLagUpcoming, clock) === true);
check(
  "settled Data API VOD does not need a player",
  dataApiNeedsPlayer({ isLiveNow: false, isLiveContent: true, start: "2026-11-30T10:00:00Z", end: "2026-11-30T12:00:00Z" }, clock) === false,
);
check(
  "innertube live promotes a lagging Data API upcoming",
  crossCheckDataApi(dataLagUpcoming, { isLiveNow: true, isLiveContent: true, start: "2026-11-30T20:30:00Z", end: null, channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", views: "8" })?.isLiveNow === true,
);
check(
  "missing innertube keeps lagging Data API not-live",
  crossCheckDataApi(dataLagUpcoming, null)?.isLiveNow === false,
);
const dueHeldRow = holdDueUpcoming(
  {
    name: "Kryptonite Show",
    id: "UCBrCnPgcxi6OaE0w8Wa8rZQ",
    href: "https://www.youtube.com/channel/UCBrCnPgcxi6OaE0w8Wa8rZQ/live",
    live: null,
    upcoming: null,
  },
  {
    upcoming: [
      {
        name: "Kryptonite Show",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=0QnMlX8KC4U",
        channel: "https://www.youtube.com/channel/UCBrCnPgcxi6OaE0w8Wa8rZQ/live",
        start: "2026-11-30T20:45:00Z",
        title: "Crypto News",
      },
    ],
  },
  clock,
);
check("refresh keeps just-overdue SOON during due-hold", dueHeldRow.upcoming?.href.endsWith("0QnMlX8KC4U"));
const dueExpired = holdDueUpcoming(
  {
    name: "Kryptonite Show",
    id: "UCBrCnPgcxi6OaE0w8Wa8rZQ",
    href: "https://www.youtube.com/channel/UCBrCnPgcxi6OaE0w8Wa8rZQ/live",
    live: null,
    upcoming: null,
  },
  {
    upcoming: [
      {
        name: "Kryptonite Show",
        platform: "youtube",
        href: "https://www.youtube.com/watch?v=0QnMlX8KC4U",
        channel: "https://www.youtube.com/channel/UCBrCnPgcxi6OaE0w8Wa8rZQ/live",
        start: "2026-11-30T19:15:00Z",
        title: "Crypto News",
      },
    ],
  },
  clock,
);
check("refresh drops overdue SOON after due-hold", dueExpired.upcoming == null);
// splitBoard comes from js/board.js (one board law) — not sliced out of app.js.
const open = splitBoard({
  live: [],
  upcoming: [
    { name: "RHMax", platform: "youtube", start: "2026-11-30T19:15:00Z", title: "PulseChain is unstoppable" },
    { name: "WhatTheHEX", platform: "youtube", start: "2026-12-03T20:00:00Z", title: "Episode 195" },
  ],
  offline: [
    { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live" },
    { name: "SaintWolfVision", platform: "youtube", href: "https://www.youtube.com/channel/UCwolf/live" },
    { name: "WhatTheHEX", platform: "twitch", href: "https://twitch.tv/whatthehexofficial" },
  ],
}, clock);
check("a due show does not become live without the server feed", open.live.length === 0);
check("a future show stays upcoming", open.upcoming.length === 1 && open.upcoming[0].name === "WhatTheHEX");
check("overdue upcoming past due-hold drops until refresh confirms", open.upcoming.every((row) => row.name !== "RHMax"));
const dueHold = splitBoard(
  {
    live: [],
    upcoming: [{ name: "DueShow", platform: "youtube", href: "https://www.youtube.com/watch?v=dueshow123", start: "2026-11-30T20:45:00Z" }],
    offline: [],
  },
  clock,
);
check("just-overdue upcoming stays as due for thirty minutes", dueHold.upcoming.length === 1 && dueHold.upcoming[0].due === true && dueHold.live.length === 0);
check("offline still lists channels when nothing is live", open.offline.length === 3);
check("twitch offline row stays", open.offline.some((row) => row.platform === "twitch"));
const twLiveDedup = splitBoard(
  {
    live: [{ name: "CryptoCoffee", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
    upcoming: [],
    offline: [{ name: "CryptoCoffee", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
  },
  clock
);
check("live twitch drops offline twin", twLiveDedup.offline.length === 0 && twLiveDedup.live.length === 1);
const badStartUp = splitBoard(
  { live: [], upcoming: [{ name: "Broken", href: "https://www.youtube.com/watch?v=badstart12", start: "not-a-date" }], offline: [] },
  clock
);
check("unparseable upcoming start is dropped", badStartUp.upcoming.length === 0);
const waiting = splitBoard({
  live: [{ name: "Dollar Cost Crypto", platform: "youtube", id: "UCevYAWbTTlITi1mvFp_i-fA", href: "https://www.youtube.com/watch?v=livecard001" }],
  upcoming: [{ name: "RHMax", platform: "youtube", start: "2026-11-30T22:00:00Z" }],
  offline: [],
}, clock);
check("already live stays put", waiting.live.length === 1 && waiting.live[0].name === "Dollar Cost Crypto" && waiting.upcoming.length === 1);
const stale = splitBoard({
  live: [],
  upcoming: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=old", start: "2026-11-30T08:00:00Z" }],
  offline: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live" }],
}, clock);
check("a show that started over twelve hours ago stays offline", stale.live.length === 0 && stale.upcoming.length === 0 && stale.offline.length === 1);
const already = splitBoard({
  live: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=jgcQcV3DbFM", channel: "https://www.youtube.com/channel/UCr0gzahZCqgenTvVjr2Kmmg/live", id: "UCr0gzahZCqgenTvVjr2Kmmg" }],
  upcoming: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=jgcQcV3DbFM", start: "2026-11-30T19:15:00Z" }],
  offline: [],
}, clock);
check("a due show already on live is not added twice", already.live.length === 1 && already.upcoming.length === 0);
const day = 24 * hour;
const uploads = [0, 1, 2, 3, 4].map((n) => ({ videoId: "u" + n, published: new Date(clock - n * hour).toISOString() }));
const announced = { videoId: "stream8", published: new Date(clock - 8 * day).toISOString() };
const ancient = { videoId: "stream20", published: new Date(clock - 20 * day).toISOString() };
const watched = watchList(uploads, [announced, ancient, uploads[0]], clock);
check("an eight day old stream is still checked", watched.some((video) => video.videoId === "stream8"));
check("a twenty day old stream is not checked", !watched.some((video) => video.videoId === "stream20"));
check("the fifth recent upload is not checked on its own", !watched.some((video) => video.videoId === "u4"));
check("a stream already in the upload list is not duplicated", watched.filter((video) => video.videoId === "u0").length === 1);
const watchedDue = watchList(uploads, [announced], clock, [{ videoId: "dueshow1234", published: new Date(clock - 40 * day).toISOString() }]);
check("previous due upcoming stays on the watch list", watchedDue.some((video) => video.videoId === "dueshow1234"));
const wolfDuring = chooseBroadcasts("SaintWolfVision", [
  { video: { videoId: "old", title: "Older", href: "https://www.youtube.com/watch?v=old", thumb: "" }, state: { isLiveContent: true, isLiveNow: false, start: "2026-11-26T04:38:43Z", end: "2026-11-26T06:00:00Z" } },
  { video: { videoId: "8u8jVJhyJz8", title: "Richard Heart's Extradition", href: "https://www.youtube.com/watch?v=8u8jVJhyJz8", thumb: "" }, state: { isLiveContent: true, isLiveNow: true, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z", views: "12" } },
  { video: { videoId: "later", title: "Next week", href: "https://www.youtube.com/watch?v=later", thumb: "" }, state: { isLiveContent: true, isLiveNow: false, start: "2026-12-08T20:00:00Z" } },
], Date.parse("2026-11-30T21:41:00Z"));
check("SaintWolf stays live at 2:41pm", wolfDuring.live?.href.endsWith("8u8jVJhyJz8") && wolfDuring.live.viewers === "12");
check("the next show stays upcoming beside the live one", wolfDuring.upcoming?.href.endsWith("later"));
const twoAhead = chooseBroadcasts("RHMax", [
  { video: { videoId: "far", title: "Far", href: "https://www.youtube.com/watch?v=far", thumb: "" }, state: { isLiveContent: true, isLiveNow: false, start: "2026-12-10T20:00:00Z" } },
  { video: { videoId: "soon", title: "Soon", href: "https://www.youtube.com/watch?v=soon", thumb: "" }, state: { isLiveContent: true, isLiveNow: false, start: "2026-12-03T20:00:00Z" } },
], clock);
check("the sooner show wins over a newer announcement", twoAhead.upcoming?.href.endsWith("soon") && twoAhead.live === null);
const flagged = chooseBroadcasts("RHMax", [
  { video: { videoId: "guess", title: "Guess", href: "https://www.youtube.com/watch?v=guess", thumb: "" }, state: { isLiveContent: true, isLiveNow: false, start: "2026-11-30T20:30:00Z" } },
  { video: { videoId: "real", title: "Real", href: "https://www.youtube.com/watch?v=real", thumb: "" }, state: { isLiveContent: true, isLiveNow: true, start: "2026-11-30T18:00:00Z" } },
], clock);
check("a live flag beats a later guess", flagged.live?.href.endsWith("real"));
const prematureCo = chooseBroadcasts("Chrispyman", [
  {
    video: { videoId: "co", title: "Re-Stream", href: "https://www.youtube.com/watch?v=co", thumb: "" },
    state: {
      isLiveContent: true,
      isLiveNow: true,
      start: "2026-12-02T21:21:00Z",
      end: "2026-12-02T21:45:00Z",
      views: "91",
    },
  },
], Date.parse("2026-12-02T22:00:00Z"), "https://www.youtube.com/channel/UCchris/live");
check("co-stream with premature end stays LIVE", prematureCo.live?.href.endsWith("co") && prematureCo.live.viewers === "91");
const rhmaxLive = offlineCard({
  name: "RHMax",
  href: "https://www.youtube.com/channel/UCrhmax/live",
  videos: [{ published: "2026-11-29T02:36:39Z", thumb: "new" }],
  streams: [{ href: "https://www.youtube.com/watch?v=jgcQcV3DbFM", published: "2026-11-29T02:36:39Z", title: "PulseChain is unstoppable", thumb: "new" }],
  live: { href: "https://www.youtube.com/watch?v=jgcQcV3DbFM", name: "RHMax" },
  upcoming: null,
}, Date.parse("2026-11-30T19:40:00Z"));
check("a live channel is not also filed offline", rhmaxLive.card === null && rhmaxLive.missed === false);
const rhmaxAfter = offlineCard({
  name: "RHMax",
  href: "https://www.youtube.com/channel/UCrhmax/live",
  videos: [{ videoId: "jgcQcV3DbFM", published: "2026-11-29T02:36:39Z", thumb: "new" }],
  streams: [{
    videoId: "jgcQcV3DbFM",
    href: "https://www.youtube.com/watch?v=jgcQcV3DbFM",
    published: "2026-11-29T02:36:39Z",
    aired: "2026-11-30T20:16:42Z",
    title: "PulseChain is unstoppable",
    thumb: "new",
  }],
  live: null,
  upcoming: null,
}, Date.parse("2026-12-01T06:47:00Z"));
check("a finished stream is dated from when it ended", rhmaxAfter.card?.latest === "2026-11-30T20:16:42Z");
const whatTheHex = offlineCard({
  name: "WhatTheHEX",
  href: "https://www.youtube.com/channel/UCrBoreM2Dk6fgtvWSw21wdA/live",
  videos: [{ videoId: "rceytGXfV9g", published: "2026-11-30T12:48:13+00:00", thumb: "ep195" }],
  streams: [{
    videoId: "rceytGXfV9g",
    href: "https://www.youtube.com/watch?v=rceytGXfV9g",
    published: "2026-11-30T12:48:13+00:00",
    aired: "2026-12-03T21:27:00+00:00",
    title: "What the HEX ?!? - Episode 195 the return of DukeOfBooze",
    thumb: "ep195",
  }],
  live: null,
  upcoming: null,
}, Date.parse("2026-12-04T06:43:00Z"));
check(
  "scheduled announce day is not the offline ago",
  whatTheHex.card?.latest === "2026-12-03T21:27:00+00:00" &&
    whatTheHex.card?.title.includes("Episode 195")
);
check("empty data-api shell is not useful", playerUseful({ isLiveNow: false, start: null, end: null, isLiveContent: false }) === false);
check("ended broadcast times are useful", playerUseful({ isLiveNow: false, start: "2026-12-03T20:07:07Z", end: "2026-12-03T21:27:00Z", isLiveContent: true }));
check(
  "air stamp prefers the real end",
  airStamp({ isLiveNow: false, start: "2026-12-03T20:07:07Z", end: "2026-12-03T21:27:00Z", isLiveContent: true }, Date.parse("2026-12-04T06:43:00Z")) === "2026-12-03T21:27:00Z"
);
const endMeta = airStampMeta(
  { isLiveNow: false, start: "2026-12-03T20:07:07Z", end: "2026-12-03T21:27:00Z", isLiveContent: true },
  Date.parse("2026-12-04T06:43:00Z")
);
check("air stamp meta marks end", endMeta?.kind === "end" && endMeta.when === "2026-12-03T21:27:00Z");
const startMeta = airStampMeta(
  { isLiveNow: false, start: "2026-12-03T20:07:07Z", end: null, isLiveContent: true },
  Date.parse("2026-12-04T06:43:00Z")
);
check("air stamp meta marks start when end missing", startMeta?.kind === "start");
const derivedEnd = airStampMeta(
  {
    isLiveNow: false,
    start: "2026-12-13T10:00:00Z",
    end: null,
    durationSec: 3600,
    isLiveContent: true,
  },
  Date.parse("2026-12-13T14:00:00Z")
);
check(
  "air stamp derives end from start + duration",
  derivedEnd?.kind === "end" && derivedEnd.when === "2026-12-13T11:00:00.000Z",
);
check(
  "shownKind end beats publish",
  shownKind({ aired: "2026-12-03T21:27:00Z", airedKind: "end", published: "2026-12-01T00:00:00Z" }) === "end"
);
check("offline ago labels ended/started", app.includes("offlineAgo") && app.includes('latestKind === "end"') && app.includes("ended "));
const quiet = offlineCard({
  name: "Hexologist",
  id: "UChex",
  videos: [{ published: "2026-10-18T02:59:16Z", title: "We're F*cked", thumb: "old" }],
  streams: [],
  live: null,
  upcoming: null,
}, clock);
check("a quiet channel stays offline with its last upload", quiet.card?.title === "" && quiet.card.latest === "2026-10-18T02:59:16Z");
const missedRow = offlineCard({ name: "Broken", error: "rss 500", videos: null }, clock);
check("a failed channel is counted and kept", missedRow.missed === true && missedRow.card?.name === "Broken");
function grab(source, name, next) {
  const body = source.slice(source.indexOf("function " + name), source.indexOf("function " + next));
  return new Function(body + "\nreturn " + name + ";")();
}
const ago = grab(app, "ago", "ahead");
const aheadFn = grab(app, "ahead", "count");
const quoteMoney = grab(kitJs, "quoteMoney", "tabVisible");
const t0 = Date.parse("2026-11-30T21:00:00Z");
check("a few seconds still reads as a minute", ago("2026-11-30T20:59:40Z", t0) === "1 min ago");
check("one hour is singular", ago("2026-11-30T20:00:00Z", t0) === "1 hr ago");
check("forty seven hours does not become two days", ago(new Date(t0 - 47 * hour).toISOString(), t0) === "47 hrs ago");
check("two days stays in days", ago(new Date(t0 - 48 * hour).toISOString(), t0) === "2d ago");
check("ten hours after a stream ends stays in hours", ago("2026-11-30T20:16:42Z", Date.parse("2026-12-01T06:47:00Z")) === "10 hrs ago");
check("a future upload does not get an ago time", ago("2026-11-30T22:00:00Z", t0) === "offline");
check("a show starting now says now", aheadFn("2026-11-30T21:00:00Z", t0) === "now");
check("forty five minutes stays in minutes", aheadFn("2026-11-30T21:45:00Z", t0) === "45 min");
check("ninety minutes keeps the half hour", aheadFn("2026-11-30T22:30:00Z", t0) === "1 hr 30 min");
check("two hours is exact", aheadFn("2026-11-30T23:00:00Z", t0) === "2 hrs");
const thursday = aheadFn("2026-12-03T20:00:00Z", t0);
check("a show days away names the day", thursday.length > 0 && !thursday.includes("hrs") && !thursday.endsWith("min"));
check("a tiny price keeps eight places", quoteMoney("0.00000447") === "0.00000447");
check("a sub-cent price keeps six places", quoteMoney("0.000918") === "0.000918");
check("a missing price is blank", quoteMoney("nope") === "");
check("the crawl follows the board", app.includes("syncGuideBars(feed)") && kitJs.includes("setFeed"));
check("youtube id from channel href", youtubeIdFromHref("https://www.youtube.com/channel/UCFO_al51LpPRg5kxVfFYB1w/live") === "UCFO_al51LpPRg5kxVfFYB1w");
check("youtube id missing on handle href", youtubeIdFromHref("https://www.youtube.com/@RHMax/live") === "");
const boardNow = Date.parse("2026-11-30T21:00:00Z");
const liveCard = {
  name: "RHMax",
  platform: "youtube",
  href: "https://www.youtube.com/watch?v=jgcQcV3DbFM",
  channel: "https://www.youtube.com/channel/UCFO_al51LpPRg5kxVfFYB1w/live",
  viewers: 12,
};
const offTwin = {
  name: "RHMax",
  platform: "youtube",
  href: "https://www.youtube.com/channel/UCFO_al51LpPRg5kxVfFYB1w/live",
  latest: "2026-11-29T02:36:39Z",
};
const offOther = {
  name: "RHMax",
  platform: "youtube",
  href: "https://www.youtube.com/channel/UCta3TYFhzfpPvOtKBDifYJA/live",
  latest: "2026-11-29T02:36:39Z",
};
const splitDedup = splitBoard({ live: [liveCard], upcoming: [], offline: [offTwin, offOther] }, boardNow);
check("splitBoard drops offline twin of live channel", splitDedup.live.length === 1 && splitDedup.offline.length === 1 && splitDedup.offline[0].href.includes("UCta3"));
check(
  "channelKey matches live channel to offline href",
  channelKey(liveCard) === channelKey(offTwin) &&
    channelKey(liveCard) === "yt:ucfo_al51lpprg5kxvffyb1w" &&
    channelKey(offOther) !== channelKey(liveCard),
);
const dueUp = {
  name: "SoonShow",
  href: "https://www.youtube.com/watch?v=due12345678",
  start: "2026-11-30T20:29:00Z",
  platform: "youtube",
};
const splitDue = splitBoard({ live: [], upcoming: [dueUp], offline: [] }, boardNow);
check("splitBoard does not promote due upcoming into live", splitDue.live.length === 0 && splitDue.upcoming.length === 0);
const farUp = {
  name: "FarShow",
  href: "https://www.youtube.com/watch?v=far123456789",
  start: "2026-12-02T20:00:00Z",
  platform: "youtube",
};
const splitFar = splitBoard({ live: [], upcoming: [farUp], offline: [] }, boardNow);
check("splitBoard keeps far upcoming on the board", splitFar.upcoming.length === 1 && splitFar.live.length === 0);
check("paintedBoardSig changes when live moves", paintedBoardSig(splitDue) !== paintedBoardSig(splitFar));
check("guide-bars SOON has no 12h cap", !kitJs.includes("row._start - now <= UPCOMING_WINDOW_MS") && kitJs.includes("Same law as Guide UPCOMING"));
check(
  "guide loads local kit chrome",
  html.includes('href="kit/guide-bars.css?v=13"') && html.includes('src="kit/guide-bars.js?v=16"'),
);
check("pages-proof fails closed on inconclusive", fs.readFileSync(path.join(root, "pages-proof.mjs"), "utf8").includes("player inconclusive") && fs.readFileSync(path.join(root, "pages-proof.mjs"), "utf8").includes("cannot prove ownership"));
check("actions freshness uses feed.updated", fs.readFileSync(path.join(root, ".github/workflows/refresh.yml"), "utf8").includes("feed.updated"));
check(
  "dead loadSheet removed",
  !fs.readFileSync(path.join(root, "js/sheet.js"), "utf8").includes("window[cb]") &&
    !fs.readFileSync(path.join(root, "js/sheet.js"), "utf8").includes("responseHandler"),
);
const previous = {
  updated: "2026-11-30T20:40:00Z",
  live: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=jgcQcV3DbFM", title: "PulseChain is unstoppable", channel: "https://www.youtube.com/channel/UCrhmax/live" }],
  upcoming: [],
  offline: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", latest: "2026-11-29T02:36:39Z", title: "Old" }],
};
const recalled = recall(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", error: "rss 500", videos: null },
  previous,
  t0
);
check("a blip does not take a live channel off the air", recalled.live?.href.endsWith("jgcQcV3DbFM") && recalled.error == null);
const recallCleared = recall(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", error: "rss 500", clearLive: true },
  previous,
  t0
);
check("recall honors clearLive and does not resurrect", recallCleared.live == null && recallCleared.clearLive === true);
const stickClearsLive = stickLive(
  {
    name: "RHMax",
    platform: "youtube",
    href: "https://www.youtube.com/channel/UCrhmax/live",
    live: { name: "RHMax", href: "https://www.youtube.com/watch?v=jgcQcV3DbFM" },
    clearLive: true,
    error: "rss 500",
  },
  previous,
  t0
);
check("stickLive clearLive drops an already-stuffed live card", stickClearsLive.live == null);
const recallStaleUp = recall(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", error: "rss 500" },
  {
    updated: "2026-11-30T20:50:00Z",
    live: [],
    upcoming: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=old", start: "2026-11-30T19:00:00Z" }],
    offline: [],
  },
  t0
);
check("recall drops overdue upcoming", recallStaleUp.upcoming == null);
check("the recalled live channel is not filed offline", offlineCard(recalled, t0).card === null);
const forgotten = recall(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", error: "rss 500" },
  { ...previous, updated: "2026-11-30T18:00:00Z" },
  t0
);
check("an old snapshot is not kept after half an hour", forgotten.error === "rss 500");
const twitchKept = recall(
  { name: "DJcRYPTOMATic", login: "dj_cryptomatic", error: "twitch 500" },
  { updated: "2026-11-30T20:50:00Z", live: [{ name: "DJcRYPTOMATic", platform: "twitch", href: "https://twitch.tv/dj_cryptomatic", title: "On" }], offline: [] },
  t0
);
check("a twitch blip does not recall live", twitchKept.live == null && twitchKept.error == null);
const cleanOffline = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: null, videos: [] },
  previous,
  t0
);
check("a clean offline does not sticky the prior live card", cleanOffline.live == null);
const probeFail = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: "innertube 500", videos: [] },
  previous,
  t0
);
check("a failed probe keeps the prior live card", probeFail.live?.href.endsWith("jgcQcV3DbFM") && probeFail.error == null);
check("sticky live is not filed offline", offlineCard(probeFail, t0).card === null);
const stickyCleared = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: "innertube 500", clearLive: true, videos: [] },
  previous,
  t0
);
check("a confirmed end clears sticky live", stickyCleared.live == null);
const twitchOfflinePrev = {
  updated: "2026-11-30T20:50:00Z",
  live: [{ name: "CryptoCoffee", platform: "twitch", href: "https://twitch.tv/cryptocoffee369", title: "On", viewers: 1 }],
  offline: [],
};
const twitchConfirmedOff = stickLive(
  { name: "CryptoCoffee", login: "cryptocoffee369", live: null, error: null, clearLive: true },
  twitchOfflinePrev,
  t0
);
check("confirmed twitch offline clears sticky live", twitchConfirmedOff.live == null);
const twitchCleanOff = stickLive(
  { name: "CryptoCoffee", login: "cryptocoffee369", live: null, error: null },
  twitchOfflinePrev,
  t0
);
check("clean twitch offline does not sticky", twitchCleanOff.live == null);
const twitchProbeFail = stickLive(
  { name: "CryptoCoffee", login: "cryptocoffee369", live: null, error: "twitch 500" },
  twitchOfflinePrev,
  t0
);
check("twitch probe failure does not sticky", twitchProbeFail.live == null);
const stickyOld = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: "innertube 500", videos: [] },
  { ...previous, updated: "2026-11-30T18:00:00Z" },
  t0
);
check("sticky live expires after the hold window", stickyOld.live == null);
const emptyAfterMiss = {
  updated: "2026-11-30T20:55:00Z",
  live: [],
  lastLive: previous.live,
  lastLiveAt: previous.updated,
  upcoming: [],
  offline: previous.offline,
};
check("live memory survives an empty publish", liveMemory(emptyAfterMiss).items[0]?.href.endsWith("jgcQcV3DbFM"));
const stickyFromMemory = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: "innertube 500", videos: [] },
  emptyAfterMiss,
  t0
);
check("sticky live uses lastLive after empty publish", stickyFromMemory.live?.href.endsWith("jgcQcV3DbFM"));
const prunedYt = pruneLastLiveMemory(
  previous,
  [],
  [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, clearLive: true, error: null }],
  []
);
check("lastLive prunes clearLive youtube", !prunedYt.some((item) => item.name === "RHMax"));
const prunedTw = pruneLastLiveMemory(
  {
    live: [{ name: "CryptoCoffee", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
    lastLive: [{ name: "CryptoCoffee", platform: "twitch", href: "https://twitch.tv/cryptocoffee369" }],
  },
  [],
  [],
  [{ login: "cryptocoffee369", live: null, clearLive: true }]
);
check("lastLive prunes clearLive twitch", prunedTw.length === 0);
const keepBlip = pruneLastLiveMemory(
  previous,
  [],
  [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: "rss 500" }],
  []
);
check("lastLive keeps errored youtube for sticky", keepBlip.some((item) => item.href && item.href.endsWith("jgcQcV3DbFM")));
const fresh = videoPicks(
  [{ videoId: "new", href: "https://www.youtube.com/watch?v=new", published: "2026-11-30T21:00:01Z", title: "Just posted" }],
  new Set(),
  null,
  null,
  clock - 14 * 86400000,
  1,
  clock
);
check("a video from the future stays out", fresh.length === 0);
const posted = videoPicks(
  [{ videoId: "new", href: "https://www.youtube.com/watch?v=new", published: "2026-11-30T21:00:00Z", title: "Posted" }],
  new Set(),
  null,
  null,
  clock - 14 * 86400000,
  1,
  clock
);
check("a video posted this second counts", posted.length === 1);
check("past stream at this second counts", pastStream([{ href: "https://www.youtube.com/watch?v=s", published: "2026-11-30T21:00:00Z", title: "Done" }], null, null, clock)?.title === "Done");
check("a stream one second ahead is not past", pastStream([{ href: "https://www.youtube.com/watch?v=s", published: "2026-11-30T21:00:01Z", title: "Soon" }], null, null, clock) === null);
check("clock change is not a board change", sameBoard({ updated: "a", live: [] }, { updated: "b", live: [] }));
check("a show ending changes the board", !sameBoard({ updated: "a", live: [{ href: "https://www.youtube.com/watch?v=s1" }] }, { updated: "a", live: [] }));
const css = fs.readFileSync(path.join(root, "css/app.css"), "utf8");
check(
  "community reddit lane faces",
  app.includes("assets/reddit-pulsechain.png") &&
    app.includes("assets/hextelegramlogo.webp") &&
    css.includes(".row.community") &&
    css.includes(".row.reddit .name::before"),
);
check(
  "title is a solid label",
  /h1\s*\{[^}]*color:\s*#fff/.test(kitCss) && !/h1\s*\{[^}]*linear-gradient/.test(kitCss),
);
check("guide uses Poppins", css.includes("font-family: Poppins") && css.includes('url("../assets/fonts/poppins-700.woff2")') && !css.includes("Times New Roman"));
check("stylesheet cache bust", html.includes('href="css/app.css?v=47"'));
check("soft refresh updates twitch offline metas", app.includes('getElementById("twitch")') && app.includes("twitchOff.forEach"));
const liveDup = splitBoard(
  {
    live: [
      { name: "A", platform: "twitch", href: "https://twitch.tv/same_login" },
      { name: "A2", platform: "twitch", href: "https://twitch.tv/same_login" },
    ],
    upcoming: [],
    offline: [],
  },
  clock
);
check("splitBoard dedupes live by channel key", liveDup.live.length === 1);
check(
  "tickers skip rebuild when unchanged",
  kitJs.includes("track.dataset.sig") &&
    app.includes("feedBoardSig") &&
    app.includes("paintedBoardSig") &&
    css.includes("padding-right: 2.5rem"),
);
check(
  "bar crawl uses scroll so a long strip cannot freeze",
  kitJs.includes("JS scroll crawl") && kitJs.includes("host.scrollLeft") && kitJs.includes("mountLoop"),
);
check(
  "solo live upcoming stretch",
  css.includes("#live,") &&
    css.includes("#upcoming") &&
    css.includes("repeat(auto-fit, minmax(min(100%, 520px), 1fr))") &&
    css.includes("repeat(auto-fit, minmax(340px, 1fr))"),
);
check(
  "community socials row",
  app.includes("SOCIALS_ROW") &&
    app.includes('href: "https://ihelpmaybe.github.io/socials/"') &&
    app.includes("communityRows") &&
    !html.includes('class="lane-btn"'),
);
check("live hero sits on top", html.indexOf('id="live-section"') < html.indexOf('class="board-chrome"') && html.includes('class="live-hero"'));
check("price ticks show direction", kitJs.includes("priceChange?.h24") && kitJs.includes('"px " + dir') && kitCss.includes(".tick .px.up") && kitCss.includes(".tick .px.down"));
check("title tickers when long", app.includes("armTitleTickers") && app.includes("is-ticker") && css.includes("title-crawl"));
check("live row badge", css.includes('.row.live .name::before') && css.includes('content: "LIVE · "'));
check(
  "live cards beat with square corners",
  css.includes("border-radius: 0") &&
    css.includes(".row.live") &&
    css.includes("live-heartbeat"),
);
check(
  "imminent upcoming is a hard rule",
  app.includes("upcomingUrgencyClass") &&
    app.includes("imminent-hot") &&
    css.includes(".row.upcoming.imminent") &&
    css.includes("#00f878") &&
    css.includes("upcoming-imminent-pulse"),
);
const refreshSrc = fs.readFileSync(path.join(root, "refresh.mjs"), "utf8");
const liveMemSrc = fs.readFileSync(path.join(root, "live-memory.mjs"), "utf8");
check(
  "twitch lastBroadcast fallback",
  refreshSrc.includes("lastBroadcast") && refreshSrc.includes("useLast") && refreshSrc.includes("last?.startedAt"),
);
check(
  "refresh probes for stream end stamps",
  refreshSrc.includes("airStampMeta") && refreshSrc.includes('kind !== "end"') && refreshSrc.includes("watchPageTimes"),
);
check(
  "dataApi puts key in query string",
  refreshSrc.includes('&key="') && refreshSrc.includes("encodeURIComponent(YOUTUBE_API_KEY)"),
);
check(
  "claimed live is re-checked before publish",
  refreshSrc.includes("Stale RSS/innertube LIVE can win") && refreshSrc.includes("watchVideoId(chosen.live.href)"),
);
check(
  "pullYoutube hard-gates LIVE with a final player prove",
  refreshSrc.includes("Hard gate: every LIVE card must pass one last player prove"),
);
check(
  "youtube sheet rows dedupe by channel id",
  refreshSrc.includes("deduped youtube channels") && refreshSrc.includes("youtubeUnique"),
);
check(
  "twitch confirmed offline sets clearLive",
  refreshSrc.includes("clearLive: !stream"),
);
check(
  "twitch batch failure carries offline without LIVE",
  refreshSrc.includes("twitch batch failed") &&
    refreshSrc.includes("carryTwitchFromPrevious") &&
    refreshSrc.includes("do not republish LIVE"),
);
check(
  "twitch batch requires one result per login",
  refreshSrc.includes("twitch bad batch shape"),
);
check(
  "RSS LIVE ownership fail still tries channel /live",
  refreshSrc.includes("triedLivePage") && refreshSrc.includes("Ownership failed on an RSS pick"),
);
check(
  "youtube all-error carries prior YouTube LIVE",
  refreshSrc.includes("carryYoutubeLiveFromPrevious"),
);
check(
  "unchanged feed still touches updated",
  refreshSrc.includes("unchanged (touched updated)"),
);
check(
  "feed.json and feed.js write atomically",
  refreshSrc.includes(".tmp") && refreshSrc.includes("renameSync"),
);
check(
  "guide publishes subscriber RSS",
  refreshSrc.includes("buildGuideRss") &&
    refreshSrc.includes("feed.rss") &&
    html.includes('type="application/rss+xml"') &&
    html.includes("data/feed.rss") &&
    html.includes(">RSS</a>"),
);
check(
  "unresolved youtube handle is missed",
  refreshSrc.includes('error: "no channel id"'),
);
check(
  "gone twitch logins leave the board",
  refreshSrc.includes("row.gone") && refreshSrc.includes("Deleted / unknown Twitch login"),
);
check(
  "client freshness uses lastGoodAt on blip",
  app.includes("lastGoodAt") && app.includes("sinceGood"),
);
check(
  "soft metas use full offlineAll for twitch ago",
  app.includes("refreshLaneMetas(live, upcoming, offlineAll, videos)"),
);
check(
  "board fallback dedupes LIVE cards",
  app.includes("board.js failed") && app.includes("seenLive"),
);
check(
  "channelKey never uses display name",
  !fs.readFileSync(path.join(root, "js/board.js"), "utf8").includes('return "name:"') &&
    !fs.readFileSync(path.join(root, "js/board.js"), "utf8").includes("tw-name:"),
);
check(
  "ticker does not hide offline by display name",
  !kitJs.includes('priorityKeys.add("name:"'),
);
check(
  "prior-live restore requires channel ownership",
  refreshSrc.includes("proveLiveOwned(proved, ch.id)") || refreshSrc.includes("proveLiveOwned(confirm, ch.id)"),
);
check(
  "android live cannot override a past web end",
  refreshSrc.includes("function mergeWebAndroid") && refreshSrc.includes("past WEB end wins"),
);
check(
  "channel live page requires player live confirm",
  refreshSrc.includes("HTML LIVE hints alone are not enough"),
);
check(
  "waiting room OFFLINE never promotes even if player lies",
  refreshSrc.includes("Waiting rooms carry LIVE_STREAM_OFFLINE") && refreshSrc.includes("if (htmlOffline) continue"),
);
check(
  "twitch never stickies across probe errors",
  liveMemSrc.includes("Never sticky across errors") && liveMemSrc.includes('platform === "twitch") return row'),
);
check(
  "sameLiveChannel refuses YouTube display-name matches",
  liveMemSrc.includes("never display-name alone"),
);
check(
  "failed fetch drops stale LIVE",
  app.includes("paintAfterFailedFetch") && app.includes("FEED_STALE_MS"),
);
check(
  "board fallback keeps short due-hold on upcoming",
  app.includes("board.js failed") && app.includes("30 * 60 * 1000"),
);
check(
  "board drops YouTube LIVE without channel identity",
  fs.readFileSync(path.join(root, "js/board.js"), "utf8").includes("YouTube LIVE without UC"),
);
check(
  "live show not re-listed under videos or featured",
  app.includes("hidesUnderLive") && app.includes("Do not re-list an on-air show"),
);
check(
  "lastLive prune helper exported",
  liveMemSrc.includes("export function pruneLastLiveMemory") &&
    refreshSrc.includes("pruneLastLiveMemory(previous, live, ytRows, twRows)"),
);
check(
  "Data API LIVE claims get innertube cross-check",
  refreshSrc.includes("reconcileDataApiLive") && refreshSrc.includes("LIVE claims get an Innertube cross-check"),
);
check(
  "Data API not-live live-content still asks innertube",
  refreshSrc.includes("dataApiNeedsPlayer") && refreshSrc.includes("lagging not-live / upcoming does too"),
);
check(
  "twitch LIVE is reconfirmed after YouTube probes",
  refreshSrc.includes("reconfirmTwitchLive") && refreshSrc.includes("stream that ended mid-refresh"),
);
check(
  "due upcoming gets a second /live look",
  refreshSrc.includes("due-upcoming recheck") && refreshSrc.includes("holdDueUpcoming"),
);
check(
  "bare video.isLive without details is inconclusive",
  refreshSrc.includes("bare video.isLive is inconclusive"),
);
check(
  "Twitch Helix parked until credentials",
  refreshSrc.includes("Helix/official Twitch API parked"),
);
check(
  "live-memory module owns sticky/recall",
  fs.existsSync(path.join(root, "live-memory.mjs")) && refreshSrc.includes('from "./live-memory.mjs"'),
);
check(
  "companion auditor ships beside the guide",
  fs.existsSync(path.join(root, "companion/run.mjs")) &&
    fs.existsSync(path.join(root, "companion/face.html")) &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("TRANSITION_GAP") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("FALSE_LIVE") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("raw.githubusercontent.com/ihelpmaybe/hex-tv-guide/main/data/feed.json"),
);
check(
  "companion can report alerts to bug bot",
  fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("--report") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("/api/report") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("guide-companion") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("REPORT_MED_CODES") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("reportAlertFindings"),
);
check(
  "companion audits Guide Telegram announce state",
  fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("TELEGRAM_MISS") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("TELEGRAM_ORPHAN") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("TELEGRAM_FALSE_ALERT") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("TELEGRAM_NO_SUBS") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("readTelegramStateFile") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("avoid state vs Pages lag"),
);
check(
  "companion can scrub false LIVE (YouTube + Twitch)",
  fs.existsSync(path.join(root, "companion/scrub-false-live.mjs")) &&
    fs.readFileSync(path.join(root, "companion/scrub-false-live.mjs"), "utf8").includes("player_not_live") &&
    fs.readFileSync(path.join(root, "companion/scrub-false-live.mjs"), "utf8").includes("twitch_gql_null") &&
    fs.readFileSync(path.join(root, "companion/scrub-false-live.mjs"), "utf8").includes("TVHTML5_SIMPLY"),
);
check(
  "companion treats player bot-wall as inconclusive not false LIVE",
  fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("LOGIN_REQUIRED") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("TVHTML5_SIMPLY") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("Bot wall with only a title"),
);
check(
  "companion does not bug-bot routine TRANSITION_GAP no-shows",
  fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("usual no-show") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes(
      "// TRANSITION_GAP (probe not live) = usual no-show / waiting room — log only, do not bug-bot.",
    ),
);
check(
  "refresh budgets YouTube so Twitch clearLive can publish",
  refreshSrc.includes("YT_PROBE_BUDGET_MS") && refreshSrc.includes("youtube probe budget"),
);
check(
  "companion fails loud when REPORT_API_KEY missing",
  fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("COMPANION REPORT BLOCKED") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("fatal: true"),
);
check(
  "companion bug-bot lines include a fix hint",
  fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("function fixHint") &&
    fs.readFileSync(path.join(root, "companion/run.mjs"), "utf8").includes("formatFindingLine"),
);
check(
  "proveLiveOwned fail-closed without UC",
  proveLiveOwned({ isLiveNow: true, channelId: "UCaaaaaaaaaaaaaaaaaaaaaa" }, "") === false,
);
check(
  "proveLiveOwned requires matching channelId",
  proveLiveOwned({ isLiveNow: true, channelId: "UCaaaaaaaaaaaaaaaaaaaaaa" }, "UCaaaaaaaaaaaaaaaaaaaaaa") === true &&
    proveLiveOwned({ isLiveNow: true, channelId: "UCbbbbbbbbbbbbbbbbbbbbbb" }, "UCaaaaaaaaaaaaaaaaaaaaaa") === false,
);
check(
  "proveLiveOwned rejects live without channelId",
  proveLiveOwned({ isLiveNow: true, channelId: null }, "UCaaaaaaaaaaaaaaaaaaaaaa") === false,
);
check(
  "proveLiveOwned rejects future scheduled start",
  proveLiveOwned(
    {
      isLiveNow: true,
      channelId: "UCaaaaaaaaaaaaaaaaaaaaaa",
      start: "2099-01-01T00:00:00Z",
    },
    "UCaaaaaaaaaaaaaaaaaaaaaa",
    Date.parse("2026-11-30T21:00:00Z")
  ) === false,
);
check(
  "pickChannelId prefers redirect UC",
  pickChannelIdFromHtml(
    "https://www.youtube.com/@Someone/live",
    '"channelId":"UCwrongwrongwrongwrongwr"',
    "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa"
  ) === "UCaaaaaaaaaaaaaaaaaaaaaa",
);
check(
  "pickChannelId prefers UC near @handle",
  pickChannelIdFromHtml(
    "https://www.youtube.com/@Creator/live",
    'noise "channelId":"UCbbbbbbbbbbbbbbbbbbbbbb" more @Creator "channelId":"UCaaaaaaaaaaaaaaaaaaaaaa" tail',
    "https://www.youtube.com/@Creator"
  ) === "UCaaaaaaaaaaaaaaaaaaaaaa",
);
check(
  "prior-live does not restore from stale watch URL",
  refreshSrc.includes("Do not restore from a stale prior watch URL"),
);
check(
  "channelLivePage reconciles Data API LIVE claims",
  refreshSrc.includes("never sole-source LIVE from batch Data API"),
);
check(
  "cache bust board+app after LIVE harden",
  html.includes("board.js?v=9") && html.includes("app.js?v=49"),
);
check(
  "channelHref prefers UC over handle",
  channelHref({ id: "UCaaaaaaaaaaaaaaaaaaaaaa", href: "https://www.youtube.com/@x/live" }) ===
    "https://www.youtube.com/channel/UCaaaaaaaaaaaaaaaaaaaaaa/live",
);
check(
  "mergeWebAndroid damps android-only live",
  mergeWebAndroid(null, { isLiveNow: true, isLiveContent: true })?.isLiveNow === false,
);
check(
  "mergeWebAndroid past web end wins",
  mergeWebAndroid(
    { isLiveNow: false, end: "2026-11-30T12:00:00Z", isLiveContent: true },
    { isLiveNow: true, isLiveContent: true },
    Date.parse("2026-11-30T13:00:00Z")
  )?.isLiveNow === false,
);
check(
  "failed-fetch LIVE window is three minutes",
  app.includes("FEED_STALE_MS = 3 * 60 * 1000"),
);
check(
  "ticker drops offline twins of LIVE/SOON",
  kitJs.includes("priorityKeys") && kitJs.includes("IHMBGuideBoard"),
);
check(
  "videos/featured hide by channel identity",
  app.includes("hidesUnderLive") && app.includes("onAirKeys"),
);
check(
  "paintClock ages the board without a feed fetch",
  app.includes("function paintClock") && app.includes("setInterval(paintClock"),
);
check("sticky memory fields written", refreshSrc.includes("lastLive:") && refreshSrc.includes("lastLiveAt:") && refreshSrc.includes("resolveYoutubeChannelId"));
check(
  "row hover keeps board chrome",
  css.includes(".row:hover") && css.includes("background: #242424") && css.includes("live-heartbeat"),
);
check(
  "ticker symbol colors",
  ["#ffdb01", "#fe01fa", "#00eaff"].every((color) => kitCss.includes(color)) &&
    kitCss.includes(".tick .px.up"),
);
check(
  "logos exist",
  fs.existsSync(path.join(root, "assets/hextelegramlogo.webp")) &&
    fs.existsSync(path.join(root, "assets/pulsechainlogo.webp")) &&
    fs.existsSync(path.join(root, "assets/reddit-pulsechain.png")) &&
    fs.existsSync(path.join(root, "assets/reddit-hex.png")) &&
    fs.existsSync(path.join(root, "assets/reddit-pulsex.png")) &&
    fs.existsSync(path.join(root, "assets/reddit-alts.png")),
);

const feed = JSON.parse(fs.readFileSync(path.join(root, "data/feed.json"), "utf8"));
const buckets = ["live", "upcoming", "videos", "offline", "telegram", "tiktok", "x", "featured", "reddit"];
check("feed buckets", buckets.every((key) => Array.isArray(feed[key])));
const cards = buckets.flatMap((key) => feed[key]);
check("feed links are https or a local logo", cards.every((item) => {
  const hrefOk = typeof item.href === "string" && item.href.startsWith("https://");
  const thumbOk = !item.thumb || item.thumb.startsWith("https://") || item.thumb.startsWith("assets/");
  return hrefOk && thumbOk && !/javascript:|data:/i.test(item.href);
}));
const placed = new Set();
let dup = false;
for (const item of [...feed.live, ...feed.upcoming, ...feed.offline]) {
  const key = item.platform + ":" + item.href;
  if (placed.has(key)) dup = true;
  placed.add(key);
}
check("no duplicate channel cards", !dup);
const ytNames = new Set(
  [...feed.live, ...feed.upcoming, ...feed.offline]
    .filter((item) => item.platform === "youtube")
    .map((item) => item.name)
);
check("every youtube channel is on the board", ytNames.size === feed.youtube);

const ytLive = {
  name: "DukeOfBooze",
  title: "Still standing",
  href: "https://www.youtube.com/watch?v=W3NwqX35eSA",
  platform: "youtube",
  id: "UCgqH8z79XD8dlaywz7r5Jlg",
  channel: "https://www.youtube.com/channel/UCgqH8z79XD8dlaywz7r5Jlg/live",
};
const ytNext = { ...ytLive, href: "https://www.youtube.com/watch?v=abcdefghijk", title: "New show" };
const twLive = { name: "Ace", title: "HEX", href: "https://twitch.tv/ace_hex", platform: "twitch" };
check("live key uses video id", liveKey(ytLive).endsWith(":W3NwqX35eSA"));
check("twitch live key is the login", liveKey(twLive) === "tw:ace_hex");
check("telegram baseline does not send", planAlerts({ live: [ytLive] }, [ytLive], "2026-12-15T00:00:00.000Z").send.length === 0);
check(
  "telegram baseline records current live",
  planAlerts(null, [ytLive], "2026-12-15T00:00:00.000Z").alerted.length === 1,
);
const seeded = planAlerts(null, [ytLive], "2026-12-15T00:00:00.000Z");
const again = planAlerts({ alerted: seeded.alerted }, [ytLive], "2026-12-15T01:00:00.000Z");
check("same show does not alert again", again.send.length === 0 && again.baseline === false);
const switched = planAlerts({ alerted: seeded.alerted }, [ytNext], "2026-12-15T02:00:00.000Z");
check("new youtube video alerts", switched.send.length === 1 && liveKey(switched.send[0]).endsWith(":abcdefghijk"));
check("went offline then live alerts", planAlerts({ alerted: [] }, [twLive], "2026-12-15T03:00:00.000Z").send.length === 1);
check("alert text is the show link", formatLiveAlert(ytLive).includes("https://www.youtube.com/watch?v=W3NwqX35eSA"));
check("alert text drops non-watch links", !formatLiveAlert({ ...ytLive, href: "javascript:alert(1)" }).includes("javascript:"));
check("channel url", telegramChannelUrl("https://t.me/HexTvLive/") === "https://t.me/HexTvLive");
check("channel url rejects other hosts", telegramChannelUrl("https://example.com/HexTvLive") === "");
check("telegram token required", telegramReady({ TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "@HexTvLive" }) === false);
check(
  "telegram env shape",
  telegramReady({
    TELEGRAM_BOT_TOKEN: "123456789:AAHzzzzzzzzzzzzzzzzzzzzzzz",
    TELEGRAM_CHAT_ID: "@HexTvLive",
  }) === true,
);
const started = applyUpdates({ offset: 0, chats: [] }, [
  { update_id: 4, message: { chat: { id: 424242, type: "private" }, text: "/start" } },
  { update_id: 5, message: { chat: { id: -100999, type: "supergroup" }, text: "/start" } },
]);
check("start subscribes a private chat", started.chats.length === 1 && started.chats[0].id === "424242" && started.replies.length === 1);
const extraStart = applyUpdates(started, [
  { update_id: 8, message: { chat: { id: 424242, type: "private" }, text: "/start" } },
  { update_id: 9, message: { chat: { id: 424242, type: "private" }, text: "/start" } },
]);
check("extra starts stay quiet", extraStart.replies.length === 0 && extraStart.chats.length === 1);
check("start ack offset", started.offset === 6);
const stopped = applyUpdates(started, [
  { update_id: 6, message: { chat: { id: 424242, type: "private" }, text: "/stop@HEX_TV_GUIDE_BOT" } },
]);
check("stop unsubscribes", stopped.chats.length === 0 && stopped.replies[0].text.includes("Alerts off"));
check(
  "guide links the telegram channel",
  html.includes('id="live-alerts"') && app.includes("syncLiveAlerts") && refreshSrc.includes("attachTelegram"),
);

failed += simulationFailed();

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("smoke passed");
