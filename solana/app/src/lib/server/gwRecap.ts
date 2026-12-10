import "server-only";
import { opponentOf } from "@/lib/h2h";
import { EXACT_PTS, pickPoints } from "@/lib/liveTable";
import { fanName } from "@/lib/names";
import { getChain } from "./chainIndex";
import { matches } from "./football";

/** One fan's gameweek in a league, for the share card: points, finish, table move, head-to-head, best calls. */
export type GwRecap = {
  fan: string;
  league: string;
  gw: number;
  final: boolean;
  points: number;
  exact: number;
  results: number;
  gwRank: number;
  of: number;
  seasonRank: number;
  seasonMove: number; // places gained in the season table this gameweek (negative = dropped)
  h2h: { opponent: string; me: number; them: number } | null;
  calls: { home: string; away: string; pick: string; score: string; pts: number }[];
};

export async function gwRecap(leagueId: number, gw: number, fan: string): Promise<GwRecap | null> {
  const chain = await getChain();
  const league = chain.leagues.find((l) => l.id === leagueId);
  const week = league && chain.gameweeks.find((g) => g.league === league.address && g.gw === gw);
  if (!league || !week) return null;
  const members = chain.members.filter((m) => m.league === league.address).sort((a, b) => a.joinedAt - b.joinedAt);
  if (!members.some((m) => m.user === fan)) return null;
  const picks = chain.picks.filter((p) => p.league === league.address && p.gw === gw && !p.sealed);
  const list = await matches(week.fixtures).catch(() => []);
  const byId = new Map(list.map((m) => [m.id, m]));

  // Gameweek points: final once scored on chain, otherwise as they stand.
  const live = (user: string) => {
    const p = picks.find((x) => x.user === user);
    if (!p) return { points: 0, scored: false };
    if (p.scored) return { points: p.points, scored: true };
    return { points: p.preds.reduce((s, x) => s + (pickPoints(x, byId.get(x.fixture)) ?? 0), 0), scored: false };
  };
  const pts = new Map(members.map((m) => [m.user, live(m.user)]));
  const gwOrder = [...members].sort((a, b) => pts.get(b.user)!.points - pts.get(a.user)!.points);

  // Season table now (on-chain points, plus live points not yet added) against before this gameweek.
  const now = (u: string, base: number) => base + (pts.get(u)!.scored ? 0 : pts.get(u)!.points);
  const before = (u: string, base: number) => base - (pts.get(u)!.scored ? pts.get(u)!.points : 0);
  const rank = (score: (u: string, base: number) => number) =>
    [...members].sort((a, b) => score(b.user, b.points) - score(a.user, a.points) || a.joinedAt - b.joinedAt).findIndex((m) => m.user === fan) + 1;
  const seasonRank = rank(now);

  const present = members.filter((m) => m.joinedAt <= week.locksAt).map((m) => m.user);
  const opp = opponentOf(present, gw - 1, fan);

  const mine = picks.find((p) => p.user === fan);
  const calls = (mine?.preds ?? [])
    .map((x) => {
      const m = byId.get(x.fixture);
      const p = pickPoints(x, m);
      return m && p !== null ? { home: m.home.name, away: m.away.name, pick: `${x.home}–${x.away}`, score: `${m.goals.home}–${m.goals.away}`, pts: p } : null;
    })
    .filter((c): c is NonNullable<typeof c> => !!c)
    .sort((a, b) => b.pts - a.pts);

  return {
    fan: fanName(fan),
    league: league.name,
    gw,
    final: !!mine?.scored,
    points: pts.get(fan)!.points,
    exact: calls.filter((c) => c.pts === EXACT_PTS).length,
    results: calls.filter((c) => c.pts > 0 && c.pts < EXACT_PTS).length,
    gwRank: gwOrder.findIndex((m) => m.user === fan) + 1,
    of: members.length,
    seasonRank,
    seasonMove: rank(before) - seasonRank,
    h2h: opp ? { opponent: fanName(opp), me: pts.get(fan)!.points, them: pts.get(opp)?.points ?? 0 } : null,
    calls,
  };
}
