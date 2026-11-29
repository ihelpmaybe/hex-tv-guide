# HEX TV Guide

Community livestream board. The channel list starts empty.

Live: https://ihelpmaybe.github.io/hex-tv-guide/

## Add someone

Edit `data/channels.json`.

```json
{
  "youtube": [{ "id": "UCxxxxxxxxxxxxxxxxxxxxxx", "name": "Channel name" }],
  "twitch": [{ "login": "channelname", "name": "Channel name" }]
}
```

Then:

```bash
node refresh.mjs
```

Commit `data/channels.json` and `data/feed.js`.

HEX price opens the PulseChain HEX market on DexScreener. No tracking.
