/**
 * Drop Twitch LIVE cards that GQL says are offline, rewrite feed.js/json.
 * Used when companion finds TWITCH_FALSE_LIVE and refresh is too slow to publish.
 *
 *   node companion/scrub-twitch-false.mjs [path/to/feed.json]
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const feedPath = path.resolve(process.argv[2] || path.join(root, "data", "feed.json"));

function loginOf(row) {
  if (row?.login) return String(row.login).toLowerCase();
  const m = String(row?.href || "").match(/twitch\.tv\/([A-Za-z0-9_]+)/i);
  return m ? m[1].toLowerCase() : "";
}

async function streams(logins) {
  if (!logins.length) return new Map();
  const res = await fetch("https://gql.twitch.tv/gql", {
    method: "POST",
    headers: {
      "Client-ID": "kimne78kx3ncx6brgo4mv6wki5h1ko",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(
      logins.map((login) => ({
        query: "query($login:String!){ user(login:$login){ stream { title viewersCount } } }",
        variables: { login },
      })),
    ),
  });
  if (!res.ok) throw new Error("twitch " + res.status);
  const body = await res.json();
  const rows = Array.isArray(body) ? body : [body];
  const map = new Map();
  logins.forEach((login, i) => {
    map.set(login, rows[i]?.data?.user?.stream || null);
  });
  return map;
}

const feed = JSON.parse(fs.readFileSync(feedPath, "utf8"));
const live = Array.isArray(feed.live) ? feed.live : [];
const twLive = live.filter((r) => r && r.platform === "twitch");
const ytLive = live.filter((r) => r && r.platform !== "twitch");
const logins = twLive.map(loginOf).filter(Boolean);
const map = await streams(logins);
const kept = [];
const dropped = [];
for (const row of twLive) {
  const login = loginOf(row);
  if (login && map.get(login)) kept.push(row);
  else dropped.push(row);
}

if (!dropped.length) {
  console.log(JSON.stringify({ changed: false, live: live.map((r) => r.name) }));
  process.exit(0);
}

feed.live = [...ytLive, ...kept];
const offline = Array.isArray(feed.offline) ? feed.offline.slice() : [];
for (const row of dropped) {
  const login = loginOf(row);
  const href = row.href || (login ? "https://twitch.tv/" + login : "");
  const exists = offline.some(
    (o) => o && o.platform === "twitch" && String(o.href || "").toLowerCase() === href.toLowerCase(),
  );
  if (!exists && href) {
    offline.unshift({
      name: row.name,
      href,
      thumb: row.thumb || "",
      title: row.title || "",
      latest: new Date().toISOString(),
      platform: "twitch",
    });
  }
}
feed.offline = offline;
feed.updated = new Date().toISOString();

const jsPath = feedPath.replace(/\.json$/, ".js");
fs.writeFileSync(feedPath, JSON.stringify(feed, null, 2) + "\n");
fs.writeFileSync(jsPath, "window.HEX_TV = " + JSON.stringify(feed) + ";\n");
console.log(
  JSON.stringify({
    changed: true,
    updated: feed.updated,
    dropped: dropped.map((r) => r.name),
    live: feed.live.map((r) => r.name),
  }),
);
