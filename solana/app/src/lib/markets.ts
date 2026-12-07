"use client";
import type { Send } from "./account";
import { query } from "./indexer";
import { bet, toUnits } from "./play";
import { openStandard } from "./social";
import * as ix from "./solana/ix";
import { chainSide, unvid } from "./solana/vid";
import { FanError } from "./errors";

/** A pool on one of a match's standard questions (result, goals, both teams to score). */
export type StdMarket = { id: string; yesPool: string; noPool: string; feeBps: number; question: { id: string; kind: number; line: number; answer: number } };

/** The open pools for these matches' standard questions, keyed `${fixtureId}-${kind}`. */
export async function standardMarkets(fixtureIds: number[]): Promise<Map<string, StdMarket>> {
  if (!fixtureIds.length) return new Map();
  const d = await query<{ Market: (StdMarket & { question: StdMarket["question"] & { fixture: { id: string } | null } })[] }>(
    `query S($ids: [String!]) {
      Market(where: { question: { fixture_id: { _in: $ids }, kind: { _gt: 0 } }, isSealed: { _eq: false }, isFlash: { _eq: false } }, order_by: { createdAt: asc }) {
        id yesPool noPool feeBps question { id kind line answer fixture { id } }
      }
    }`,
    { ids: fixtureIds.map(String) },
  );
  const out = new Map<string, StdMarket>();
  for (const m of d.Market) {
    const key = `${m.question.fixture?.id}-${m.question.kind}`;
    if (!out.has(key)) out.set(key, m); // the first pool on a question is the main one
  }
  return out;
}

/** Back a side of a standard question: opens its market the first time anyone bets on it (one transaction). */
export async function backStandard(send: Send, owner: string | null, fixtureId: number, kind: number, side: 1 | 2, dollars: number, existing?: StdMarket) {
  if (existing) return bet(send, owner, existing.id, null, side, dollars);
  const stake = toUnits(dollars);
  return send({
    label: "bet",
    dollars,
    ixs: async (me) => {
      const o = await openStandard(me, fixtureId, kind);
      const { marketId, sub } = unvid(o.v);
      const s = chainSide(sub, side);
      if (s === null) throw new FanError("Pick a team or the draw: a three-way market has no 'not' side.");
      return [...o.ixs, ...(await ix.ensureAta(me, me)), await ix.bet(me, marketId, s, stake)];
    },
  });
}
