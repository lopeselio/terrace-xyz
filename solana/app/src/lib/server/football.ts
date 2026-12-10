import "server-only";
import { unstable_cache } from "next/cache";

/*
 * API-Football, server side only (the key never reaches the browser). The daily quota is shared with
 * the Monad app, both resolver/CRE runners and the agents, so every call counts:
 *  - short TTLs (live data) use an in-memory cache per server instance;
 *  - TTLs of 10 minutes or more also go through Next's data cache, shared by every Vercel instance
 *    and region, so a cold instance doesn't repeat calls another one just made.
 */
const BASE = "https://v3.football.api-sports.io";
const SHARED_MIN_MS = 10 * 60_000;
const cache = new Map<string, { at: number; data: unknown }>();

async function call<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { headers: { "x-apisports-key": process.env.API_FOOTBALL_KEY ?? "" }, cache: "no-store" });
  if (!res.ok) throw new Error(`football API ${res.status}`);
  const body = (await res.json()) as { response: T; errors: unknown };
  // Rate limits and outages come back as 200 with `errors` set and an empty response: throw, so neither cache keeps them.
  const errors = body.errors && (Array.isArray(body.errors) ? body.errors.length : Object.keys(body.errors).length);
  if (errors) throw new Error(`football API: ${JSON.stringify(body.errors)}`);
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

function stale(e: { at: number; m: MatchInfo } | undefined, liveTtlMs: number, now: number) {
  if (!e) return true;
  const age = now - e.at;
  if (FINAL.has(e.m.status)) return false;
  if (e.m.status === "NS" || e.m.status === "TBD" || e.m.status === "PST") {
    // Upcoming: hourly while kick-off is over 6 hours away (only a postponement changes anything),
    // every 10 minutes on the day, and every live tick once kick-off is near or past.
    const until = e.m.kickoff * 1000 - now;
    return until < 5 * 60_000 ? age > liveTtlMs : age > (until > 6 * 3600_000 ? 60 : 10) * 60_000;
  }
  return age > liveTtlMs;
}

export async function matches(ids: readonly (number | bigint)[], ttlMs = 30_000): Promise<MatchInfo[]> {
  const now = Date.now();
  const want = ids.map(Number);
  const due = want.filter((id) => stale(byId.get(id), ttlMs, now));
  // Matches this instance knows are live or about to start are fetched fresh. The rest (upcoming, or
  // not seen yet on a cold instance) come from the shared cache: a cold instance then picks
  // up live ones on its next refresh, 30 seconds later. (Shared for 30 minutes.)
  const hot = (id: number) => {
    const m = byId.get(id)?.m;
    return !!m && !FINAL.has(m.status) && m.kickoff * 1000 - now < 5 * 60_000;
  };
  const batches = [due.filter(hot), due.filter((id) => !hot(id))].flatMap((ids, h) =>
    Array.from({ length: Math.ceil(ids.length / 20) }, (_, i) => ({ ids: ids.slice(i * 20, i * 20 + 20), ttl: h === 0 ? 0 : 3 * SHARED_MIN_MS })),
  );
  for (const { ids: chunk, ttl } of batches) {
    const batch = chunk.join("-");
    try {
      const rows = await football<ApiFixture[]>(`/fixtures?ids=${batch}`, ttl);
      for (const f of rows) {
        byId.set(f.fixture.id, {
          at: now,
          m: {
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
          },
        });
      }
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
