/**
 * Terrace House on Solana: opening liquidity for new markets. Ported from monad/agents/house.ts.
 *
 * A fresh pari-mutuel market has no price until fans bet. The house seeds each new market once so it
 * opens at a real price:
 *   - RESULT (home/draw/away), OVER25 and BTTS markets at the bookmakers' line (API-Football /odds,
 *     median across books, fetched once per fixture: the opening line),
 *   - chat takes whose rule is really a standard market at that market's line, other takes at evens.
 * On Solana one position holds stakes on every side, so a single HOUSE_KEY wallet seeds all sides.
 *
 * Limits: HOUSE_SEED per market (default $20), HOUSE_DAILY_CAP (default $300), only markets with at
 * most one fan in, never sealed markets, never within 30 minutes of close.
 *
 *   bun run house    (agents/.env: HOUSE_KEY, API_FOOTBALL_KEY, optional MINTER_KEY / ONBOARD_URL)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeQuestion } from "@terrace/resolver-sdk";
import { AGENT_DIR, betIx, connection, env, gameConfig, key, log, MARKET_OFFSETS, memcmp, nowS, POSITION_OFFSETS, send, shortErr, terrace, toNum, topUp, usd } from "./lib";

const SEED = BigInt(Math.round(Number(env.HOUSE_SEED ?? "20") * 1e6));
const DAILY_CAP = BigInt(Math.round(Number(env.HOUSE_DAILY_CAP ?? "300") * 1e6));
const EVERY_MS = 120_000;
const MIN = 100_000n; // don't place dust: 10 cents
const house = key("HOUSE_KEY");
const program = terrace(house)!;
if (!program) throw new Error("terrace IDL not found (solana/target/idl/terrace.json)");

type Line = { home?: number; draw?: number; away?: number; over25?: number; under25?: number; bttsYes?: number; bttsNo?: number };
type State = { day: string; spent: string; seeded: string[]; lines: Record<string, Line | null> };
const statePath = join(AGENT_DIR, ".house-state.json");
const today = () => new Date().toISOString().slice(0, 10);
function loadState(): State {
  try {
    const s = JSON.parse(readFileSync(statePath, "utf8")) as State;
    return s.day === today() ? { ...s, lines: s.lines ?? {} } : { day: today(), spent: "0", seeded: s.seeded ?? [], lines: s.lines ?? {} };
  } catch {
    return { day: today(), spent: "0", seeded: [], lines: {} };
  }
}
const saveState = (s: State) => writeFileSync(statePath, JSON.stringify({ ...s, seeded: s.seeded.slice(-1000) }));

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Opening line for a fixture, once (cached in the state file; null = the books have none). */
async function openingLine(state: State, fixtureId: number): Promise<Line | undefined> {
  if (fixtureId in state.lines) return state.lines[fixtureId] ?? undefined;
  if (!env.API_FOOTBALL_KEY) return undefined;
  type ApiOdds = { bookmakers: { bets: { id: number; values: { value: string; odd: string }[] }[] }[] };
  try {
    const res = await fetch(`https://v3.football.api-sports.io/odds?fixture=${fixtureId}`, { headers: { "x-apisports-key": env.API_FOOTBALL_KEY } });
    const body = (await res.json()) as { response?: ApiOdds[]; errors?: unknown };
    if (body.errors && Object.keys(body.errors as object).length) throw new Error(JSON.stringify(body.errors));
    const row = body.response?.[0];
    const pick = (bet: number, value: string) =>
      median((row?.bookmakers ?? []).flatMap((b) => b.bets.filter((x) => x.id === bet).flatMap((x) => x.values.filter((v) => v.value === value).map((v) => Number(v.odd)))));
    state.lines[fixtureId] = row
      ? { home: pick(1, "Home"), draw: pick(1, "Draw"), away: pick(1, "Away"), over25: pick(5, "Over 2.5"), under25: pick(5, "Under 2.5"), bttsYes: pick(8, "Yes"), bttsNo: pick(8, "No") }
      : null;
    saveState(state);
    return state.lines[fixtureId] ?? undefined;
  } catch (e) {
    log(`odds for ${fixtureId}: ${shortErr(e)}`);
    return undefined;
  }
}

/** Probability per side, by market kind: RESULT [home, draw, away], OVER25 [over, under], BTTS [yes, no], TAKE [yes, no]. */
function chances(kind: number, outcomes: number, line?: Line): number[] {
  const inv = (x?: number) => (x ? 1 / x : 0);
  const norm = (xs: number[]) => {
    const t = xs.reduce((a, b) => a + b, 0);
    return t > 0 ? xs.map((x) => x / t) : Array(outcomes).fill(1 / outcomes);
  };
  if (line && kind === 1 && line.home && line.draw && line.away) return norm([inv(line.home), inv(line.draw), inv(line.away)]);
  if (line && kind === 2 && line.over25 && line.under25) return norm([inv(line.over25), inv(line.under25)]);
  if (line && kind === 3 && line.bttsYes && line.bttsNo) return norm([inv(line.bttsYes), inv(line.bttsNo)]);
  return Array(outcomes).fill(1 / outcomes);
}

/**
 * A take whose rule is really a standard market gets that market's line on its YES side:
 * "home win" (home > away), "away win", "draw", "over 2.5". Returns [p(yes), p(no)] or null.
 */
function takeChances(rule: string, line?: Line): number[] | null {
  if (!line) return null;
  try {
    const r = JSON.parse(rule) as { op?: string; value?: number; left?: { score?: { side?: string; period?: string } }; right?: { score?: { side?: string; period?: string } } };
    const l = r.left?.score, rt = r.right?.score;
    if (!l || (l.period ?? "fulltime") !== "fulltime") return null;
    const res = chances(1, 3, line);
    if (rt && (rt.period ?? "fulltime") === "fulltime") {
      if (r.op === ">" && l.side === "home" && rt.side === "away") return [res[0], 1 - res[0]];
      if (r.op === ">" && l.side === "away" && rt.side === "home") return [res[2], 1 - res[2]];
      if (r.op === "==" && ((l.side === "home" && rt.side === "away") || (l.side === "away" && rt.side === "home"))) return [res[1], 1 - res[1]];
    }
    if (l.side === "total" && !rt && ((r.op === ">" && (r.value === 2.5 || r.value === 2)) || (r.op === ">=" && r.value === 3))) return chances(2, 2, line);
  } catch {}
  return null;
}

async function round() {
  const state = loadState();
  const left = DAILY_CAP - BigInt(state.spent);
  if (left < SEED) return log(`daily cap reached (${usd(DAILY_CAP)}); waiting for tomorrow`);
  const now = nowS();
  const markets = (await program.account.market.all([memcmp(MARKET_OFFSETS.SEALED, [0])])).filter(
    (m) => toNum(m.account.closesAt) > now + 30 * 60 && m.account.bettors <= 1 && !state.seeded.includes(m.publicKey.toBase58()),
  );
  if (!markets.length) return;
  const mine = new Set((await program.account.position.all([memcmp(POSITION_OFFSETS.USER, house.publicKey.toBytes())])).map((p) => p.account.market.toBase58()));
  const todo = markets.filter((m) => !mine.has(m.publicKey.toBase58())).sort((a, b) => toNum(a.account.closesAt) - toNum(b.account.closesAt));

  let budget = left;
  for (const m of todo) {
    if (budget < SEED) break;
    const kind = m.account.kind as number;
    const outcomes = m.account.outcomes as number;
    const fixtureId = toNum(m.account.fixtureId);
    const line = fixtureId ? await openingLine(state, fixtureId) : undefined;
    let p = chances(kind, outcomes, line);
    if (kind === 0) {
      const info = await connection.getAccountInfo(m.account.question);
      const rule = info ? decodeQuestion(new Uint8Array(info.data)).rule : "";
      p = takeChances(rule, line) ?? [0.5, 0.5];
    }
    // Top up so the whole pool (fan + house) sits at the line.
    const pools = (m.account.pools as { toString(): string }[]).slice(0, outcomes).map((x) => BigInt(x.toString()));
    const total = pools.reduce((a, b) => a + b, 0n) + SEED;
    let adds = pools.map((pool, i) => {
      const want = BigInt(Math.round(Number(total) * p[i])) - pool;
      return want < 0n ? 0n : want;
    });
    const sum = adds.reduce((a, b) => a + b, 0n);
    adds = sum > 0n ? adds.map((a) => (a * SEED) / sum) : adds;
    adds = adds.map((a) => (a < MIN ? 0n : a));
    const spend = adds.reduce((a, b) => a + b, 0n);
    if (spend === 0n) {
      state.seeded.push(m.publicKey.toBase58());
      saveState(state);
      continue;
    }
    try {
      await topUp(house, SEED * 3n);
      const ixs = [];
      for (const [side, amount] of adds.entries()) if (amount > 0n) ixs.push(await betIx(house, m.publicKey, side, amount));
      await send(ixs, [house]);
      budget -= spend;
      state.spent = String(BigInt(state.spent) + spend);
      state.seeded.push(m.publicKey.toBase58());
      saveState(state);
      log(`seeded #${m.account.id} ${["take", "result", "over 2.5", "btts"][kind]} "${m.account.text.slice(0, 50)}": ${adds.map((a) => usd(a)).join(" / ")} (line ${p.map((x) => `${(x * 100).toFixed(0)}%`).join("/")})`);
    } catch (e) {
      state.seeded.push(m.publicKey.toBase58()); // closed or rejected: don't retry
      saveState(state);
      log(`skipped #${m.account.id}: ${shortErr(e)}`);
    }
  }
}

log(`Terrace House ${house.publicKey.toBase58()}: ${usd(SEED)} a market, ${usd(DAILY_CAP)} a day`);
if (!(await gameConfig())) throw new Error("terrace game not initialised on this cluster yet");
const once = process.argv.includes("--once");
for (;;) {
  await round().catch((e) => log("round failed:", shortErr(e)));
  if (once) break;
  await Bun.sleep(EVERY_MS);
}
process.exit(0);
