/** Puts the CRE demo fixture on devnet: 1208021, Man Utd 1-0 Fulham (16 Aug 2024), the match in
 *  cre/settlement/recorded.json. Then `cre workflow simulate ... --broadcast` has an open question to vote on.
 *    bun scripts/cre-demo-question.ts */
import { createQuestionIx, fixtureQuestionId, fixtureQuestionPda, KIND, upsertFixtureIx } from "@terrace/resolver-sdk";
import { connection, reporters, RESOLVER_ID } from "../src/config";
import { send } from "../src/chain";

const fixtureId = 1208021n;
const kickoff = BigInt(Date.UTC(2024, 7, 16, 19, 0) / 1000);
const q = fixtureQuestionPda(fixtureId, RESOLVER_ID);
if (await connection.getAccountInfo(q)) {
  console.log(`question ${q.toBase58()} already exists`);
} else {
  const payer = reporters[0];
  const sig = await send([
    upsertFixtureIx(payer.publicKey, { fixtureId, league: 39, season: 2024, home: 33, away: 36, kickoff }, RESOLVER_ID),
    createQuestionIx(payer.publicKey, { id: fixtureQuestionId(fixtureId), kind: KIND.FIXTURE, fixtureId, notBefore: kickoff, rule: "" }, RESOLVER_ID),
  ], [payer]);
  console.log(`question ${q.toBase58()} created: ${sig}`);
}
