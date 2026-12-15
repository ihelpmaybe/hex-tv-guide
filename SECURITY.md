# Security

## What this app is

HEX TV Guide is a **static, read-only** livestream board. It shows community channels from a public Google Sheet (published as `data/feed.json` by GitHub Actions). Visitors open outbound links; the page never connects a wallet, holds keys, or signs transactions.

## Public face

- Live URL: `https://ihelpmaybe.github.io/hex-tv-guide/`
- Anonymous visit counts go to **this product’s Sheet2** via Apps Script (`site=guide`). That is not Google Analytics / Meta, and not the hub-wide visits spreadsheet.
- Shared hub footer chrome loads from `ihelpmaybe.github.io` (tip jar intentionally hidden on this face).
- Price crawl uses the public DexScreener API (optional; board still works if it fails).

## Trust notes

- Channel `href` / thumbnail URLs are forced to `https:` in the client before paint.
- Featured / sheet rows can still point at third-party sites — treat links like any community directory.
- `YOUTUBE_API_KEY` (if set) lives only in GitHub Actions secrets for refresh; it is never committed.
- `TELEGRAM_BOT_TOKEN` lives only in the host env file. Subscriber chat ids live only in the host state file. Neither is committed. The public bot link may be written into `data/feed.json` as `alerts`.

## Do not put in this repo

- Seed phrases, private keys, API tokens, or real `.env` secrets
- Wallet signing scripts

## Reporting

Open a private security advisory on this GitHub repo, or contact the maintainer listed on the org profile.
