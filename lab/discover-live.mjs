// Discover currently-live channels for the lab roster. Lab only.
import { channelLivePage, pullYoutube } from "../refresh.mjs";

const curated = [
  { name: "NASA", id: "UCLA_DiR1FfKNvjuUpBHmylQ" },
  { name: "Sky News", id: "UCoMdktPbSTixAyNGwb-UYkQ" },
  { name: "ABC News", id: "UCBi2mrWuNuyYy4gbM6fU18Q" },
  { name: "France 24", id: "UCQfwfsi5VrQ8yKZ-UWmAEFg" },
  { name: "Al Jazeera English", id: "UCNye-wNBqNL5ZzHSJj3l8Bg" },
  { name: "Euronews", id: "UCSrZ3UV4jOidv8ovy7piRxg" },
  { name: "DW News", id: "UCknLrEdhRCp1aegoBwFo0QQ" },
  { name: "Bloomberg Television", id: "UCIALMKvObZNtJ6AmdCLP7Lg" },
  { name: "CNBC Television", id: "UCrp_UI8XtuYfpiqluWLD7Lw" },
  { name: "CBS News", id: "UC8p1vwvWtl6T73JiExfWs1g" },
  { name: "NBC News", id: "UCeY0bbntWzzVIaj2z3QigXg" },
  { name: "Fox News", id: "UCXIJgqnII2ZOINSWNOGFThA" },
  { name: "PBS NewsHour", id: "UC6ZFN9Tx6xh-brKBKg_8gZA" },
  { name: "SpaceX", id: "UCtI0Hodo5o5dUb67F6C0wzg" },
  { name: "LOFI Girl", id: "UCSJ4gkVC6NrvII8umztf0Ow" },
  { name: "Cafe Music BGM", id: "UCJhjE7wbd6XRPgBAzvhVKlA" },
  { name: "United Nations", id: "UC5O114-PQNYkurlTg6hekZw" },
  { name: "Associated Press", id: "UC52X5wxRnE0hNuLSh9YAQAg" },
  { name: "NBA", id: "UCWJ2lWNubArHWmf3FIHbfcQ" },
  { name: "NFL", id: "UCDVYQ4Zhbm3S2dlz7P1GBDg" },
  { name: "Red Bull", id: "UCblfuW_4rakIf2h6aqANefA" },
];

const good = curated.filter((c) => /^UC[\w-]{22}$/.test(c.id));
const live = [];
const upcoming = [];
const off = [];

for (const ch of good) {
  const href = "https://www.youtube.com/channel/" + ch.id + "/live";
  const page = await channelLivePage(ch.id);
  const row = await pullYoutube({ id: ch.id, name: ch.name, href });
  if (row.live?.href) {
    live.push({ name: "LAB " + ch.name, id: ch.id, href, expectLive: true, title: row.live.title });
    console.log("LIVE", ch.name, row.live.title);
  } else if (row.upcoming?.href) {
    upcoming.push({ name: "LAB " + ch.name, id: ch.id, href, expectLive: false, expectUpcoming: true, title: row.upcoming.title });
    console.log("UPCOMING", ch.name, row.upcoming.title);
  } else if (page?.videoId) {
    live.push({ name: "LAB " + ch.name, id: ch.id, href, expectLive: true, title: page.title });
    console.log("LIVE(page)", ch.name, page.title);
  } else {
    off.push({ name: "LAB " + ch.name, id: ch.id, href, expectLive: false });
    console.log("off", ch.name);
  }
  await new Promise((r) => setTimeout(r, 300));
}

console.log("--- live=" + live.length + " upcoming=" + upcoming.length + " off=" + off.length);
const payload = { live, upcoming, off };
console.log(JSON.stringify(payload, null, 2));
