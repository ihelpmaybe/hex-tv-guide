// Parser and page checks. No network. Run: node smoke.mjs
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { pastStream, videoPicks, stillLive, broadcastState, watchList, chooseBroadcasts, offlineCard, recall, stickLive, readPlayer, readDataApiItem, sameBoard, playerUseful, airStamp } from "./refresh.mjs";
import { simulationFailed } from "./sim.mjs";

const require = createRequire(import.meta.url);
const root = path.dirname(fileURLToPath(import.meta.url));
const { youtubeChannel, twitchChannel, telegramLink, tiktokLink, xLink, featuredLink, classifyRows, feedFromTabs } = require("./js/sheet.js");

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
check("no local forms warehouse", !html.includes("docs.google.com/forms"));
check("no twitter unblock form", !html.includes("Request Twitter unblock"));
check("price starts on the pair", app.includes("0xf1f4ee610b2babb05c635f726ef8b0c568c8dc65"));
check("price ticker quotes", ["$PLS", "$HEX", "$PLSX", "$PRVX"].every((name) => app.includes('label: "' + name + '"')));
check("page reads the feed", html.includes('src="data/feed.js?v=4"') && html.includes('src="js/app.js?v=36"') && html.includes('id="status-ticker"') && html.includes('brand-mark'));
check(
  "idle tab pauses polls",
  app.includes("tabVisible") &&
    app.includes("visibilitychange") &&
    app.includes("PRICE_MS") &&
    app.includes("softRefresh"),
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
  html.indexOf('id="ticker"') < html.indexOf('class="price-ticker"') &&
    html.indexOf('class="price-ticker"') < html.indexOf('id="status-ticker"') &&
    html.includes('id="refresh-feed"') &&
    html.includes("Community livestreams") &&
    html.includes("brand-mark"),
);
check("soft refresh keeps last board", app.includes("lastGoodFeed") && app.includes("Couldn't refresh — showing the last good list"));
check("channel ticker keeps offline crawl while live", app.includes("liveItems.concat(offlineItems)"));
const tickerFn = app.slice(app.indexOf("function paintTicker"), app.indexOf("function splitBoard"));
check("show ticker uses live then offline", tickerFn.includes("board.offline") && tickerFn.includes("board.live") && !tickerFn.includes("feed.videos"));
check("ticker sits at the top", html.indexOf('id="ticker"') > 0 && html.indexOf('id="ticker"') < html.indexOf('class="price-ticker"') && html.indexOf("<h1") < html.indexOf('id="price-track"'));
check("prices stay beside brand", html.includes('id="price-track"') && html.indexOf('id="price-track"') < html.indexOf('id="status-track"') && app.includes("getElementById(\"price-track\")"));
const headings = [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1]);
check(
  "section order",
  headings.join(",") === "LIVE,UPCOMING,OFFLINE,FEATURED,VIDEOS,TWITCH,TIKTOK,COMMUNITY,REDDIT"
);
check("robots and sitemap on disk", fs.existsSync(path.join(root, "robots.txt")) && fs.existsSync(path.join(root, "sitemap.xml")) && fs.existsSync(path.join(root, "og.png")));
check("remote-aware contract", fs.existsSync(path.join(root, "remote-aware.json")));
check("reddit block lists four subs", app.includes("r/Pulsechain") && app.includes("r/HEXcrypto") && app.includes("r/pulseX") && app.includes("r/PulsechainAltcoins"));
check("shared footer chats cache", html.includes("footer.js?v=4") && html.includes("footer.css?v=3"));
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
check("a bare live flag counts as on air", androidLive.isLiveNow === true && stillLive(androidLive, Date.parse("2026-12-01T01:00:00Z")));
const endedVod = readPlayer({
  videoDetails: { videoId: "jgcQcV3DbFM", isLive: false, isLiveContent: true },
  microformat: { playerMicroformatRenderer: { liveBroadcastDetails: { isLiveNow: false, startTimestamp: "2026-11-30T19:32:17Z", endTimestamp: "2026-11-30T20:16:42Z" } } },
});
check("a finished stream is not read as live", endedVod.isLiveNow === false && !stillLive(endedVod, Date.parse("2026-12-01T01:00:00Z")));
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
  ["early live flag wins", broadcastState({ isLiveContent: true, isLiveNow: true, start: "2026-11-30T22:00:00Z" }, clock) === "live"],
  ["planned end ahead without live flag is offline", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z" }, Date.parse("2026-11-30T21:41:00Z")) === "offline"],
  ["live flag with planned end ahead is live", broadcastState({ isLiveContent: true, isLiveNow: true, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z" }, Date.parse("2026-11-30T21:41:00Z")) === "live"],
  ["the same show is offline once that end passes", broadcastState({ isLiveContent: true, isLiveNow: false, start: "2026-11-30T20:42:41Z", end: "2026-11-30T22:09:41Z" }, Date.parse("2026-11-30T22:10:00Z")) === "offline"],
];
for (const [name, cond] of cases) check(name, cond);

const dataLive = readDataApiItem({
  id: "abc",
  snippet: { title: "On air", channelId: "UCaaaaaaaaaaaaaaaaaaaaaa", liveBroadcastContent: "live" },
  liveStreamingDetails: { actualStartTime: "2026-12-03T01:00:00Z", concurrentViewers: "42" },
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
const splitSrc = app.slice(app.indexOf("function splitBoard"), app.indexOf("function render"));
const splitBoard = new Function(splitSrc + "\nreturn splitBoard;")();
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
check("a due show moves to live on the open page", open.live.length === 1 && open.live[0].name === "RHMax");
check("a future show stays upcoming", open.upcoming.length === 1 && open.upcoming[0].name === "WhatTheHEX");
check("the live channel leaves the offline list", open.offline.length === 2 && open.offline.every((row) => row.name !== "RHMax"));
check("twitch offline row stays", open.offline.some((row) => row.platform === "twitch"));
const waiting = splitBoard({
  live: [{ name: "Dollar Cost Crypto", platform: "youtube" }],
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
  live: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=jgcQcV3DbFM" }],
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
const quoteMoney = grab(app, "money", "card");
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
check("the crawl follows the board", app.includes("paintTicker(board)"));
const previous = {
  updated: "2026-11-30T20:40:00Z",
  live: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/watch?v=jgcQcV3DbFM", title: "PulseChain is unstoppable" }],
  upcoming: [],
  offline: [{ name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", latest: "2026-11-29T02:36:39Z", title: "Old" }],
};
const recalled = recall(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", error: "rss 500", videos: null },
  previous,
  t0
);
check("a blip does not take a live channel off the air", recalled.live?.href.endsWith("jgcQcV3DbFM") && recalled.error == null);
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
check("a twitch blip keeps the live card", twitchKept.live?.platform === "twitch" && twitchKept.error == null);
const silentMiss = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: null, videos: [] },
  previous,
  t0
);
check("a silent miss keeps the prior live card", silentMiss.live?.href.endsWith("jgcQcV3DbFM"));
check("sticky live is not filed offline", offlineCard(silentMiss, t0).card === null);
const stickyCleared = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: null, clearLive: true, videos: [] },
  previous,
  t0
);
check("a confirmed end clears sticky live", stickyCleared.live == null);
const stickyOld = stickLive(
  { name: "RHMax", platform: "youtube", href: "https://www.youtube.com/channel/UCrhmax/live", live: null, error: null, videos: [] },
  { ...previous, updated: "2026-11-30T18:00:00Z" },
  t0
);
check("sticky live expires after the hold window", stickyOld.live == null);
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
check("title uses HEX gradient", /h1\s*\{[^}]*background:\s*linear-gradient/.test(css) && css.includes("color: transparent"));
check("guide uses Poppins", css.includes("font-family: Poppins") && css.includes('url("../assets/fonts/poppins-700.woff2")') && !css.includes("Times New Roman"));
check("stylesheet cache bust", html.includes('href="css/app.css?v=36"'));
check(
  "tickers skip rebuild when unchanged",
  app.includes("track.dataset.sig") &&
    app.includes("feedBoardSig") &&
    app.includes("titleDelay") &&
    css.includes("padding-right: 2.5rem"),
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
check("price ticks show direction", app.includes('priceChange?.h24') && app.includes('"px " + dir') && css.includes(".tick .px.up") && css.includes(".tick .px.down"));
check("title tickers when long", app.includes("armTitleTickers") && app.includes("is-ticker") && css.includes("title-crawl"));
check("live row badge", css.includes('.row.live .name::before') && css.includes('content: "LIVE · "'));
check("live cards heartbeat", css.includes("live-heartbeat") && css.includes(".row.live") && css.includes("upcoming-pulse"));
check(
  "imminent upcoming green pulse",
  app.includes("upcomingUrgencyClass") &&
    app.includes("imminent-hot") &&
    css.includes("upcoming-imminent-pulse") &&
    css.includes("upcoming-imminent-hot-pulse") &&
    css.includes('.row.upcoming.imminent'),
);
const refreshSrc = fs.readFileSync(path.join(root, "refresh.mjs"), "utf8");
check(
  "twitch lastBroadcast fallback",
  refreshSrc.includes("lastBroadcast") && refreshSrc.includes("useLast") && refreshSrc.includes("last?.startedAt"),
);
check("row hover brightens", css.includes(".row:hover") && css.includes("scale(1.03)") && !css.includes(".row:hover { opacity"));
check("ticker symbol colors", ["#ffdb01", "#fe01fa", "#00eaff", "#00f878", "#fd8917", "#148bf6"].every((color) => css.includes(color)));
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

failed += simulationFailed();

if (failed) {
  console.error(failed + " failed");
  process.exit(1);
}
console.log("smoke passed");
