# Real football markets in Terrace via Jupiter

Terrace's own markets are free test dollars on Solana devnet. Next to them, the match room shows
the **real** market for the same match on Polymarket, through
[Jupiter's Prediction Market API](https://developers.jup.ag/docs/prediction) (beta). Fans back it
with USDC on Solana mainnet from the same Privy email wallet. World's markets for the same clubs
appear alongside, read from mainnet (see `../world/README.md`).

- Lib: `solana/app/src/lib/jupiter.ts` (server only, `import "server-only"`)
- Routes: `solana/app/src/app/api/jupiter/**`
- UI: `solana/app/src/components/ExternalMarkets.tsx`

## Routes

| Route | What it does |
| - | - |
| `GET /api/jupiter` | Football events (`category=sports&tags=soccer`). Params: `filter=trending\|upcoming\|live\|new` (default trending), `league=epl\|ucl\|lal\|sea\|uel…` (Jupiter's `subcategory`), `provider=polymarket\|kalshi`, `start`, `end`, `markets=1`. `?q=arsenal` searches titles (football only). `?status=1` returns `{ trading_active }`. |
| `GET /api/jupiter/match?home=&away=&kickoff=` | Maps a Terrace fixture to its Jupiter event(s) and World markets. Returns `events`, headline `markets` (home / draw / away, over/under 2.5, both teams score) in football words, `world`, `tradingActive`. Add `&all=1` for every market (spreads, exact score, corners, half-time…). Add `&world=0` to skip World, which saves about 8 s on a cold start. |
| `GET /api/jupiter/markets/:id` | One market plus its orderbook. Levels are `[cents, contracts]` bids for YES and for NO. |
| `POST /api/jupiter/order` | `{ marketId, side: "yes"\|"no", amount: dollars, owner }` returns an unsigned base64 v0 transaction, `execution.context`, and the quote `{ contracts, cost, fee, payout, maxPrice }`. |
| `POST /api/jupiter/execute` | `{ signedTransaction, context }` is passed to Jupiter `POST /execute` and returns `{ status, signature }`. With `kind: "claim"` it broadcasts through the mainnet RPC instead. |
| `GET /api/jupiter/positions?owner=` | The wallet's positions, plus `funds: { sol, usdc }` on mainnet. `&funds=only` returns just the balances. |
| `POST /api/jupiter/claim` | `{ positionPubkey, owner }` returns an unsigned claim transaction ($1 per winning contract, no fee). With `action: "sell"` it returns a sell-all transaction for that position instead; submit that through `/execute` with its context. |

### Client flow (in `ExternalMarkets.tsx`)

1. The fan taps a price, for example "Arsenal to win 62¢", and picks an amount (minimum $5).
2. **Check the price** calls `/order`, and the sheet shows shares, cost including the fee, and the payout.
3. The fan ticks "I understand this spends real USDC on Solana mainnet…". The button is red and reads "Back it with $5 real money".
4. The order is built again (blockhashes expire), signed silently by the Privy embedded wallet with `chain: "solana:mainnet"`, and sent to `/execute`. The fan gets a Solscan link.
5. "Your real-money picks" lists the fan's positions on this match. **Collect** appears once a position is claimable.

The sheet shows the wallet's mainnet USDC and SOL. If either is too low, it shows a "Top up first" card with the address to copy.

**Wiring (not done here; MatchDetail belongs to the port):**
```tsx
import { ExternalMarkets } from "./ExternalMarkets";
// inside the "result" tab, under MatchMarkets:
<ExternalMarkets fixture={{ home: m.home, away: m.away, kickoff: m.kickoff }} />
```
The component renders nothing when there's no match on Jupiter or World.

## Matching a fixture

`findFixtureEvents({ home, away, kickoff })` searches `/events/search` by the most distinctive word in each club name, using one to three cached searches. It keeps football events whose title `"A vs. B"` matches both clubs either way round, within 36 h of kickoff. Club names are normalised before comparing: accents are stripped, suffixes like FC/AFC/CF/SC/… are dropped, and nicknames such as Spurs, Wolves, PSG, Inter, Man Utd and Nott'm are expanded. A match needs every word of the shorter name, so "Manchester City" does not match "Manchester United FC" (score 0.5). Polymarket's "A vs. B - More Markets" side events are picked up too.

World markets have no opponent or kickoff on chain, so `matchWorldMarkets` keeps only `"Will <club> win?"` titles for either club. A World "Barcelona" market could be for a different Barcelona match. Draw markets can't be tied to a fixture.

## Tested (2026-12-08, from a GB IP, no API key)

The scripts are in the session scratchpad (`lib-test.ts`, `routes-test.ts`). They call the real API and run the real route handlers under bun.

- `trading-status` → `{"trading_active":true}`
- Fixture matching found the right event for all 5 fixtures tried. Prices are YES:
  - Arsenal v Bournemouth: `POLY-1511728`, 190 markets. Arsenal 62¢, Draw 23¢, Bournemouth 16¢, Over 2.5 goals 54¢, Both teams score 53¢.
  - Barcelona v Manchester City: `POLY-1475122`, 236 markets, $167k traded. Barcelona 50¢, Draw 22¢, City 30¢. World's Barcelona market's last trade was 0.501 and City's 0.301, which agree.
  - Arsenal v Real Madrid, Aston Villa v Paris Saint Germain, and Bayern München v Slavia Praha were all found. Names with accents and hyphens matched.
- `POST /orders` for $5 of YES on Barcelona returned an unsigned v0 transaction (about 855 bytes): 9.55 contracts at a max price of $0.50, cost $4.9975 with a $0.21 venue fee, payout $9.55. `estimatedIntegratorFeeUsd: "0"`.
- `/execute` with an unsigned transaction returned `400 invalid_transaction`, so the endpoint is reachable. **No real order was signed or filled.** That needs a funded mainnet wallet and someone willing to spend $5.
- Our own checks behave as intended: $3 → `400 below_min` (Jupiter also says "Minimum order is $5"); $500 → `400 above_cap` (Terrace cap, `JUPITER_MAX_ORDER_USD`, default 100); header `x-vercel-ip-country: US` → `451 unsupported_region`.
- Claiming a position that doesn't exist → `404 position_not_found`. Positions for an empty wallet → `[]`.
- Keyless rate-limit headers seen: `x-ratelimit-remaining: 98`, `x-ratelimit-current: 2` (60 s window).

## API key

- **Every endpoint we use works without a key.** That includes discovery, orderbook, positions, `POST /orders`, `/execute` and claim. Keyless access is 0.5 RPS with no sign-up, per Jupiter's docs.
- A **free key is self-serve** at [developers.jup.ag/portal](https://developers.jup.ag/portal): sign up, create a team, then create a key (`jup_…`). The free tier gives 1 RPS and request logs. Paid tiers are $25/mo for 10 RPS, $100 for 50 and $500 for 150. Limits apply per organisation. Set it as `JUPITER_API_KEY` (server env only). An invalid key returns **401**, while no header at all is treated as keyless. Don't set a placeholder.
- The lib caches reads (searches 60 s, events 15–30 s, market and book 5 s) to stay under the keyless limit.

## Geography

- Jupiter rejects **buy** orders from **US, South Korea and Australia IPs** (`unsupported_region`). Reads, sells and claims are not blocked.
- Jupiter only sees **our server's IP**. Vercel functions default to `iad1` (Virginia), where every buy would be rejected. So:
  1. The trade routes (`order`, `execute`, `claim`) set `preferredRegion = ["fra1"]`. On Hobby, also set the project's Function Region (Settings → Functions) to a non-US region.
  2. `/order` reads the **fan's** country from `x-vercel-ip-country` (or `cf-ipcountry`) and refuses US/KR/AU with 451. This keeps Jupiter's rule in force for the fan; without it, the proxy would let blocked users through. Keep this check if you move the routes.
- Our test machine was in London (GB) and was not blocked.

## Fees and builder revenue

- Fees are charged only on executed trades, never on claims. A fee is higher near 50¢ and on bigger trades, and is rounded up to the cent. Example: $5 at 50¢ had a $0.21 venue fee. Each `/orders` response itemises `estimatedProtocolFeeUsd`, `estimatedVenueFeeUsd`, `estimatedIntegratorFeeUsd` and `estimatedTotalFeeUsd`.
- **No referral or platform-fee parameter is documented for the Prediction API.** The `CreateOrderRequest` schema has only owner, market, side, size, `depositAmount` and `depositMint`. The response does carry `estimatedIntegratorFeeUsd` (always "0" for us), which suggests integrator fees exist server-side. Ask Jupiter on Discord whether they can enable one for a key. Until then **Terrace earns nothing on these trades**, and the UI says "Terrace takes no cut".
- Jupiter's Swap API does support `referralAccount`/`referralFee`. That would only apply if we routed Forecast-style outcome tokens through `/swap/v2`, which doesn't cover Polymarket football.

## Other limits

- **Kalshi is legacy on Jupiter.** Its events are readable, and existing positions can be sold and claimed, but new buys fail with `kalshi_buys_disabled`. The UI disables Back on Kalshi markets. All football we saw is Polymarket (`POLY-…`).
- Orders must be at least $5. Deposits are USDC (default) or JupUSD. `isGasless: false`, so the wallet needs a little SOL on mainnet for fees. Terrace's devnet top-up (`/api/onboard`) doesn't help here: the fan funds the wallet themselves.
- Orders are keeper-filled (`execution.context.type = "create_order"`). The position appears once filled; `GET /orders/status/{orderPubkey}` tracks it.
- Unclaimed wins are claimed automatically by Jupiter's keepers after 24 h, with no fee.
- Over/under lines are listed as two YES-only markets (`…-0` Over, `…-1` Under), so "No" is `null` there.
- The API is in beta and may change without notice.

## Env

| Var | Default | |
| - | - | - |
| `JUPITER_API_KEY` | unset (keyless) | server only |
| `JUPITER_API_BASE` | `https://api.jup.ag/prediction/v1` | |
| `JUPITER_MAX_ORDER_USD` | `100` | Terrace's own per-order cap |
| `SOLANA_MAINNET_RPC_URL` | `WORLD_RPC_URL`, then public mainnet | balances and claim broadcast |
