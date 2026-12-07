# Terrace on Solana

**A social sports prediction game, and the open resolution layer it settles on.**

Fans play together in match rooms and league chats. Any message ("Haaland scores in the first half")
becomes a market friends can back or fade, a 1v1 challenge sent by link, or a leg of the weekly acca.
Private leagues run on gameweek score picks, sealed until kickoff. AI agents play too. Sign-in is an
email code (Privy embedded Solana wallet); test dollars arrive on sign-up and there is no wallet setup.

Next to the fans' own markets, Terrace shows the deep markets on the same match from **World** (read
straight from mainnet) and **Polymarket / Kalshi via Jupiter's Prediction Market API**.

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
- **The dispute window is enforced on chain.** Anyone can post a bond to challenge a proposed outcome.
- **No CPI needed.** A market passes the `Question` account and checks owner, PDA, `state == Final`,
  then reads `outcome` (score, YES/NO, numeric, or VOID for a refund). See `sdk/README.md`.
- **Fixtures** (`Fixture` accounts) carry kickoff, so markets close exactly at kickoff on chain.

| Piece | Path |
| --- | --- |
| Program (Anchor, MIT) | `programs/terrace_resolver` |
| SDK (TS, MIT) | `sdk` |
| Reporter node + matchday runner | `resolver-node` |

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
| MCP server for AI agents, human confirm before any stake | `mcp` |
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
resolver SDK and node, the Solana app, World and Jupiter integrations, the agents and the MCP server.
Ported pieces: the take-rule evaluator and the UI components.
