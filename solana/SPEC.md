# Terrace on Solana: build spec

Built for the Solana perps & prediction markets hackathon (closes Tue 8 Dec 2026, 21:00 UTC).
Everything in `solana/` was written during the hackathon. The Terrace idea, design system and
the Monad build in `monad/` predate it; parts of the Monad rule evaluator and UI are ported.

## Layout
- `programs/terrace_resolver` (Anchor, MIT): **open-source outcome resolution layer** any Solana
  prediction market can read. Reporter quorum + on-chain dispute window + escalation.
- `programs/terrace` (Anchor): the game. tUSD test dollars, markets on takes and fixtures,
  1v1 challenges, parlays (weekly pot), leagues with gameweek picks, sealed picks, governance.
- `resolver-node/` (bun/TS): reporter node(s). Seeds fixtures from API-Football, votes results,
  evaluates take rules (ported `rules.ts`), AI judge for rule-less takes, finalize crank,
  reveals sealed picks after kickoff. `bun run matchday` runs it all on a loop.
- `cre/` CRE workflow that acts as one reporter (Chainlink CRE Solana write), stretch.
- `app/` Next.js 15 PWA, ported from `monad/app`: same UI. Privy (email + Solana embedded
  wallet). Server pays fees (fee payer co-sign) or drips SOL; server mints tUSD on sign-up.
- `agents/` The Gaffer (AI pundit posting takes) and Terrace House (market maker) on Solana.
- `sdk/` `@terrace/resolver-sdk`: PDAs, decoders, outcome helpers for third parties.

## Network
Devnet. RPC from env `SOLANA_RPC_URL` (Helius devnet), default `https://api.devnet.solana.com`.
Program IDs and mint in `solana/deployments/devnet.json` once deployed.

## terrace_resolver

Accounts (PDAs, all seeds byte strings):
- `ResolverConfig` `["config"]`: admin, reporters: Vec<Pubkey> (≤ 8), quorum u8,
  dispute_window i64 (s), dispute_bond u64 (lamports), treasury Pubkey, question_count u64.
- `Fixture` `["fixture", fixture_id u64 LE]`: fixture_id u64, league u32, season u16,
  home u32, away u32 (API-Football team ids), kickoff i64, updated_at i64, bump.
  Upserted by any reporter (`upsert_fixture`). Kickoff is what betting locks on.
- `Question` `["question", id [u8;32]]`:
  - id [u8;32], creator Pubkey, kind u8, fixture_id u64, not_before i64, created_at i64
  - rule String (≤ 600 bytes; JSON rule or plain text for AI-judged takes)
  - state u8: 0 Open, 1 Proposed, 2 Disputed, 3 Final
  - round u8, votes Vec<Vote{reporter Pubkey, outcome u64}> (≤ 8, cleared each round)
  - outcome u64, proposed_at i64, finalized_at i64, disputer Pubkey, bond u64, bump
- Question kinds and outcome encoding (u64):
  - `KIND_FIXTURE = 0` score: `outcome = 1<<32 | home_goals<<8 | away_goals` (FT, incl. ET
    excluded). Id = `"fx" ++ fixture_id LE (8) ++ zeros`. Use `fixtureQuestionId(id)`.
  - `KIND_BINARY = 1` yes/no take: `1 = YES`, `2 = NO`.
  - `KIND_NUMERIC = 2` (stat questions): raw value + 1<<32.
  - Any kind: `VOID = u64::MAX` (postponed, abandoned, unresolvable) → markets refund.
  - Binary question id = sha256(creator ++ nonce u64 LE ++ rule) computed client side.

Instructions:
- `init_config(reporters, quorum, dispute_window, dispute_bond)` admin once.
- `set_reporters(reporters, quorum)`, `set_params(dispute_window, dispute_bond, treasury)` admin.
- `upsert_fixture(fixture_id, league, season, home, away, kickoff)` reporter.
- `create_question(id, kind, fixture_id, not_before, rule)` anyone (pays rent).
- `vote(outcome)` reporter; allowed when state Open (round 0) or Disputed, and now ≥ not_before.
  One vote per reporter per round (re-vote replaces). When `quorum` votes agree:
  - from Open → Proposed (proposed_at = now). Event `Proposed`.
  - from Disputed → Final immediately (escalation round is final). Bond: if the final outcome
    differs from the disputed proposal, bond returned to disputer, else to treasury.
- `dispute()` anyone, state Proposed, now < proposed_at + dispute_window; pays `dispute_bond`
  lamports into the question PDA; state → Disputed, round += 1, votes cleared. Event `Disputed`.
- `finalize()` anyone, state Proposed, now ≥ proposed_at + dispute_window → Final. Event.
- Consumers read `Question` directly: check account owner == resolver program id,
  PDA matches, `state == 3`, then use `outcome`.

## terrace (game)

Money: tUSD, SPL mint, 6 decimals, mint authority PDA `["mint_auth"]`.

- `GameConfig` `["game"]`: admin, minter (server key that onboards), usd_mint, resolver
  program id, reveal_authority (resolver node key that opens sealed picks), market_count u64,
  duel_count u64, league_count u64, parlay_count u64.
- `init_game(minter, reveal_authority)` admin; creates mint.
- `faucet(amount)` signer = minter, mints tUSD to the user's ATA. `Claim` PDA
  `["claim", user]` records total claimed (cap 1,000 tUSD).

Markets (pari-mutuel, 2 or 3 outcomes):
- `Market` `["market", id u64 LE]`: id, creator, question Pubkey (resolver Question),
  fixture_id u64, kind u8 (0 TAKE yes/no, 1 RESULT 1X2 [home,draw,away], 2 OVER25 [over,under],
  3 BTTS [yes,no]), outcomes u8, closes_at i64 (fixture kickoff, or creator time for in-play
  takes ≥ now), text String (≤ 200), sealed bool, pools [u64;3], bettors u32, room u64 (chat
  room id the take came from, 0 none), created_at, bump. Vault = ATA of market PDA.
- `create_market(kind, fixture_id, closes_at, sealed, room, text)` → needs resolver Question
  account already created (TAKE: binary question; others: the fixture question).
  Standard markets for a fixture are `kind 1..3` with id derived on chain from counter; app
  finds them via `getProgramAccounts` memcmp on fixture_id + kind.
- `Position` `["pos", market, user]`: market, user, stakes [u64;3], sealed_stake u64,
  commitment [u8;32], claimed bool.
- `bet(side, amount)` before closes_at. `bet_sealed(amount, commitment, ciphertext ≤ 96B)`:
  stake goes into `sealed_stake`; side hidden; ciphertext emitted in an event, encrypted to the
  reveal authority's X25519 key (ported `sealed.ts`). commitment = sha256(side u8 ++ salt 32).
- `reveal(side, salt)` reveal_authority or owner, after closes_at: checks commitment, moves
  sealed_stake into stakes[side] and the pool. Unrevealed sealed stakes refund on claim.
- `claim()` after the question is Final: winners share all pools pro rata to their stake on
  the winning side; VOID or nobody on the winning side → full refund. TAKE: YES=1→side 0, NO=2→
  side 1. RESULT/OVER25/BTTS derive from the fixture score.

1v1 challenges:
- `Duel` `["duel", id u64 LE]`: id, challenger, opponent (default = open to anyone), market
  Pubkey (the market the call is about) , side u8 (challenger's side), stake u64, accepted
  bool, settled bool, message String (≤ 140), created_at.
- `create_duel(market, side, stake, opponent, message)`, `accept_duel()` (opponent takes the
  other side, same stake), `cancel_duel()` challenger before accept, `claim_duel()` after the
  market's question Final: winner takes 2× stake, void/nobody → refunds.

Parlays (weekly pot):
- `Parlay` `["parlay", id u64 LE]`: id, owner, week u32 (unix/604800), legs Vec<Leg{market
  Pubkey, side u8}> (2..=6), stake u64, claimed bool.
- `Pot` `["pot", week u32 LE]`: week, total_stake u64, winning_stake u64, settled_count u32,
  parlay_count u32. Vault = ATA of pot PDA.
- `place_parlay(week, legs, stake)`; `grade_parlay()` permissionless after all leg questions
  Final (pass markets + questions as remaining accounts) → marks won/lost, adds to
  winning_stake; `claim_parlay()` after the week ends + 2 days: winners split the pot pro rata.

Leagues:
- `League` `["league", id u64 LE]`: id, owner, name String (≤ 40), private bool, code_hash
  [u8;32] (sha256 of invite code, zero if public), entry_fee u64, gameweek u16 (current),
  members u32, pot u64, sealed bool (hidden tables until gameweek ends), ended bool,
  champion Pubkey.
- `Member` `["member", league, user]`: points u32, exact u16, results u16, joined_at.
- `Gameweek` `["gw", league, gw u16 LE]`: fixtures Vec<u64> (≤ 10), opens_at, locks_at (first
  kickoff), scored bool.
- `Picks` `["picks", league, gw, user]`: preds Vec<(fixture u64, home u8, away u8)> or sealed
  commitment + ciphertext; scored bool.
- Instructions: `create_league`, `join_league(code)`, `set_gameweek(fixtures)` owner or passed
  proposal, `submit_picks`, `submit_sealed_picks`, `reveal_picks`, `score_picks()`
  permissionless with fixture questions as remaining accounts (exact 3, result 1),
  `crown(champion)` permissionless after season end: pays pot to max-points member.
- Governance: `Proposal` `["prop", league, n u32]`: kind (0 next gameweek fixtures, 1 featured
  take market, 2 entry fee), payload, yes/no u32, ends_at, executed. `propose`, `vote_proposal`
  (`ProposalVote` `["pvote", prop, user]`), `execute_proposal`.

Off chain (Azure Table Storage, as on Monad): chat messages per room, follows, reactions,
push subscriptions. A chat message → "Make it a market" → AI take compiler → resolver
`create_question` + terrace `create_market(room = room id)`.

Points: computed by the app from on-chain positions (same rules as `monad/app/src/lib/terracePoints.ts`).
