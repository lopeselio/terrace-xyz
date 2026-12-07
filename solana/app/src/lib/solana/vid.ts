/*
 * The UI was built on yes/no questions (Monad): one market per question, side 1 = yes, 2 = no, and
 * standard questions per match: 1 home win, 2 draw, 3 away win, 4 over goals, 5 both teams score.
 * On Solana a RESULT market is one three-way pool [home, draw, away]. We show it as three yes/no
 * "virtual" markets that share the pool, which is exactly how a pari-mutuel 1X2 pays out:
 * backing "home" pays stake × (all pools) / home pool.
 *
 *   virtual id = marketId × 4 + sub     sub 0: the whole market (TAKE, OVER25, BTTS)
 *                                       sub 1/2/3: home / draw / away of a RESULT market
 * Virtual ids are used for both the Market and its Question, so either id leads back here.
 */
import { M_KIND } from "./pda";

export const STD = { HOME: 1, DRAW: 2, AWAY: 3, OVER: 4, BTTS: 5 } as const;

export const vid = (marketId: number, sub = 0) => marketId * 4 + sub;
export const unvid = (v: number | bigint | string) => {
  const n = Number(v);
  return { marketId: Math.floor(n / 4), sub: n % 4 };
};

/** Monad-style question kind for a market kind (+ result sub). */
export function stdKind(kind: number, sub: number) {
  if (kind === M_KIND.RESULT) return sub; // 1 home, 2 draw, 3 away
  if (kind === M_KIND.OVER25) return STD.OVER;
  if (kind === M_KIND.BTTS) return STD.BTTS;
  return 0;
}
/** The on-chain market kind (and result sub) behind a standard question kind. */
export function chainKind(std: number): { kind: number; sub: number } {
  if (std === STD.HOME || std === STD.DRAW || std === STD.AWAY) return { kind: M_KIND.RESULT, sub: std };
  if (std === STD.OVER) return { kind: M_KIND.OVER25, sub: 0 };
  if (std === STD.BTTS) return { kind: M_KIND.BTTS, sub: 0 };
  return { kind: M_KIND.TAKE, sub: 0 };
}

/**
 * The on-chain side for a UI side (1 yes / 2 no) on a virtual market. "Not home" has no pool of its
 * own in a three-way market, so it returns null and the caller asks for a team or the draw instead.
 */
export function chainSide(sub: number, uiSide: number): number | null {
  if (sub === 0) return uiSide === 1 ? 0 : 1;
  return uiSide === 1 ? sub - 1 : null;
}
/** UI view of an on-chain side: which virtual market and which yes/no side. */
export function uiOf(marketId: number, kind: number, chainSide: number): { v: number; side: 1 | 2 } {
  if (kind === M_KIND.RESULT) return { v: vid(marketId, chainSide + 1), side: 1 };
  return { v: vid(marketId, 0), side: chainSide === 0 ? 1 : 2 };
}

/** League gameweeks (Monad "contests") and proposals get numeric ids too. */
export const contestId = (leagueId: number, gw: number) => leagueId * 1000 + gw;
export const uncontest = (id: number | bigint | string) => ({ leagueId: Math.floor(Number(id) / 1000), gw: Number(id) % 1000 });
export const proposalId = (leagueId: number, n: number) => leagueId * 100_000 + n;
export const unproposal = (id: number | bigint | string) => ({ leagueId: Math.floor(Number(id) / 100_000), n: Number(id) % 100_000 });
