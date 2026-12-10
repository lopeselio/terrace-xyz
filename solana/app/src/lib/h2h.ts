/*
 * Head-to-head inside a league, as in FPL's H2H leagues: every gameweek each member is paired with one
 * other, the higher gameweek score wins (3 points, draw 1 each), and a separate table keeps the record.
 * Nothing extra on chain: pairings follow a fixed round-robin over the members in join order, and the
 * scores are the gameweek points already there. With an odd number, one member sits out each week.
 */

export type Pairing = { home: string; away: string | null }; // away null: a week off
export type H2HRow = { member: string; played: number; won: number; drawn: number; lost: number; points: number; scored: number };

/** Round-robin (circle method): round r of members in join order. Repeats after n-1 rounds. */
export function pairings(members: readonly string[], round: number): Pairing[] {
  if (members.length < 2) return [];
  const list: (string | null)[] = [...members];
  if (list.length % 2) list.push(null);
  const n = list.length;
  const r = ((round % (n - 1)) + (n - 1)) % (n - 1);
  // Fix the first, rotate the rest r places.
  const rest = list.slice(1);
  const rot = [...rest.slice(rest.length - r), ...rest.slice(0, rest.length - r)];
  const ring = [list[0], ...rot];
  const out: Pairing[] = [];
  for (let i = 0; i < n / 2; i++) {
    const a = ring[i], b = ring[n - 1 - i];
    if (a === null) out.push({ home: b!, away: null });
    else if (b === null) out.push({ home: a, away: null });
    else out.push(r % 2 ? { home: b, away: a } : { home: a, away: b });
  }
  return out;
}

export const opponentOf = (members: readonly string[], round: number, me: string): string | null | undefined => {
  const p = pairings(members, round).find((x) => x.home === me || x.away === me);
  return p ? (p.home === me ? p.away : p.home) : undefined;
};

/**
 * The H2H table from finished gameweeks. Gameweek g (1-based) uses round g-1 over `membersAt(g)`:
 * the members who had joined before it locked, so a newcomer never rewrites past weeks.
 * `scores(g)` gives each member's points that gameweek.
 */
export function h2hTable(
  members: readonly string[],
  finishedGws: readonly number[],
  membersAt: (gw: number) => readonly string[],
  scores: (gw: number) => Map<string, number>,
): H2HRow[] {
  const rows = new Map(members.map((m) => [m, { member: m, played: 0, won: 0, drawn: 0, lost: 0, points: 0, scored: 0 }]));
  for (const gw of finishedGws) {
    const s = scores(gw);
    for (const { home, away } of pairings(membersAt(gw), gw - 1)) {
      if (!away) continue;
      const a = rows.get(home), b = rows.get(away);
      if (!a || !b) continue;
      const x = s.get(home) ?? 0, y = s.get(away) ?? 0;
      a.played++, b.played++, (a.scored += x), (b.scored += y);
      if (x > y) a.won++, b.lost++, (a.points += 3);
      else if (y > x) b.won++, a.lost++, (b.points += 3);
      else a.drawn++, b.drawn++, a.points++, b.points++;
    }
  }
  return [...rows.values()].sort((a, b) => b.points - a.points || b.scored - a.scored || b.won - a.won);
}
