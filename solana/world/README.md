# World markets in Terrace

[World](https://world.xyz) is a self-custodial prediction market on Solana that is also built into Phantom.
Every market resolves through Chainlink. Terrace shows World's live football markets next to its own.
With `WORLD_API_KEY` set (server-side only), Terrace reads World's HTTP API: upcoming match events
with kickoff, both clubs, live bid/ask on every outcome (home, draw, away) and the event ticker for
deep links. Without a key, or if the API fails, it falls back to reading Solana mainnet directly.

## With the API key

| Piece | Where it comes from |
| - | - |
| Events | `GET /api/v1/events?tags=soccer` (header `x-api-key`): ticker, title ("Arsenal vs AFC Bournemouth"), kickoff (`strikeDate`), league tag. Futures are skipped. |
| Markets + prices | `GET /api/v1/markets?eventTicker=…`: one binary market per outcome, `yesBid`/`yesAsk` (mid = the price we show), status, result, and the on-chain accounts (`marketLedger`, YES/NO mints). |
| Matching | A World market attaches to a Terrace match only when both clubs are in the World event's title, so another game's "Will Arsenal win?" can't. |
| Links | `https://world.xyz/event/{eventTicker}`. |


- Code: `solana/app/src/lib/world.ts`
- Route: `GET /api/world` (30 s cache)

## What we read (no API key)

| Piece | Where it comes from |
| - | - |
| Market list | `getProgramAccounts` on `prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM`, filtered by the market discriminator, authority `DDucv2De…JYVg` at byte 8, CASH mint at byte 40, size 320. Each account's authority is checked again on decode. That is about 5.2k markets and 3.4 MB. The public mainnet RPC allows this call. |
| Resolution | Read from the market account: `determined_at_slot` (u64 @176), `yes_redemption_value` (u16 bps @184), `yes_redemption_value_indicative` (u16 @186, 65535 means none posted) and `dispute_window_seconds` (u32 @200). |
| Variant + ids | The 96-byte metadata blob @224 carries a type: 1 Up/Down, 2 Match Result (`league` FIFA-WCM / UFC-MMA), 3 Tournament Winner (FIFA team code), 4 Tournament Winner v2, 5 Chainlink market (32-byte id). |
| Title | This is not in the market account. It is in the YES mint's Token-2022 `tokenMetadata` (name `Barcelona (Yes)`, symbol `BARC-Y`, uri `https://m.world.xyz/<mint>`). That uri is the standard token-metadata JSON that wallets read. Its `description` holds the question ("Will Barcelona win?") and its `image` path holds the competition (`ucl/`, `epl/`, `lig/`, `seriea/`, `bundesliga/`, `ligue1/`, `mls/`, `img/soccer.png`). That path is how we tell football apart from other markets. |
| Price | World's quotes are off chain (Order API, which needs a key). Instead we take the latest fill on chain from `getTransaction` on the market account's recent signatures. The YES price is (LP CASH change + settlement-vault change) / the taker's outcome-token change. The taker is the signer whose YES/NO balance moved. The LP never signs. This is the price the LP netted, after fees. It is an estimate, and it is `null` when the market hasn't traded in its last few transactions. |
| Dispute timing | The account stores only the length of the dispute window. `getWorldResolution(id, { findIndicativeTime: true })` scans recent transactions for the `MarketIndicativelyDetermined` event to get `indicativePostedAt` and `disputeEndsAt`. |

What is **not** on chain:
- **Kickoff / close time for sports markets:** `closesAt` is `null`. Only Up/Down markets store times.
- **The opponent:** each match outcome is its own Chainlink market ("Will Barcelona win?", "Will this match end in a draw?"), and sibling markets aren't linked on chain. Each one is created in its own transaction, and `market_id` is random.
- **The event ticker:** links therefore go to `https://world.xyz/markets/sports`, or to `https://world.xyz/cup` for World Cup markets. The per-event route is `https://world.xyz/event/{eventTicker}`, and `worldEventUrl()` builds it once the API gives us the ticker.

### API status (checked 2026-12-07, no key)

Every unauthenticated GET we tried on `https://api.world.xyz/api/v1/*` (events, markets, series, search, categories, tags, calendar) returned **HTTP 403** from Cloudflare with an empty body. `quote-api.world.xyz/tokens` also returned 403. World's own web app talks to a proxy of its own. We did not use it, because it is World's internal endpoint and not a public API. Jupiter doesn't price outcome tokens (`TOKEN_NOT_TRADABLE`), although its token search does list them.

## API

```ts
getWorldMarkets({ category: "football" | "sports" | "all", limit, includeFinal, minOpenInterest, priced, scan })
getWorldMarket(id)                                   // one market, by account address
getWorldResolution(id, { findIndicativeTime: true }) // for the resolver node to cross-check
loadWorldMarketAccounts() / decodeMarketAccount()    // raw decoded accounts
```

`WorldMarket = { id, title, yesPrice, noPrice, closesAt, status: 'open'|'indicative'|'final', outcome?: 'yes'|'no'|'scalar', url, … }`.
It also carries `league`, `outcomeLabel`, `symbol`, `image`, `yesMint`/`noMint`, `openInterest` (CASH), `priceSource` and `lastTradeAt`.

Routes: `/api/world`, `/api/world?category=sports&limit=20`, `/api/world?id=<market>`, `/api/world?resolution=<market>`.

Cost: a cold call takes about 15–30 s on the public RPC. That covers one `getProgramAccounts` call, a few `getMultipleAccounts` calls, up to 250 metadata JSON fetches (cached for the life of the process) and about 2–5 RPC calls per priced market. Warm calls come from the 30 s cache. Set `WORLD_RPC_URL` to a Helius or Triton endpoint for production.

### Sample output (mainnet, 2026-12-07)

```
open        0.99   3222 CASH  LaLiga            Will Sevilla win?
open        0.502  3006 CASH  Champions League  Will Paris Saint-Germain win?
indicative  0.012  2880 CASH  Serie A           Will Cagliari win?      (NO posted, dispute window 300 s)
open        0.501   738 CASH  Champions League  Will Barcelona win?
open        0.121   255 CASH  Premier League    Will Liverpool win the Premier League Champion?
```

## Cross-checking resolutions

For a fixture that Terrace's resolver and World both cover, the resolver node can call `getWorldResolution`:
- `phase: 'disputable'` means Chainlink has posted an indicative result (`yesRedemptionValueIndicative` 10000 = YES, 0 = NO). That is an early signal.
- `phase: 'final'` (`determinedAtSlot > 0`) means `yesRedemptionValue` is permanent. A scalar value (anything other than 0 or 10000) means the event was cancelled or voided.

There is no on-chain link between a World market and an API-Football fixture. Until we have the API (`/event/{ticker}` gives the teams and `kickoff_time_ms`), we pair markets by hand by market address.

## Once the API key arrives

1. **Metadata API** (`https://api.world.xyz`, `x-api-key`):
   - `/api/v1/events?withNestedMarkets=true&status=active` provides the event tickers, both teams, `kickoff_time_ms` and `rulesPrimary`.
   - `/api/v1/market/{ticker}/orderbook` provides real bid/ask, which replaces the last-trade estimate.
   - `wss://quote-api.world.xyz/api/v1/ws` streams live prices.
   - With these, links can become `world.xyz/event/{eventTicker}`, and the three outcomes of each match can be grouped.
2. **Trading in Terrace:**
   - `GET https://quote-api.world.xyz/order` with `userPublicKey`, `inputMint` (CASH or SOL), `outputMint` (the YES/NO mint), `amount`, `dynamicComputeUnitLimit=true` and `transactionVersion=v1`.
   - The user's wallet `partiallySign`s the returned transaction.
   - Submit it to **Lander** (`https://lander.world.xyz`, `sendTransaction`, `skipPreflight: true`). Lander adds World's signature, so a plain RPC can't land it.
   - Confirm on our own RPC.
   - Selling is the same call with the mints swapped, and it only works while the market has a bid.
3. **Builder fees:**
   - Pass `platformFeeScale` (0–999; `50` means k = 0.05) and `feeAccount` (the CASH ATA of a Terrace treasury wallet, created beforehand) on `/order`.
   - The fee is `k · p · (1 − p) · contracts`, paid in CASH. It is zero on redemption.
4. **Redemption:** auto-redeem is on by default; the crank pays winners in CASH. We only need to show it.
5. Swap the price estimator for the orderbook. Keep reading resolution from the account, since it doesn't need any trust in the API.
