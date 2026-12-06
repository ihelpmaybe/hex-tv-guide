# HEX TV Guide — course

Class for people who will use or teach the community livestream board.  
Not financial advice. No wallet. No always-on server for strangers.

**Mascot:** none yet — listed on the board mascot **need** roster until you supply art.

| Artifact | What |
|----------|------|
| [hex-tv-guide.pptx](./hex-tv-guide.pptx) | Slideshow (also opens in Google Slides) |
| [SPEECH.md](./SPEECH.md) | Spoken walkthrough — advance on each slide |
| [TEACH-OTHERS.md](./TEACH-OTHERS.md) | How to teach this class |
| [GOOGLE-SLIDES.md](./GOOGLE-SLIDES.md) | Import the deck into Google Slides |
| [../README.md](../README.md) | Product · run · privacy |
| [../SECURITY.md](../SECURITY.md) | Read-only threat model |

## Class length

~12–20 minutes + lab (open LIVE / UPCOMING and click one channel).

## Outcomes

Learner can:

1. Say what HEX TV Guide is and is **not** (directory vs wallet vs official TV).  
2. Open the live page (or serve locally) without installing a PWA.  
3. Read LIVE / UPCOMING / OFFLINE and open a channel.  
4. Explain sheet → GitHub Actions → `feed.json` → Pages.  
5. Add or request a channel via the Sheet link without inventing live times.

## Session plan

| # | Block | Material |
|---|--------|----------|
| 1 | Name the product · honesty | Slides 1–2 |
| 2 | Use · run paths | Slides 3–4 · live page |
| 3 | Privacy · teach rule | Slides 5–6 · [TEACH-OTHERS](./TEACH-OTHERS.md) |
| 4 | Lab | Open LIVE · click one channel · say the refresh model |

## Rebuild the PPTX (maintainers)

```bash
cd presentations
python build_hex_tv_guide_deck.py
```

Copies into this `teach/` folder automatically.
