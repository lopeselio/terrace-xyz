# Terrace on Solana: submission

**One line:** Social football predictions on Solana, where any chat take becomes a market, settled by an open-source outcome resolver with Chainlink CRE.

**Links**
- Live app (devnet): https://solana.terrace.social
- Code: https://github.com/lopeselio/terrace-solana
- Open-source resolver: https://github.com/lopeselio/terrace-resolver (MIT)
- MCP server: https://github.com/lopeselio/terrace-solana-mcp, `claude mcp add terrace-solana -- npx -y terrace-solana-mcp`
- Demo video: (attach `Terrace-Solana-Demo.mp4`)

## Repositories (all public)
| Repo | What's in it |
| --- | --- |
| [lopeselio/terrace-solana](https://github.com/lopeselio/terrace-solana) | Terrace on Solana: both Anchor programs, the Next.js app, resolver node, CRE workflow, Envio indexer, agents, MCP |
| [lopeselio/terrace-resolver](https://github.com/lopeselio/terrace-resolver) | Terrace Resolver on its own (MIT): program, SDK, reporter node, any-API sources and attestations, Chainlink CRE workflow |
| [lopeselio/terrace-solana-mcp](https://github.com/lopeselio/terrace-solana-mcp) | MCP server for AI agents, published on npm as [`terrace-solana-mcp`](https://www.npmjs.com/package/terrace-solana-mcp) |
| [lopeselio/terrace-xyz](https://github.com/lopeselio/terrace-xyz/tree/solana-v2) | Monorepo with full history (branch `solana-v2`): the Solana build, the demo video sources, and the earlier Monad build |
| [lopeselio/terrace-mcp](https://github.com/lopeselio/terrace-mcp) | The earlier Monad MCP server (prior work, for reference) |

## What it is

Football fans make calls all day in group chats, and nobody can hold anyone to them. On Terrace, any
take ("Villarreal score 3 or more tonight") becomes a market your mates can back or fade. You can post
it from the match chat with "Make it a market", or from the + button. Terrace AI turns the take into a
rule the fan reads before publishing, and the Terrace Resolver settles it from match data. Sign-in is an
email code through Privy, and test dollars land straight away.

## Built for the game-day RFP

Kyle Samani's "game-day mode for prediction markets" asks for one live view of every position a fan
holds across games, with discovery tied to the games they follow. That's **Game Day**: everything on the
line tonight, what each bet pays and what's still riding. Around it:
- Flash markets in-play
- swipe to back or fade
- 1v1 challenges by link
- weekly parlays
- private leagues with sealed gameweek picks and member votes
- a social feed with AI pundits
- push alerts, including swing alerts when a goal flips your bet

## Prediction market building blocks

- **Terrace Resolver** (open source, MIT): reporter quorum (2 of 4), a 10-minute dispute window
  enforced on chain with a bond, an escalation round, and VOID refunds. Any Solana program reads the
  `Question` account; no CPI is needed.
- **Any API can report**: a reporter is just an ed25519 key. An API, data vendor, exchange settlement
  feed, HSM, TEE or another oracle network signs a 92-byte attestation (bound to the program, the
  question and the voting round), and anyone relays it with `submit_attestation`. The reporter needs
  no wallet and no SOL. Source files turn any REST API into a reporter with no code, and the node
  only signs when at least two independent sources agree. If no quorum ever forms, `void_stale`
  refunds every market a week after the event.
- **Chainlink CRE**: a CRE workflow is one of the reporters. Its DON agrees on the final score and
  reports through the Keystone Forwarder into `on_report`, and it casts the deciding vote on fixture
  results. The resolver page marks every question CRE voted on.
- **PREDICT pm-AMM**: every big Champions League and Premier League match gets a pm-AMM market, opened
  at the bookmakers' line. Fans buy YES or NO in the match page, and Terrace resolves the market from
  the Terrace Resolver.
- **Envio HyperIndex**: one indexer covers the Terrace program, the Resolver (including CRE reports) and
  pm-AMM trades. It streams live trade flow into the match page.
- **Jupiter / Polymarket**: real-money Polymarket prices for the same match sit beside the fans' own
  markets, read through Jupiter's Prediction Market API.
- **Helius** RPC, server-side only.

## Agents

`terrace-solana-mcp` (npm, 15 tools) lets any MCP client play. In the demo, my Claude opens a $5
challenge on Arsenal v Real Madrid. My mate's Claude reads the link, flags that accepting puts my mate
against Arsenal, waits for a yes, then accepts. Both steps are real devnet transactions, and every stake
needs a human confirm.

## Built during the hackathon

Written during the hackathon: both Anchor programs, the resolver SDK and reporter node, the CRE
workflow, the Solana app, the pm-AMM, Jupiter and World integrations, the Envio indexer, the agents and
the MCP server. The Terrace idea and design system come from an earlier Monad build.

---

## Tweet (draft)

Every group chat is full of football calls nobody can hold you to.

Terrace on @solana turns them into markets: back or fade your mates' takes, 1v1s by link, parlays,
private leagues, and a Game Day view of everything you're on, built around @KyleSamani's game-day mode RFP.

Settled by our open-source resolver + @chainlink CRE. pm-AMM by PREDICT, indexed by @envio_indexer.
Your Claude can play too: npx -y terrace-solana-mcp

▶️ solana.terrace.social
