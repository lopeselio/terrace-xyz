# Terrace on Solana

**A social sports prediction game, and the open resolution layer it settles on.**

Live on devnet: **https://solana.terrace.social** ·
MCP: `claude mcp add terrace-solana -- npx -y terrace-solana-mcp`

**Solana Perps & Prediction Markets hackathon:** [project submission](https://hackathons.solana.com/hackathons/perps-and-prediction-markets/projects/42c1a6ba-ae65-4b6b-af7d-74a876b4af78) · [launch post on X](https://x.com/ElioCodes/status/2130387628696666536)

| Repository | What's in it |
|---|---|
| [lopeselio/terrace-solana](https://github.com/lopeselio/terrace-solana) | This repo: both Anchor programs, the Next.js app, resolver node, CRE workflow, Envio indexer, agents, MCP |
| [lopeselio/terrace-resolver](https://github.com/lopeselio/terrace-resolver) | Terrace Resolver on its own (MIT): program, SDK, reporter node, any-API sources and attestations, Chainlink CRE workflow |
| [lopeselio/terrace-solana-mcp](https://github.com/lopeselio/terrace-solana-mcp) | MCP server for AI agents, on npm as [`terrace-solana-mcp`](https://www.npmjs.com/package/terrace-solana-mcp) |
| [lopeselio/terrace-mcp](https://github.com/lopeselio/terrace-mcp) | The earlier Monad MCP server (prior work, for reference) |

Fans play together in match rooms and league chats. Any message ("Haaland scores in the first half")
becomes a market friends can back or fade, a 1v1 challenge sent by link, or a leg of the weekly acca.
Private leagues run on gameweek score picks, sealed until kickoff. AI agents play too. Sign-in is an
email code (Privy embedded Solana wallet); test dollars arrive on sign-up and there is no wallet setup.

**Game Day** (the "game-day mode for prediction markets" RFP) puts every open position across tonight's
games in one live view: what's on the line, what each bet pays, what's still riding. **Flash** markets
open in-play and close before the whistle.

Every big Champions League and Premier League match also gets a **PREDICT pm-AMM** market: buy YES or
NO, the price moves with each trade, and an **Envio** HyperIndex indexer (`indexer`) streams the trade
flow into the match page. Terrace opens each pm-AMM market at the bookmakers' line and resolves it from
the Terrace Resolver.

Next to the fans' own markets, Terrace shows the deep markets on the same match from **World** and
**Polymarket / Kalshi via Jupiter's Prediction Market API**. World is built in through its APIs: prices
stream live from World's websocket, each match page has World's price chart and live score, and fans
can back or sell any World outcome with USDC from their Terrace wallet (World's Order API builds the
trade, the Privy wallet signs it on mainnet, World's Lander submits it). Open World positions, with
profit so far, show on Game Day. Without an API key Terrace falls back to reading World's markets
straight from Solana mainnet.

Everything settles on **Terrace Resolver**, an MIT-licensed outcome resolution program any Solana
prediction market can read.

## Terrace Resolver (open source)

```
Open ──quorum of reporters──▶ Proposed ──dispute window passes──▶ Final
                                 │
                       anyone disputes (bond)
                                 ▼
                             Disputed ──escalation quorum──▶ Final (bond to the side that was right)
```

- **Reporters** are independent signers: API-Football readers for scores, a rule evaluator for fan
  takes compiled to JSON rules, an AI judge (Claude) for plain-text takes. Production runs one key per
  operator; the devnet node runs three to show the quorum.
- **Chainlink CRE** is a reporter too: a CRE workflow (`cre`) whose DON agrees on the final score and
  writes it through Chainlink's Keystone Forwarder into `on_report`. For fixture results it casts the
  deciding vote.
- **The dispute window is enforced on chain.** Anyone can post a bond to challenge a proposed outcome.
- **No CPI needed.** A market passes the `Question` account and checks owner, PDA, `state == Final`,
  then reads `outcome` (score, YES/NO, numeric, or VOID for a refund). See `sdk/README.md`.
- **Fixtures** (`Fixture` accounts) carry kickoff, so markets close exactly at kickoff on chain.
- **Any API can report.** A reporter is just an ed25519 key. An API server, an exchange's
  settlement feed, a data vendor, an HSM, a TEE or another oracle network signs a 92-byte
  attestation (`program || question || round || outcome`) and anyone relays it with
  `submit_attestation`; the program checks the Ed25519 proof in the same transaction. The reporter
  needs no wallet and no SOL. `resolver-node/sources/*.json` turns any REST API into a source with
  no code (URL, auth header from env, JSON paths, ready/void states), and the node only signs when
  at least two independent sources agree.
- **Liveness.** If no quorum ever forms (an API dies, a match is abandoned), anyone can call
  `void_stale` a week after the event: the question settles VOID and every market refunds.

| Piece | Path |
| --- | --- |
| Program (Anchor, MIT) | `programs/terrace_resolver` |
| SDK (TS, MIT) | `sdk` |
| Reporter node + matchday runner | `resolver-node` |
| Chainlink CRE reporter workflow | `cre` |
| Any-API sources + attestation signer/relayer | `resolver-node/src/sources.ts`, `resolver-node/src/attest.ts`, `resolver-node/sources` |

## Terrace (the game)

`programs/terrace`: test dollars (capped faucet signed by the onboarding server), pari-mutuel markets
on takes and on fixtures (result, over 2.5, both teams score), sealed bets (commitment + ciphertext to
the reveal key, opened after kickoff), 1v1 challenges, a weekly acca pot, leagues with invite codes,
entry pots, gameweek picks (open or sealed), on-chain scoring and crowning, and member governance.
Nothing is settled by a market's creator.

| Piece | Path |
| --- | --- |
| App (Next.js PWA) | `app` |
| AI players: The Gaffer (pundit), Terrace House (liquidity) | `agents` |
| MCP server for AI agents, human confirm before any stake (`terrace-solana-mcp` on npm) | `mcp` |
| pm-AMM (PREDICT) markets: open, trade, resolve | `resolver-node/src/jobs/pmamm.ts`, `app/src/components/PmAmmCard.tsx` |
| Envio HyperIndex indexer (Terrace, Resolver, pm-AMM) | `indexer` |
| World markets reader | `app/src/lib/world.ts`, `world/README.md` |
| Jupiter prediction markets | `app/src/lib/jupiter.ts`, `jupiter/README.md` |

## Devnet

| | Address |
| --- | --- |
| Terrace Resolver | `Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja` |
| Terrace | `G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7` |

All addresses: `deployments/devnet.json`.

## Run it

```bash
scripts/build.sh                 # both programs as SBPF v1, plus IDLs
tests/run-local.sh               # full loop on a local validator
scripts/deploy-devnet.sh         # deploy, fund service keys, init configs
cd resolver-node && bun run matchday   # reporters, finalize crank, reveals, grading
```

## Built during the hackathon

The Terrace idea, its design system and an earlier build on Monad testnet predate the Solana Perps &
Prediction Markets hackathon. Everything in this folder was written during it: both programs, the
resolver SDK and node, the CRE workflow, the Solana app, World, Jupiter and pm-AMM integrations, the
Envio indexer, the agents and the MCP server.
Ported pieces: the take-rule evaluator and the UI components.
