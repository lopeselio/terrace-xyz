/**
 * pm-AMM jobs: open a "<home> win?" pm-AMM market for each big upcoming fixture, and resolve it from
 * the Terrace Resolver once the fixture's question is Final.
 *
 *   PMAMM_LEAGUES     API-Football league ids that get a pm-AMM market (default 2,39: UCL, Premier League)
 *   PMAMM_SEED_USDC   liquidity per new market, test USDC (default 150)
 *   PMAMM_DAYS        how far ahead to open markets (default 6)
 */
import { PublicKey } from "@solana/web3.js";
import { fetchFixtureResult } from "@terrace/resolver-sdk";
import { allFixtures, shortErr } from "../chain";
import { API_FOOTBALL_KEY, API_FOOTBALL_URL, connection, log, RESOLVER_ID } from "../config";
import { fixtureDetails } from "../football";
import { faucet, marketName, ourMarkets, pmClient, pmKey, PMAMM_USDC } from "../pmamm";

const LEAGUES = new Set((process.env.PMAMM_LEAGUES ?? "2,39").split(",").map(Number));
const SEED = Number(process.env.PMAMM_SEED_USDC ?? 150);
const DAYS = Number(process.env.PMAMM_DAYS ?? 6);
/** Trading runs to about full time; the pm-AMM's liquidity runs down to zero by then. */
const FULL_TIME_S = 115 * 60;

/** Bookmakers' home-win chance (median odds, overround removed), or null. */
async function homeChance(fixtureId: number): Promise<number | null> {
  if (!API_FOOTBALL_KEY) return null;
  try {
    const res = await fetch(`${API_FOOTBALL_URL}/odds?fixture=${fixtureId}`, { headers: { "x-apisports-key": API_FOOTBALL_KEY } });
    type Row = { bookmakers: { bets: { id: number; values: { value: string; odd: string }[] }[] }[] };
    const row = ((await res.json()) as { response?: Row[] }).response?.[0];
    const median = (v: string) => {
      const xs = (row?.bookmakers ?? []).flatMap((b) => b.bets.filter((x) => x.id === 1).flatMap((x) => x.values.filter((y) => y.value === v).map((y) => Number(y.odd)))).sort((a, b) => a - b);
      return xs.length ? xs[Math.floor(xs.length / 2)] : null;
    };
    const [h, d, a] = [median("Home"), median("Draw"), median("Away")];
    if (!h || !d || !a) return null;
    return 1 / h / (1 / h + 1 / d + 1 / a);
  } catch {
    return null;
  }
}

async function usdcBalance(owner: PublicKey): Promise<number> {
  const r = await connection.getParsedTokenAccountsByOwner(owner, { mint: PMAMM_USDC });
  return r.value.reduce((s, a) => s + Number(a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
}

export async function pmammOpenJob(): Promise<string> {
  const key = pmKey();
  const client = pmClient(key);
  const now = Math.floor(Date.now() / 1000);
  const have = new Set((await ourMarkets(client, key.publicKey)).map((m) => m.fixtureId));
  const due = (await allFixtures())
    .map((f) => f.account)
    .filter((f) => LEAGUES.has(f.league) && Number(f.kickoff) > now + 600 && Number(f.kickoff) < now + DAYS * 86_400 && !have.has(Number(f.fixtureId)))
    .sort((a, b) => Number(a.kickoff) - Number(b.kickoff));
  if (!due.length) return `${have.size} market(s) open, none due`;

  let usdc = await usdcBalance(key.publicKey);
  if (usdc < SEED && (await faucet(key.publicKey).catch(() => false))) usdc += 1000;
  const details = await fixtureDetails(due.map((f) => Number(f.fixtureId)));
  let opened = 0;
  for (const f of due) {
    if (usdc < SEED) {
      log("pmamm", `out of test USDC (${usdc.toFixed(0)}); ${due.length - opened} market(s) wait for the faucet`);
      break;
    }
    const id = Number(f.fixtureId);
    const d = details.get(id);
    const home = d?.teams.home.name ?? `Team ${f.home}`;
    const away = d?.teams.away.name ?? `Team ${f.away}`;
    const chance = await homeChance(id);
    const initialPriceBps = Math.min(9500, Math.max(500, Math.round((chance ?? 0.45) * 10_000)));
    try {
      const r = await client.send.createMarket({ name: marketName(id, home, away), durationSecs: Number(f.kickoff) + FULL_TIME_S - now, initialPriceBps, depositUsdc: SEED });
      usdc -= SEED;
      opened++;
      log("pmamm", `match ${id}: opened ${r.marketPda} "${home} win?" at ${(initialPriceBps / 100).toFixed(0)}%, $${SEED} liquidity`);
    } catch (e) {
      log("pmamm", `match ${id}: open failed: ${shortErr(e)}`);
    }
  }
  return `opened ${opened} pm-AMM market(s)`;
}

export async function pmammResolveJob(): Promise<string> {
  const key = pmKey();
  const client = pmClient(key);
  const now = Math.floor(Date.now() / 1000);
  const waiting = (await ourMarkets(client, key.publicKey)).filter((m) => !m.account.resolved && m.account.endTs.toNumber() <= now);
  let resolved = 0;
  for (const m of waiting) {
    const r = await fetchFixtureResult(connection, m.fixtureId, RESOLVER_ID);
    if (!r.final) continue;
    if (r.void || !r.score) {
      log("pmamm", `match ${m.fixtureId}: void on the resolver; pm-AMM market left open for complete-set redeem`);
      continue;
    }
    const side = r.score.home > r.score.away ? "yes" : "no";
    try {
      await client.send.resolveMarket(m.address, side);
      resolved++;
      log("pmamm", `match ${m.fixtureId}: resolved ${side.toUpperCase()} (${r.score.home}-${r.score.away}) from the Terrace Resolver`);
    } catch (e) {
      log("pmamm", `match ${m.fixtureId}: resolve failed: ${shortErr(e)}`);
    }
  }
  return waiting.length ? `resolved ${resolved} of ${waiting.length} finished market(s)` : "nothing to resolve";
}
