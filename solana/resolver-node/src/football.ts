/** API-Football v3 client: the match data every reporter reads independently. */
import { API_FOOTBALL_KEY, API_FOOTBALL_URL } from "./config";
import type { FixtureDetail } from "./rules";

export type ApiFixture = FixtureDetail & {
  fixture: { id: number; date: string; timestamp: number; status: { short: string; elapsed: number | null } };
  league: { id: number; season: number; name?: string };
  teams: { home: { id: number; name?: string }; away: { id: number; name?: string } };
};

let calls = 0;
export const apiCalls = () => calls;

async function get(path: string): Promise<ApiFixture[]> {
  if (!API_FOOTBALL_KEY) throw new Error("API_FOOTBALL_KEY is not set");
  calls++;
  const res = await fetch(`${API_FOOTBALL_URL}${path}`, { headers: { "x-apisports-key": API_FOOTBALL_KEY }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`football API returned ${res.status}`);
  const body = (await res.json()) as { errors?: unknown; response?: ApiFixture[] };
  const errors = body.errors && (Array.isArray(body.errors) ? body.errors.length : Object.keys(body.errors).length);
  if (errors) throw new Error(`football API error: ${JSON.stringify(body.errors)}`);
  return body.response ?? [];
}

const isoDate = (d: Date) => d.toISOString().slice(0, 10);

/** Every match on one UTC day (one request), for filtering to our leagues locally. */
export const dayFixtures = (day: Date) => get(`/fixtures?date=${isoDate(day)}`);

export const leagueFixtures = (league: number, season: number, from: Date, to: Date) =>
  get(`/fixtures?league=${league}&season=${season}&from=${isoDate(from)}&to=${isoDate(to)}`);

/**
 * Full detail (events, lineups, statistics, players) for up to 20 matches per request. Cached a little
 * under two minutes, so the results (every 2 min) and questions (every 1 min) jobs share one fetch
 * instead of each fetching every time: the quota is shared with the apps and the Monad runners.
 */
const cache = new Map<number, { at: number; f: ApiFixture | null }>();
const TTL = 110_000;

export async function fixtureDetails(ids: number[]): Promise<Map<number, ApiFixture | null>> {
  const out = new Map<number, ApiFixture | null>();
  const need = [...new Set(ids)].filter((id) => {
    const c = cache.get(id);
    if (c && Date.now() - c.at < TTL) return out.set(id, c.f), false;
    return true;
  });
  for (let i = 0; i < need.length; i += 20) {
    const chunk = need.slice(i, i + 20);
    const got = await get(`/fixtures?ids=${chunk.join("-")}`);
    for (const id of chunk) {
      const f = got.find((g) => g.fixture.id === id) ?? null;
      cache.set(id, { at: Date.now(), f });
      out.set(id, f);
    }
  }
  return out;
}

export const fixtureDetail = async (id: number) => (await fixtureDetails([id])).get(id) ?? null;

export const FINISHED = new Set(["FT", "AET", "PEN"]);
export const CALLED_OFF = new Set(["CANC", "AWD", "WO"]);
export const ON_HOLD = new Set(["PST", "ABD"]);

/**
 * The score a fixture question settles on: 90 minutes plus stoppage, so extra time and penalties are
 * excluded (AET/PEN use score.fulltime, which API-Football keeps as the 90-minute score).
 */
export function regulationScore(f: ApiFixture & { score: { fulltime?: { home: number | null; away: number | null } } }): { home: number; away: number } | null {
  const st = f.fixture.status.short;
  const src = st === "FT" ? f.goals : f.score.fulltime ?? f.goals;
  if (src.home === null || src.away === null) return null;
  return { home: src.home, away: src.away };
}
