/*
 * The league table as it stands while the gameweek is being played: every member's picks scored
 * against the live scores, the same way the program scores them at full time (exact score 3,
 * right result 1), plus where that would move them in the season table.
 */
import type { PicksAcc } from "@/lib/solana/accounts";

export const EXACT_PTS = 3;
export const RESULT_PTS = 1;

type Score = { home: number | null; away: number | null };
export type LiveMatchLite = { id: number; status: string; goals: Score };

const NOT_STARTED = new Set(["NS", "TBD", "PST", "CANC", "ABD", "AWD", "WO"]);
const sign = (n: number) => Math.sign(n);

export const started = (m: LiveMatchLite | undefined) => !!m && !NOT_STARTED.has(m.status) && m.goals.home !== null && m.goals.away !== null;

/** Points a pick would score if the match ended now, or null before kick-off. */
export function pickPoints(pred: { home: number; away: number }, m: LiveMatchLite | undefined): number | null {
  if (!started(m)) return null;
  const h = m!.goals.home!, a = m!.goals.away!;
  if (pred.home === h && pred.away === a) return EXACT_PTS;
  return sign(pred.home - pred.away) === sign(h - a) ? RESULT_PTS : 0;
}

export type LiveRow = { member: string; points: number; exactNow: number; inPlay: boolean };

/** Gameweek points as they stand. Picks already scored on chain keep their final points. */
export function liveGameweek(members: readonly string[], picks: readonly PicksAcc[], byId: Map<number, LiveMatchLite>): LiveRow[] {
  return members
    .map((member) => {
      const p = picks.find((x) => x.user === member);
      if (!p) return { member, points: 0, exactNow: 0, inPlay: false };
      if (p.scored) return { member, points: p.points, exactNow: 0, inPlay: false };
      let points = 0, exactNow = 0;
      for (const pred of p.preds) {
        const pts = pickPoints(pred, byId.get(pred.fixture));
        if (pts === null) continue;
        points += pts;
        if (pts === EXACT_PTS) exactNow++;
      }
      return { member, points, exactNow, inPlay: true };
    })
    .sort((a, b) => b.points - a.points || b.exactNow - a.exactNow);
}

/**
 * Season totals with this gameweek's live points added for anyone not yet scored on chain, and each
 * member's move against the table as it stood before the gameweek (positive = up).
 */
export function liveSeason(season: readonly { member: string; points: number }[], gw: readonly LiveRow[]) {
  const before = new Map(season.map((r, i) => [r.member, i]));
  const rows = season
    .map((r) => {
      const g = gw.find((x) => x.member === r.member);
      return { member: r.member, points: r.points + (g?.inPlay ? g.points : 0) };
    })
    .sort((a, b) => b.points - a.points || (before.get(a.member) ?? 0) - (before.get(b.member) ?? 0));
  const move = new Map(rows.map((r, i) => [r.member, (before.get(r.member) ?? i) - i]));
  return { rows, move };
}

/** Is any of this gameweek's matches under way or done, with points not yet added up? */
export const gameweekLive = (fixtures: readonly (bigint | number)[], picks: readonly PicksAcc[], byId: Map<number, LiveMatchLite>) =>
  fixtures.some((f) => started(byId.get(Number(f)))) && picks.some((p) => !p.scored);
