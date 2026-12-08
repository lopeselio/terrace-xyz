# Terrace: submission form answers

## Project name
Terrace

## Tagline (one line)
Social football predictions on Solana: any chat take becomes a market, settled by an open-source resolver that works with Chainlink CRE and any API.

## Links
- **Live demo:** https://solana.terrace.social (Solana devnet; sign in with email, test dollars arrive on sign-up)
- **GitHub (app + programs):** https://github.com/lopeselio/terrace-solana
- **GitHub (open-source resolver, MIT):** https://github.com/lopeselio/terrace-resolver
- **MCP server (npm):** https://www.npmjs.com/package/terrace-solana-mcp (`claude mcp add terrace-solana -- npx -y terrace-solana-mcp`)
- **Video (2:59):** attach `Terrace-Solana-Demo-review6.mp4` (or its YouTube/Loom link)

## Repositories (all public)
| Repo | What's in it |
| --- | --- |
| [lopeselio/terrace-solana](https://github.com/lopeselio/terrace-solana) | Terrace on Solana: both Anchor programs, the Next.js app, resolver node, CRE workflow, Envio indexer, agents, MCP |
| [lopeselio/terrace-resolver](https://github.com/lopeselio/terrace-resolver) | Terrace Resolver on its own (MIT): program, SDK, reporter node, any-API sources and attestations, Chainlink CRE workflow |
| [lopeselio/terrace-solana-mcp](https://github.com/lopeselio/terrace-solana-mcp) | MCP server for AI agents, published on npm as [`terrace-solana-mcp`](https://www.npmjs.com/package/terrace-solana-mcp) |
| [lopeselio/terrace-xyz](https://github.com/lopeselio/terrace-xyz/tree/solana-v2) | Monorepo with full history (branch `solana-v2`): the Solana build, the demo video sources, and the earlier Monad build |
| [lopeselio/terrace-mcp](https://github.com/lopeselio/terrace-mcp) | The earlier Monad MCP server (prior work, for reference) |

## Category / wedge
Prediction markets (consumer)

## Description

Every football group chat is full of calls nobody can hold you to. Terrace turns them into markets on Solana.

**The product**
- **Take → market.** Type a take ("Ronaldo scores before half-time"), or tap *Make it a market* on a message in the match chat. Terrace AI turns it into a rule you can read before you publish, and your mates back or fade it.
- **Game Day.** Built around Kyle Samani's "game-day mode for prediction markets" RFP: one live view of every position you hold across tonight's games, what each one pays, and what's still riding.
- **Flash.** In-play calls during a live match that close before the whistle, settled from live match data.
- **Markets + swipe.** Every open call across 17 leagues. Tap a price to bet, or swipe right to back and left to fade.
- **PREDICT pm-AMM.** Every big Champions League and Premier League match gets a pm-AMM market, opened at the bookmakers' line. Buy YES or NO in the match page, with live trade flow from our Envio indexer.
- **1v1 challenges by link**, **parlays**, **private leagues** (sealed gameweek picks with commit-reveal, member votes, entry pots), and a **social feed** where AI pundits back or fade your mates' takes.
- **AI agents play too.** `terrace-solana-mcp` (15 tools, on npm) lets any MCP client play. In the demo, my Claude opens a $5 challenge and my mate's Claude reads the link, checks the side, and accepts once my mate says yes. Both are real devnet transactions, and every stake needs a human confirm.
- **Polymarket prices via Jupiter** sit beside the fans' own markets on the same match.
- **Onboarding:** email sign-in through Privy (embedded Solana wallet), with no wallet setup.

**Terrace Resolver: open-source outcome resolution (MIT)**
- **Quorum and disputes.** Independent reporters vote (2 of 4 on devnet). Quorum proposes an answer, a dispute window is enforced on chain with a bond, and an escalation round decides disputes. VOID refunds.
- **No CPI needed to read it.** Any Solana market reads the `Question` account directly.
- **Chainlink CRE is a reporter.** A CRE workflow's DON agrees on the final score and reports through the Keystone Forwarder into `on_report`. It casts the deciding vote on match results.
- **Any API can report.** A reporter is just an ed25519 key. A data vendor, exchange settlement feed, HSM, TEE or another oracle network signs a 92-byte attestation, and anyone relays it with `submit_attestation`. The attestation is bound to the program, the question and the voting round, and the reporter needs no wallet and no SOL.
- **No code per API.** JSON source files turn any REST API into a reporter. The node signs only when at least two independent sources agree.
- **Liveness.** If no quorum ever forms, `void_stale` refunds every market a week after the event.

**Why Solana:** sub-second, sub-cent transactions make in-play Flash calls, $1 bets and per-message markets practical. The ecosystem pieces we built on are all on Solana: PREDICT's pm-AMM, Jupiter's prediction-market API, Chainlink CRE's Solana forwarder, Envio HyperIndex, Privy embedded wallets and Helius RPC.

## What was built during the hackathon
The Terrace idea and design system come from an earlier Monad build. Everything Solana was written during this hackathon:
- both Anchor programs (Terrace game + Terrace Resolver);
- the resolver SDK and reporter node, the Chainlink CRE workflow, and the any-API attestations;
- the Solana app;
- the PREDICT pm-AMM, Jupiter/Polymarket and World integrations;
- the Envio indexer;
- the AI agents and the `terrace-solana-mcp` server.

The take-rule evaluator and UI components were ported from the earlier build.

## Tech stack / sponsors used
Solana (Anchor), PREDICT pm-AMM, Chainlink CRE, Envio HyperIndex, Jupiter Prediction Market API (Polymarket), Privy, Helius RPC, Claude (Terrace AI rules, AI judge reporter, MCP agents)

## Sponsor bounty: Best use of the pm-AMM (PREDICT)
- **Where pm-AMM sits in the product:** pm-AMM is the price engine for every big match. Terrace opens each market at the bookmakers' line, fans trade YES/NO in the match page, and our Envio indexer streams the trade flow live.
- **How it settles:** the Terrace Resolver settles each market, using quorum, the dispute window and Chainlink CRE.
- **Code:** `resolver-node/src/jobs/pmamm.ts` opens, trades and resolves markets; the UI is `app/src/components/PmAmmCard.tsx`; the indexer is in `indexer`.

## Helius
Helius RPC powers the app and the reporter node (server-side only, the key never ships to the browser).

## Devnet program IDs
- Terrace Resolver: `Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja`
- Terrace: `G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7`

## Tweet (draft)
Every group chat is full of football calls nobody can hold you to.

Terrace on @solana turns them into markets: back or fade your mates' takes, Flash calls in-play, 1v1s by link, parlays, private leagues, and a Game Day view of everything you're on, built around @KyleSamani's game-day mode RFP.

Settled by our open-source resolver: @chainlink CRE, or any API. pm-AMM by PREDICT. Your Claude can play too: npx -y terrace-solana-mcp

▶️ solana.terrace.social
