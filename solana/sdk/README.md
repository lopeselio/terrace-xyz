# @terrace/resolver-sdk

Read football outcomes from the **Terrace Resolver** on Solana, from any prediction market, bot or app.
MIT licensed. Needs only `@solana/web3.js` (accounts are decoded by hand; no IDL or Anchor required).

The resolver (`Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja`, devnet) holds one `Question` account per
question. Independent reporters vote an outcome; when `quorum` agree it is **Proposed** and a dispute
window opens. Anyone can dispute by posting a bond, which sends it to an escalation round whose quorum
answer is final. Undisputed answers are finalized by anyone once the window closes.

```
Open ──quorum──▶ Proposed ──window passes──▶ Final
                    │
                 dispute (bond)
                    ▼
                 Disputed ──quorum──▶ Final
```

## Outcomes (u64)

| Question kind | Outcome |
| --- | --- |
| `KIND.FIXTURE` (0) | `1<<32 \| home<<8 \| away`: 90-minute score (extra time and penalties excluded) |
| `KIND.BINARY` (1) | `1` YES, `2` NO |
| `KIND.NUMERIC` (2) | `1<<32 + value` |
| any | `VOID = 2^64-1`: postponed, abandoned, unresolvable. Refund your users. |

## Read a final answer

```ts
import { Connection } from "@solana/web3.js";
import { fetchFixtureResult, fetchQuestion, fixtureQuestionPda } from "@terrace/resolver-sdk";

const connection = new Connection("https://api.devnet.solana.com");

// A match, by its API-Football fixture id.
const r = await fetchFixtureResult(connection, 1208021);
if (r.final) console.log(r.void ? "void: refund" : `${r.score!.home}-${r.score!.away}`);

// Any question by address (a market stores the Question pubkey it settles on).
const answer = await fetchQuestion(connection, fixtureQuestionPda(1208021));
if (answer?.final) console.log(answer.readable); // "1-0", "YES", "NO" or "VOID"
```

`fetchQuestion` / `readQuestionAccount` check that the account is owned by the resolver program and
sits at the PDA for its own id before trusting it.

## Settle on it from your own program (no CPI)

Pass the `Question` account into your instruction and check, in this order:

1. `question.owner == Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja`
2. the 8-byte discriminator is `sha256("account:Question")[..8]`
3. the address equals `find_program_address(["question", id], resolver)` (or the one you stored at market creation)
4. `state == 3` (Final)
5. use `outcome`; `u64::MAX` means void

With Anchor you can depend on the `terrace_resolver` crate with the `cpi` feature and take
`Account<'info, terrace_resolver::Question>`, which does checks 1 and 2 for you, as the Terrace game does.

## Ids and PDAs

```ts
fixtureQuestionId(fixtureId)            // "fx" ++ fixture_id u64 LE ++ zero padding (32 bytes)
binaryQuestionId(creator, nonce, rule)  // sha256(creator ++ nonce u64 LE ++ rule)
configPda(), fixturePda(fixtureId), questionPda(id), fixtureQuestionPda(fixtureId)
```

Account layout offsets for `getProgramAccounts` filters are in `QUESTION_OFFSETS` (e.g. every Final
fixture question: `kind == 0` at 72, `state == 3` at 97).

## Ask a question of your own

Anyone can create a question (they pay its rent); the reporters answer it once `not_before` passes.
A JSON rule (`{ v: 1, left, op, right | value }`, see `resolver-node/src/rules.ts`) is settled from
API-Football match data; plain text is settled by the AI judge with web search.

```ts
import { binaryQuestionId, createQuestionIx, KIND, questionPda } from "@terrace/resolver-sdk";

const rule = JSON.stringify({ v: 1, left: { events: { type: "Card", detail: "Red Card" } }, op: ">=", value: 1 });
const id = binaryQuestionId(me.publicKey, Date.now(), rule);
const ix = createQuestionIx(me.publicKey, { id, kind: KIND.BINARY, fixtureId: 1208021, notBefore: kickoff, rule });
// later: fetchQuestion(connection, questionPda(id))
```

Also exported: `voteIx` (reporters), `disputeIx`, `finalizeIx`, `upsertFixtureIx`, outcome helpers
(`encodeScore`, `decodeScore`, `decodeBinary`, `describeOutcome`) and state names.

## Sealed picks (`@terrace/resolver-sdk/sealed`)

The Terrace game hides sealed bets and league picks until kickoff by encrypting them to the reveal
node's X25519 key (X25519 + XChaCha20-Poly1305). `sealBet`, `betCommitment`, `sealPicks`,
`picksCommitment` produce exactly what `bet_sealed` / `submit_sealed_picks` expect; the resolver node
opens them with `openBet` / `openPicks` after close.
