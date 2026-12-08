/**
 * Resolver jobs: fixtures, results, questions (rules + AI judge), finalize crank.
 * Every reporter key in REPORTER_KEYS votes on its own; once `quorum` agree the question is Proposed,
 * and after the dispute window anyone (this crank) finalizes it.
 */
import { PublicKey } from "@solana/web3.js";
import {
  createQuestionIx, describeOutcome, encodeScore, finalizeIx, fixtureQuestionId, fixtureQuestionPda, fixturePda,
  KIND, NO, STATE, upsertFixtureIx, VOID, voteIx, YES, type Question,
} from "@terrace/resolver-sdk";
import { askVerdict, type Verdict } from "../ai";
import { allFixtures, existing, nowS, questions, resolverConfig, send, shortErr, type Located } from "../chain";
import { CRE_GRACE_S, DAYS_AHEAD, judge, LEAGUES, log, MAX_NEW_FIXTURES, reporters, RESOLVER_ID, short, VOID_AFTER_S } from "../config";
import { CALLED_OFF, FINISHED, dayFixtures, fixtureDetails, ON_HOLD, regulationScore, type ApiFixture } from "../football";
import { evaluate, evidence, matchOver, parseRule } from "../rules";
import { afterNewFixtures } from "./game";

async function activeReporters() {
  const cfg = await resolverConfig();
  if (!cfg) throw new Error("resolver config not initialised on chain yet");
  const mine = reporters.filter((r) => cfg.reporters.some((k) => k.equals(r.publicKey)));
  const strangers = reporters.filter((r) => !mine.includes(r));
  if (strangers.length) log("warn", `not registered as reporters: ${strangers.map((r) => short(r.publicKey)).join(", ")}`);
  return { cfg, mine };
}

/**
 * Each of our reporters votes `outcome`, skipping any that already voted it this round, until the
 * question reaches quorum (after which it stops taking votes until a dispute).
 */
export async function voteAll(job: string, q: Located<Question>, outcome: bigint, label: string) {
  const { cfg, mine } = await activeReporters();
  let agreeing = q.account.votes.filter((v) => v.outcome === outcome && cfg.reporters.some((k) => k.equals(v.reporter))).length;
  const disputer = q.account.disputer.equals(PublicKey.default) ? cfg.treasury : q.account.disputer;
  // Match results: leave the second vote to Chainlink CRE for a while; the rest of our keys are the fallback.
  const creTurn = q.account.kind === KIND.FIXTURE && Date.now() / 1000 < Number(q.account.notBefore) + CRE_GRACE_S;
  for (const r of creTurn ? mine.slice(0, 1) : mine) {
    if (agreeing >= cfg.quorum) break;
    if (q.account.votes.some((v) => v.reporter.equals(r.publicKey) && v.outcome === outcome)) continue;
    try {
      const sig = await send([voteIx(r.publicKey, q.address, outcome, disputer, cfg.treasury, RESOLVER_ID)], [r]);
      agreeing++;
      log(job, `${label}: reporter ${short(r.publicKey)} voted ${describeOutcome(q.account.kind, outcome)} (${agreeing}/${cfg.quorum}) ${short(sig)}`);
    } catch (e) {
      log(job, `${label}: vote by ${short(r.publicKey)} failed: ${shortErr(e)}`);
      return;
    }
  }
  if (agreeing >= cfg.quorum) {
    log(job, `${label}: ${q.account.state === STATE.DISPUTED ? "FINAL after escalation" : "proposed"} ${describeOutcome(q.account.kind, outcome)}`);
  }
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

export async function fixturesJob(): Promise<string> {
  const { mine } = await activeReporters();
  const payer = mine[0];
  if (!payer) return "no registered reporter key";
  // One request per day (DAYS_AHEAD + 1), filtered to our leagues, instead of one per league:
  // the API-Football quota is shared with the Monad runners.
  const wanted = new Map(LEAGUES.map((l) => [l.id, l.season]));
  const upcoming: ApiFixture[] = [];
  for (let d = 0; d <= DAYS_AHEAD; d++) {
    try {
      const day = await dayFixtures(new Date(Date.now() + d * 86_400_000));
      upcoming.push(...day.filter((f) => wanted.has(f.league.id) && f.fixture.status.short === "NS" && f.fixture.timestamp > nowS()));
    } catch (e) {
      log("fixtures", `day +${d}: ${shortErr(e)}`);
    }
  }
  if (!upcoming.length) return "no upcoming matches";

  const onChain = new Map((await allFixtures()).map((f) => [Number(f.account.fixtureId), f.account]));
  upcoming.sort((a, b) => a.fixture.timestamp - b.fixture.timestamp);
  const questionExists = await existing(upcoming.map((f) => fixtureQuestionPda(f.fixture.id, RESOLVER_ID)));

  let added = 0, moved = 0;
  const fresh: number[] = [];
  for (const [i, f] of upcoming.entries()) {
    if (added >= MAX_NEW_FIXTURES) break;
    const id = f.fixture.id;
    const kickoff = f.fixture.timestamp;
    const known = onChain.get(id);
    const ixs = [];
    if (!known || Number(known.kickoff) !== kickoff) {
      ixs.push(upsertFixtureIx(payer.publicKey, { fixtureId: id, league: f.league.id, season: f.league.season, home: f.teams.home.id, away: f.teams.away.id, kickoff }, RESOLVER_ID));
    }
    if (!questionExists[i]) {
      ixs.push(createQuestionIx(payer.publicKey, { id: fixtureQuestionId(id), kind: KIND.FIXTURE, fixtureId: id, notBefore: kickoff, rule: "" }, RESOLVER_ID));
    }
    if (!ixs.length) continue;
    try {
      await send(ixs, [payer]);
      const name = `${f.teams.home.name} v ${f.teams.away.name}`;
      if (known) moved++, log("fixtures", `${id} ${name}: kickoff moved to ${new Date(kickoff * 1000).toISOString()}`);
      else added++, fresh.push(id), log("fixtures", `${id} ${name} (${new Date(kickoff * 1000).toISOString().slice(0, 16)}Z) scheduled`);
    } catch (e) {
      log("fixtures", `${id}: ${shortErr(e)}`);
    }
  }
  const games = await afterNewFixtures(upcoming.map((f) => f.fixture.id)).catch((e) => `standard markets: ${shortErr(e)}`);
  return `${added} new, ${moved} moved of ${upcoming.length} upcoming${games ? `; ${games}` : ""}`;
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

export async function resultsJob(): Promise<string> {
  const now = nowS();
  const waiting = (await questions({ kind: KIND.FIXTURE, states: [STATE.OPEN, STATE.DISPUTED] })).filter((q) => Number(q.account.notBefore) <= now);
  if (!waiting.length) return "no matches waiting for a result";
  const details = await fixtureDetails(waiting.map((q) => Number(q.account.fixtureId)));
  let voted = 0;
  for (const q of waiting) {
    const id = Number(q.account.fixtureId);
    const f = details.get(id) ?? null;
    const kickoff = Number(q.account.notBefore);
    const late = now > kickoff + VOID_AFTER_S;
    let outcome: bigint | null = null;
    let why = "";
    if (!f) {
      if (late) (outcome = VOID), (why = "not found");
    } else {
      const st = f.fixture.status.short;
      if (FINISHED.has(st)) {
        const s = regulationScore(f as never);
        if (s) outcome = encodeScore(s.home, s.away);
      } else if (CALLED_OFF.has(st)) (outcome = VOID), (why = st);
      else if (ON_HOLD.has(st) && late) (outcome = VOID), (why = `${st} for ${VOID_AFTER_S / 3600}h`);
      else if (late && st !== "LIVE") (outcome = VOID), (why = `still ${st}`);
    }
    if (outcome === null) continue;
    const label = `match ${id}${f ? ` ${f.teams.home.name} v ${f.teams.away.name}` : ""}${why ? ` (${why})` : ""}`;
    await voteAll("results", q, outcome, label);
    voted++;
  }
  return `${voted} of ${waiting.length} under way had an answer`;
}

// ---------------------------------------------------------------------------
// Questions (binary takes)
// ---------------------------------------------------------------------------

/** Don't re-ask the AI judge every minute: a PENDING answer rests the question for a while. */
const judgeRest = new Map<string, number>();
const JUDGE_REST_MS = 10 * 60_000;

export async function questionsJob(): Promise<string> {
  const now = nowS();
  const waiting = (await questions({ kind: KIND.BINARY, states: [STATE.OPEN, STATE.DISPUTED] })).filter((q) => Number(q.account.notBefore) <= now);
  if (!waiting.length) return "no questions waiting";
  const details = await fixtureDetails(waiting.filter((q) => q.account.fixtureId > 0n).map((q) => Number(q.account.fixtureId)));
  let answered = 0;
  for (const q of waiting) {
    const key = q.address.toBase58();
    const fixtureId = Number(q.account.fixtureId);
    const f = fixtureId ? (details.get(fixtureId) ?? null) : null;
    const text = q.account.rule.trim();
    const isRule = text.startsWith("{");
    let verdict: Verdict = "PENDING";
    if (isRule) {
      const rule = parseRule(text);
      if (!rule || !fixtureId) verdict = "VOID"; // a broken rule can't be settled fairly: refund
      else if (f) verdict = evaluate(rule, f);
    } else if (!text) {
      verdict = "VOID";
    } else {
      if ((judgeRest.get(key) ?? 0) > Date.now()) continue;
      if (fixtureId && (!f || !matchOver(f))) continue; // the judge sees the whole match
      if (!judge) {
        log("questions", `${short(q.address)}: needs the AI judge but no ANTHROPIC_API_KEY / GEMINI_API_KEY`);
        continue;
      }
      try {
        verdict = await askVerdict(judge, {
          question: text,
          closedAt: new Date(Number(q.account.notBefore) * 1000).toISOString(),
          match: f ? evidence(f as never) : undefined,
        });
      } catch (e) {
        log("questions", `${short(q.address)}: judge failed: ${shortErr(e)}`);
      }
      if (verdict === "PENDING") judgeRest.set(key, Date.now() + JUDGE_REST_MS);
    }
    if (fixtureId && f && verdict === "PENDING" && Number(q.account.notBefore) + VOID_AFTER_S < now && !matchOver(f)) verdict = "VOID";
    log("questions", `${short(q.address)} "${text.slice(0, 70)}": ${verdict}${isRule ? " (rule)" : " (judge)"}`);
    if (verdict === "PENDING") continue;
    await voteAll("questions", q, verdict === "YES" ? YES : verdict === "NO" ? NO : VOID, `question ${short(q.address)}`);
    answered++;
  }
  return `${answered} of ${waiting.length} answered`;
}

// ---------------------------------------------------------------------------
// Finalize crank
// ---------------------------------------------------------------------------

export async function finalizeJob(): Promise<string> {
  const cfg = await resolverConfig();
  if (!cfg) return "resolver not initialised";
  const payer = reporters[0];
  if (!payer) return "no key to pay fees";
  const now = nowS();
  const ready = (await questions({ states: [STATE.PROPOSED] })).filter((q) => Number(q.account.proposedAt + cfg.disputeWindow) <= now);
  if (!ready.length) return "nothing past its dispute window";
  let done = 0;
  for (let i = 0; i < ready.length; i += 8) {
    const batch = ready.slice(i, i + 8);
    try {
      const sig = await send(batch.map((q) => finalizeIx(q.address, RESOLVER_ID)), [payer]);
      done += batch.length;
      for (const q of batch) log("finalize", `${short(q.address)} ${q.account.kind === KIND.FIXTURE ? `match ${q.account.fixtureId}` : "take"} FINAL ${describeOutcome(q.account.kind, q.account.outcome)} ${short(sig)}`);
    } catch (e) {
      log("finalize", `batch failed: ${shortErr(e)}`);
    }
  }
  return `finalized ${done}`;
}

export { fixturePda };
