# CataWatch

A desktop app (Electron) that monitors Catawiki for English Pokémon auctions (raw cards, graded slabs, sealed product), prices every lot against the market, and flags the ones worth bidding on.

## Run

**Standalone:** double-click `dist\CataWatch-1.0.0-portable.exe`. No install needed, and you can copy it anywhere. Windows SmartScreen may warn because the file isn't code-signed: click *More info → Run anyway*.

**From source:** double-click **Start CataWatch.cmd**, or:

```
npm install
npm start
```

The first launch downloads the card catalogue (TCGdex) and Cardmarket's price guide, then scans Catawiki (~1 min). Graded prices from PriceCharting fill in gradually, soonest-ending lots first, because PriceCharting rate-limits requests.

## Where the numbers come from

| What | Source |
|---|---|
| Lots, live bids, end times, photos, shipping, buyer fee | Catawiki (the JSON endpoints its own website uses, called from a hidden browser window) |
| Raw card prices | Cardmarket (trend / 30-day / 7-day / low) and TCGplayer (market / low / mid / high), via TCGdex |
| Graded prices (PSA, BGS, CGC, SGC, TAG, ACE…) | PriceCharting (by grade, with price history) |
| Sealed prices | Cardmarket's official price-guide files, plus TCGplayer via tcgcsv.com |
| USD → EUR | ECB rate via frankfurter.dev |

**Total cost** = bid + Catawiki buyer protection (9% + €3) + shipping to your country.
**Deal** = total cost at least X% under market (default 20%), at least €10 margin, match confidence ≥ 60%, and reserve not blocking.
**Bid up to** = the highest bid that still leaves your target margin (default 15%).
**Raw card condition**: market prices are Near Mint, so raw cards are valued at Mint/NM 100%, EX 80%, GD 60%, LP 50%, PL 35%, Poor 20%. The condition is the seller's stated grade, downgraded when the title or description mentions creases, bends, tears, water damage, ink, stains, scratches, whitening or wear (English, Dutch, German, French, Italian, Spanish; "no creases" and shipping boilerplate are ignored). Played and Poor cards are never called deals. You can override the condition per lot in the detail view.

## Tips

- Early in an auction, bids are always low. Use the **≤ 1h / ≤ 6h** filters, and the deal alerts only fire for lots ending within 6h (configurable).
- Star a lot to watch it. You'll get notifications 15 and 3 minutes before it closes.
- "Bid on Catawiki" opens the lot inside the app. Log in there once and you can bid; the app itself never places bids.
- Wrong card matched? Open the lot and use **Wrong match? Fix it**. Your choice is remembered.
- **Too good? Check**: a huge discount close to the end usually means a wrong match, an empty box or a proxy.

## Dev

- `npm run dist`: rebuilds the portable .exe into `dist\` (icon: `build\icon.png`, regenerate with `npx electron scripts/make-icon.js`).

- `npx electron scripts/selftest.js 120`: headless backend run with a stats summary.
- `node scripts/matchtest.js <dataDir>`: offline check of the title→card matcher.
- `npx electron scripts/condtest.js <dataDir> 90`: condition / damage-scan report on live raw lots.

Data and caches live in `%APPDATA%\catawatch`.
