import "server-only";
import { unstable_cache } from "next/cache";

/*
 * API-Football, server side only (the key never reaches the browser). The daily quota is shared with
 * the Monad app, both resolver/CRE runners and the agents, so every call counts:
 *  - every TTL of a minute or more also goes through Next's data cache, shared by every Vercel
 *    instance and region, so a cold instance doesn't repeat calls another one just made;
 *  - live scores come from one shared `live=all` call a minute, never per-instance per-match polling.
 */
const BASE = "https://v3.football.api-sports.io";
const SHARED_MIN_MS = 60_000;
const cache = new Map<string, { at: number; data: unknown }>();

/*
 * When the daily quota is spent, API-Football answers every call with a "request limit" error until
 * 00:00 UTC. Remember that so the routes can tell fans (see `scoresResting`), and only knock once
 * every 10 minutes meanwhile instead of on every request.
 */
let restingUntil = 0;
let nextKnock = 0;
const nextMidnightUtc = () => {
  const d = new Date();
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
};
/** True while API-Football's daily quota is spent: live scores and new matches wait for 00:00 UTC. */
export const scoresResting = () => Date.now() < restingUntil;
export const QUOTA_SPENT = "quota_spent";

async function call<T>(path: string): Promise<T> {
  if (scoresResting() && Date.now() < nextKnock) throw new Error(`football API: ${QUOTA_SPENT}`);
  const res = await fetch(`${BASE}${path}`, { headers: { "x-apisports-key": process.env.API_FOOTBALL_KEY ?? "" }, cache: "no-store" });
  if (!res.ok) throw new Error(`football API ${res.status}`);
  const body = (await res.json()) as { response: T; errors: unknown };
  // Rate limits and outages come back as 200 with `errors` set and an empty response: throw, so neither cache keeps them.
  const errors = body.errors && (Array.isArray(body.errors) ? body.errors.length : Object.keys(body.errors).length);
  if (errors) {
    const text = JSON.stringify(body.errors);
    if (/request limit/i.test(text)) {
      restingUntil = nextMidnightUtc();
      nextKnock = Date.now() + 10 * 60_000;
      throw new Error(`football API: ${QUOTA_SPENT}`);
    }
    throw new Error(`football API: ${text}`);
  }
  restingUntil = 0;
  return body.response;
}

const shared = <T>(path: string, ttlMs: number) =>
  unstable_cache(() => call<T>(path), ["football", path], { revalidate: Math.round(ttlMs / 1000), tags: ["football"] })();

export async function football<T>(path: string, ttlMs = 30_000): Promise<T> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < ttlMs) return hit.data as T;
  try {
    const data = ttlMs >= SHARED_MIN_MS ? await shared<T>(path, ttlMs) : await call<T>(path);
    cache.set(path, { at: Date.now(), data });
    return data;
  } catch (e) {
    if (hit) return hit.data as T; // serve the last good answer rather than an empty screen
    throw e;
  }
}

export type Team = { id: number; name: string; logo: string };
export type MatchInfo = {
  id: number;
  kickoff: number;
  status: string; // NS, 1H, HT, 2H, FT...
  elapsed: number | null;
  league: string;
  leagueId: number;
  leagueLogo: string;
  home: Team;
  away: Team;
  goals: { home: number | null; away: number | null };
};

type ApiFixture = {
  fixture: { id: number; date: string; status: { short: string; elapsed: number | null } };
  league: { id: number; name: string; logo: string };
  teams: { home: Team; away: Team };
  goals: { home: number | null; away: number | null };
};

/** Names fans know, where API-Football's are ambiguous (two "Serie A"s) or long. */
const LEAGUE_NAMES: Record<number, string> = {
  71: "Brasileirão", 128: "Liga Argentina", 262: "Liga MX", 253: "MLS", 307: "Saudi Pro League",
  179: "Scottish Premiership", 17: "AFC Champions League", 848: "Conference League", 2: "Champions League", 3: "Europa League",
};

/** Per-match cache: finished matches never change, upcoming ones rarely, only live ones need fresh data. */
const byId = new Map<number, { at: number; m: MatchInfo }>();
const FINAL = new Set(["FT", "AET", "PEN", "CANC", "ABD", "AWD", "WO"]);

const NOT_STARTED = new Set(["NS", "TBD", "PST"]);
/** Live, or kicking off within 5 minutes. Not a match stuck as "not started" hours after its kick-off (postponed, or the feed lags). */
const isHot = (m: MatchInfo, now: number) => {
  if (FINAL.has(m.status)) return false;
  const since = now - m.kickoff * 1000;
  return NOT_STARTED.has(m.status) ? since > -5 * 60_000 && since < 3 * 3600_000 : since < 6 * 3600_000;
};

function stale(e: { at: number; m: MatchInfo } | undefined, liveTtlMs: number, now: number) {
  if (!e) return true;
  const age = now - e.at;
  if (FINAL.has(e.m.status)) return false;
  if (!isHot(e.m, now)) {
    if (!NOT_STARTED.has(e.m.status)) return age > 10 * 60_000; // stuck in play for hours: check now and then
    // Upcoming: hourly while kick-off is over 6 hours away (only a postponement changes anything),
    // every 10 minutes on the day, and every 10 minutes when it's stuck hours past kick-off.
    const until = e.m.kickoff * 1000 - now;
    return age > (until > 6 * 3600_000 ? 60 : 10) * 60_000;
  }
  return age > liveTtlMs;
}

const info = (f: ApiFixture): MatchInfo => ({
  id: f.fixture.id,
  kickoff: Math.floor(Date.parse(f.fixture.date) / 1000),
  status: f.fixture.status.short,
  elapsed: f.fixture.status.elapsed,
  league: LEAGUE_NAMES[f.league.id] ?? f.league.name,
  leagueId: f.league.id,
  leagueLogo: f.league.logo,
  home: { id: f.teams.home.id, name: f.teams.home.name, logo: f.teams.home.logo },
  away: { id: f.teams.away.id, name: f.teams.away.name, logo: f.teams.away.logo },
  goals: f.goals,
});

export async function matches(ids: readonly (number | bigint)[], ttlMs = 60_000): Promise<MatchInfo[]> {
  const now = Date.now();
  const want = ids.map(Number);
  const due = want.filter((id) => stale(byId.get(id), ttlMs, now));
  // Live (or about to start) matches: one shared `live=all` call a minute covers every one of them,
  // however many instances and pages ask. Hot ones it doesn't list (just finished, or not started yet)
  // and everything else go in sorted id batches through the shared cache.
  const hot = due.filter((id) => { const m = byId.get(id)?.m; return !!m && isHot(m, now); });
  let rest = due.filter((id) => !hot.includes(id));
  if (hot.length) {
    try {
      const live = await football<ApiFixture[]>("/fixtures?live=all", ttlMs);
      const seen = new Set<number>();
      for (const f of live) if (byId.has(f.fixture.id) || want.includes(f.fixture.id)) byId.set(f.fixture.id, { at: now, m: info(f) }), seen.add(f.fixture.id);
      rest = [...rest, ...hot.filter((id) => !seen.has(id))];
    } catch {
      rest = [...rest, ...hot];
    }
  }
  const sorted = [...new Set(rest)].sort((a, b) => a - b);
  for (let i = 0; i < sorted.length; i += 20) {
    const chunk = sorted.slice(i, i + 20);
    // Hot leftovers settle fast (a final whistle); the rest are upcoming or unseen.
    const ttl = chunk.some((id) => hot.includes(id)) ? 2 * SHARED_MIN_MS : 30 * SHARED_MIN_MS;
    try {
      const rows = await football<ApiFixture[]>(`/fixtures?ids=${chunk.join("-")}`, ttl);
      for (const f of rows) byId.set(f.fixture.id, { at: now, m: info(f) });
    } catch {} // keep serving what we have
  }
  const out = want.map((id) => byId.get(id)?.m).filter((m): m is MatchInfo => !!m);
  return out.sort((a, b) => a.kickoff - b.kickoff);
}

/**
 * Today's API-Football usage for the ops page. /status doesn't count against the quota, though it
 * still answers with an error once the quota is spent: that comes back as `spent`.
 */
export async function footballQuota(): Promise<{ used: number; limit: number; plan: string } | { spent: true } | null> {
  try {
    const res = await fetch(`${BASE}/status`, { headers: { "x-apisports-key": process.env.API_FOOTBALL_KEY ?? "" }, cache: "no-store", signal: AbortSignal.timeout(5000) });
    const body = (await res.json()) as { errors?: Record<string, string> | unknown[]; response?: { subscription?: { plan?: string }; requests?: { current?: number; limit_day?: number } } | unknown[] };
    if (body.errors && !Array.isArray(body.errors) && body.errors.requests) return { spent: true };
    const r = Array.isArray(body.response) ? undefined : body.response;
    if (!r?.requests) return null;
    return { used: r.requests.current ?? 0, limit: r.requests.limit_day ?? 0, plan: r.subscription?.plan ?? "" };
  } catch {
    return null;
  }
}
