# HEX TV Guide

Community livestream board for HEX / PulseChain. The channel list starts empty until someone adds a row.

Live: https://ihelpmaybe.github.io/hex-tv-guide/

License: MIT. Not financial advice.

## Run locally

```bash
# preferred (blocks /lab/):
node serve-local.mjs
# or any static server from the repo root:
npx --yes serve .
```

Open the local URL (serve-local defaults to port 8767). No build step. No wallet.

## Add someone

The list is a Google Sheet. Each platform has its own tab at the bottom: YouTube, Twitch, Telegram, TikTok. Channel name and a channel link go on that tab. YouTube links count on the YouTube tab. Twitch links count on the Twitch tab, or in a Twitch column on the YouTube tab. A clip, video, or directory link does not count as a channel. Those go on the Featured tab: Featured link and a name. The first row shows first.

Channel name plus a YouTube or Twitch channel link is enough. Nobody types a start time. Live means the channel is actually live. Upcoming means they posted a show that has not started. The sheet alone cannot see that.

An always-on host runs `refresh.mjs` and commits `data/feed.json` / `data/feed.js`. GitHub Actions is a rare fallback: it checks every two hours and only refreshes if that feed is older than about 90 minutes. There is no separate app server for visitors.

## Live alerts

Open [t.me/HEX_TV_GUIDE_BOT](https://t.me/HEX_TV_GUIDE_BOT) and press Start. The same refresh that updates the board messages everyone who did that when someone goes live. Send /stop in the bot to turn it off.

The bot token stays in the host env file (`TELEGRAM_BOT_TOKEN`). The subscriber list stays in `TELEGRAM_STATE_FILE` outside this repo. See `youtube.env.example`. The first refresh records who is already live and stays quiet. The next show that starts is the first alert.

## Prices, visits, footer

- **HEX / PLS / PLSX / PRVX crawl** opens the matching PulseChain market on DexScreener (public API). If DexScreener is down, the board still works and the price strip says unavailable.
- **Visit counts** — one hit per browser session into **this spreadsheet’s Sheet2** via Apps Script (`site=guide`). Channel tabs stay on the same file. That file is **not** the hub-wide visits sheet. Local Analytics reads Sheet2 only.
- **Hub footer** — shared ihelpmaybe chrome (Hub / Surveys / Socials). Tip jar is hidden on this face (`data-ihmb-no-donate`).
- No Google Analytics / Meta SDK.

## Teach

Class kit: [`teach/COURSE.md`](./teach/COURSE.md) · PPTX · speech · Google Slides path.

## Security

See [`SECURITY.md`](./SECURITY.md). Read-only board. Client drops non-`https` feed links before paint.

## Machine contract

[`remote-aware.json`](./remote-aware.json) — faces + Dependabot (GitHub Actions only; no npm root).
