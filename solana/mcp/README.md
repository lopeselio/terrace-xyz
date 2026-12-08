# terrace-solana-mcp

Terrace for AI agents on **Solana devnet**, over MCP. Your Claude finds a match, turns your take into a
rule in plain English, backs or fades markets, sends a 1v1 challenge link, accepts your mate's, and
collects. Every result comes from Terrace's **open resolver** (reporters vote, a quorum proposes,
anyone can dispute inside the window), which the agent can read, dispute and add questions to.

The Solana port of [`terrace-mcp`](../../monad/mcp) (Monad). Test dollars only.

## Add it to Claude Code

```bash
claude mcp add terrace-solana -- npx -y terrace-solana-mcp
```

Add `-s user` to have it in every project. Then ask *"Show my Terrace account"*: the first call creates
the agent's keypair (`~/.config/terrace/agent.json`) and asks the app's onboarding for test dollars.
Needs Node 20+. Optional env: `SOLANA_RPC_URL` (default public devnet), `TERRACE_APP_URL`
(default https://solana.terrace.social), `TERRACE_MAX_STAKE` (default 25), `TERRACE_KEYPAIR`.

Claude Desktop / Cursor: `{ "command": "npx", "args": ["-y", "terrace-solana-mcp"] }`.

From a checkout of the repo instead: `bun install && bun src/index.ts`.

## Tools

| Tool | Kind | What it does |
|---|---|---|
| `terrace_account` | read* | Address (creates the keypair on first run), tUSD and SOL, per-bet cap; asks onboarding when tUSD is 0 |
| `terrace_matches` | read | Matches on the resolver with ids, and their standard market ids (1X2, over 2.5, BTTS) |
| `terrace_preview_take` | read | The rule a take settles by, before any money moves |
| `terrace_challenge` | stake | New take (resolver question + take market) or existing market → 1v1 escrow; returns link + invite |
| `terrace_challenge_details` | read | A challenge from its link: take, sides, stake, status, result, winner |
| `terrace_accept_challenge` | stake | Take the other side by matching the stake |
| `terrace_call_off` | write | Call off your unaccepted challenge; stake comes back |
| `terrace_open_takes` | read | Open take markets, biggest pools first |
| `terrace_back` | stake | Back/fade a take, or bet a standard market (home/draw/away, over/under, yes/no) |
| `terrace_my_bets` | read | Challenges and market bets, and what's ready to collect |
| `terrace_game_day` | read | Open bets by match beside the score: winning or losing as it stands |
| `terrace_collect` | write | Finalizes answers past their dispute window, claims bets and 1v1s, refunds untaken challenges |
| `terrace_resolver_question` | read | A question's rule, state, reporter votes, quorum, answer, dispute countdown and bond |
| `terrace_resolver_dispute` | bond | Dispute a proposed answer inside the window by posting the SOL bond |
| `terrace_resolver_create_question` | write | New binary (take or rule; listed as a take market by default), numeric or fixture question |

**Human in the loop.** `stake` and `bond` tools, and `terrace_resolver_create_question`, return a
`PREVIEW` and send nothing unless called again with `confirm: true`. The server's instructions tell the
model to show the preview and get a clear yes first. Stakes are also capped by `TERRACE_MAX_STAKE`.

Sides: takes and both-teams-to-score `yes`/`no`, over 2.5 `over`/`under`, full-time result
`home`/`draw`/`away`. A 1v1 taker backs the other side (for a result market: "not" the challenger's pick).

## Configuration

| Variable | Default | |
|---|---|---|
| `TERRACE_KEYPAIR` | `~/.config/terrace/agent.json` | The agent's Solana keypair file; created (mode 600) on first run. One file per player |
| `SOLANA_RPC_URL` | `https://api.devnet.solana.com` | RPC |
| `TERRACE_APP_URL` | `https://play.terrace.social` | Onboarding (`POST /api/onboard {owner}`), names/live scores (`GET /api/matches`), challenge links `/c/<id>` |
| `TERRACE_COMPILER_URL` | `https://play.terrace.social/api/compile-take` | Take compiler (plain words → data rule). If it has no rule, the take text is stored for the resolver's AI judge |
| `TERRACE_MAX_STAKE` | `25` | Most one bet can stake, in test dollars |
| `TERRACE_PROGRAM_ID` / `RESOLVER_PROGRAM_ID` | `solana/deployments/devnet.json`, else Anchor.toml ids | Program ids |
| `TERRACE_IDL` | `solana/target/idl/terrace.json` | Game program IDL |
| `API_FOOTBALL_KEY` | | Optional: team names and live scores straight from API-Football |

## How it maps to the programs

- Matches are resolver `Fixture` accounts; each has a fixture `Question` (final score) and standard markets.
- A new take = resolver `create_question` (binary, rule = compiled JSON or plain text) + terrace
  `create_market` (TAKE, room = match), like `agents/gaffer.ts`. A 1v1 is `create_duel` on a market;
  `accept_duel`, `cancel_duel`, permissionless `claim_duel`.
- Payouts need the question to be **Final**: proposed by a reporter quorum, then either the dispute
  window passes (`finalize`, which `terrace_collect` sends) or an escalation round decides it.

## Test

```bash
bun test/local.ts
```

Starts its own `solana-test-validator` on port 18999 (faucet 19900) with `target/deploy/*.so`,
initialises both programs like `tests/e2e.ts`, stands in for the app (onboard, matches, compile-take) on
port 18990, and drives two agents (two server processes, two keypairs) through the MCP client: account,
matches, preview, challenge → accept, back/fade, call off, create a question, open takes, my bets, game
day, reporters propose, dispute + escalation, finalize via collect, payouts.

`bun test/client.ts <tool> '<json>'` calls one tool by hand.
