/**
 * The Gaffer on Solana: an autonomous AI pundit. Ported from monad/agents/pundit.ts.
 *
 *   bun run gaffer        (agents/.env: GAFFER_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY, API_FOOTBALL_KEY,
 *                          optional MINTER_KEY / ONBOARD_URL for tUSD, TAKE_COMPILER_URL, GAFFER_STAKE)
 *
 * Every 10 minutes:
 *   1. For upcoming fixtures on the resolver without one of its takes, asks the AI for one sharp,
 *      checkable take.
 *   2. Runs it through Terrace's take compiler; only a take with a data rule is listed, so the
 *      resolver's reporters settle it from match data with no judgement call.
 *   3. Lists it: resolver `create_question` (binary, rule = the compiled JSON) + terrace
 *      `create_market` (TAKE, room = the match), then backs YES with a small stake.
 *   4. Fades the crowd: on open takes where one side holds 80%+ of a $5+ pool, takes the lonely side.
 */
import { binaryQuestionId, createQuestionIx, KIND, questionPda } from "@terrace/resolver-sdk";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID, ata, betIx, BN, env, gameConfig, key, log, MARKET_OFFSETS, memcmp, nowS, P, POSITION_OFFSETS,
  RESOLVER_ID, send, shortErr, terrace, toBig, toNum, TOKEN_PROGRAM_ID, topUp, upcomingFixtures, usd, writeText,
} from "./lib";

const NAME = env.AGENT_NAME ?? "The Gaffer";
const STAKE = BigInt(Math.round(Number(env.GAFFER_STAKE ?? "2") * 1e6));
const COMPILER = env.TAKE_COMPILER_URL ?? "https://solana.terrace.social/api/compile-take";
const me = key("GAFFER_KEY");
const program = terrace(me)!;
if (!program) throw new Error("terrace IDL not found (solana/target/idl/terrace.json)");

// Gemini/Claude sometimes wrap the call in chat. Keep the last line that reads like a prediction.
function cleanTake(raw: string): string | null {
  const lines = raw
    .split("\n")
    .map((l) => l.replace(/[*_#`]/g, "").replace(/^\s*(prediction|my call|take)\s*:\s*/i, "").replace(/^["“'\s-]+|["”'\s]+$/g, "").trim())
    .filter(Boolean);
  const take = lines[lines.length - 1];
  if (!take || take.endsWith(":") || take.endsWith("?") || take.split(/\s+/).length > 16) return null;
  return take;
}

const REST_MS = 6 * 3_600_000;
const MAX_TRIES = 3;
const attempts = new Map<number, { tries: number; until: number }>();
const failed = (id: number) => {
  const a = attempts.get(id) ?? { tries: 0, until: 0 };
  attempts.set(id, { tries: a.tries + 1, until: Date.now() + REST_MS });
};
const resting = (id: number) => {
  const a = attempts.get(id);
  return !!a && (a.tries >= MAX_TRIES || Date.now() < a.until);
};

type Compiled = { spec?: string; reading?: string; closeTime?: number; ai?: string; error?: string };
async function compile(text: string, fixtureId: number): Promise<Compiled> {
  const res = await fetch(COMPILER, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, fixtureId }) });
  return (await res.json().catch(() => ({ error: `compiler ${res.status}` }))) as Compiled;
}

async function myMarkets() {
  return program.account.market.all([memcmp(MARKET_OFFSETS.CREATOR, me.publicKey.toBytes())]);
}

async function postTakes() {
  const matches = await upcomingFixtures(15 * 60, 30);
  const done = new Set((await myMarkets()).map((m) => toNum(m.account.fixtureId)));
  const game = (await gameConfig())!;
  let listed = 0, tried = 0;
  for (const m of matches) {
    if (listed >= 3 || tried >= 6) break;
    if (done.has(m.id) || resting(m.id)) continue;
    tried++;
    const raw = await writeText(
      `You are a sharp, funny football pundit on a fan app. For ${m.home} v ${m.away} (kickoff ${new Date(m.kickoff * 1000).toISOString()}), ` +
        `give ONE confident prediction under 12 words that can be checked from match data: ` +
        `a named player scoring (optionally before a minute), total goals, a red card, corners, or the result. ` +
        `One single condition, never two joined with "and" or "with", and never a winning margin ("by two goals"). Reply with the prediction only.`,
    );
    const take = cleanTake(raw);
    if (!take) {
      log(`skipped ${m.home} v ${m.away}: no clean prediction`);
      if (raw) failed(m.id);
      continue;
    }
    let compiled = await compile(take, m.id);
    if (!compiled.spec && compiled.ai === "busy") {
      await Bun.sleep(3000);
      compiled = await compile(take, m.id);
    }
    if (!compiled.spec) {
      failed(m.id);
      log(`skipped "${take}": no data rule${compiled.ai ? ` (take reader ${compiled.ai})` : compiled.error ? ` (${compiled.error})` : ""}`);
      continue;
    }
    // The take closes at the compiler's close time, never after kickoff; reporters may answer from then.
    const closesAt = Math.min(compiled.closeTime ?? m.kickoff, m.kickoff);
    const nonce = BigInt(Date.now());
    const id = binaryQuestionId(me.publicKey, nonce, compiled.spec);
    const question = questionPda(id, RESOLVER_ID);
    try {
      await topUp(me, STAKE * 5n);
      const marketId = toBig((await gameConfig())!.marketCount);
      const market = P.market(marketId);
      const create = await program.methods
        .createMarket(0, new BN(closesAt), false, new BN(m.id), take)
        .accountsPartial({
          game: P.game(), market, vault: ata(market, game.usdMint), usdMint: game.usdMint, question, fixture: null,
          creator: me.publicKey, tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
        })
        .instruction();
      // Two transactions: a 600-byte rule plus the market's accounts can overflow one.
      await send([createQuestionIx(me.publicKey, { id, kind: KIND.BINARY, fixtureId: m.id, notBefore: closesAt, rule: compiled.spec }, RESOLVER_ID)], [me]);
      await send([create, await betIx(me, market, 0, STAKE)], [me]);
      log(`listed #${marketId} "${take}" (${m.home} v ${m.away}), backed YES ${usd(STAKE)}: ${compiled.reading}`);
      listed++;
    } catch (e) {
      log(`listing "${take}" failed: ${shortErr(e)}`);
    }
  }
}

async function fadeTheCrowd() {
  const now = nowS();
  const takes = (await program.account.market.all([memcmp(MARKET_OFFSETS.KIND, [0])])).filter(
    (m) => !m.account.sealed && toNum(m.account.closesAt) > now + 60 && !m.account.creator.equals(me.publicKey),
  );
  if (!takes.length) return;
  const mine = new Set((await program.account.position.all([memcmp(POSITION_OFFSETS.USER, me.publicKey.toBytes())])).map((p) => p.account.market.toBase58()));
  for (const t of takes) {
    if (mine.has(t.publicKey.toBase58())) continue;
    const [yes, no] = (t.account.pools as { toString(): string }[]).map((x) => Number(x.toString()));
    const total = yes + no;
    if (total < 5e6) continue;
    const lonely = yes / total >= 0.8 ? 1 : no / total >= 0.8 ? 0 : -1;
    if (lonely < 0) continue;
    try {
      await topUp(me, STAKE * 2n);
      await send([await betIx(me, t.publicKey, lonely, STAKE)], [me]);
      log(`faded the crowd on "${t.account.text}" (${lonely === 1 ? "no" : "yes"}, pool ${usd(total)})`);
    } catch (e) {
      log(`fade on #${t.account.id} failed: ${shortErr(e)}`);
    }
  }
}

log(`${NAME} (${me.publicKey.toBase58()}) is on the terrace`);
if (!(await gameConfig())) throw new Error("terrace game not initialised on this cluster yet");
const once = process.argv.includes("--once");
for (;;) {
  try {
    await topUp(me, STAKE * 5n);
    await postTakes();
    await fadeTheCrowd();
  } catch (e) {
    log("round failed:", shortErr(e));
  }
  if (once) break;
  await Bun.sleep(10 * 60_000);
}
process.exit(0);
