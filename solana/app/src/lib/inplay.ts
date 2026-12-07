"use client";
import type { Send } from "./account";
import { toUnits } from "./play";
import * as ix from "./solana/ix";
import { binaryQuestionId, M_KIND, Q_KIND } from "./solana/pda";
import { shortTeam } from "./labels";
import type { MatchLite } from "./useMatches";


/*
 * In-play calls for a match you're on: a goal (or a card) in the next stretch of the game. Betting
 * closes in five minutes and the window starts after that, so nobody backs a goal they've just seen.
 * The rule is plain match data, so the resolver settles it like any take; flash markets lock at the whistle.
 */
export type InPlayCall = { key: string; text: string; spec: string; closeTime: number };

const BETTING = 5 * 60;

export function inPlayCalls(m: MatchLite, now = Math.floor(Date.now() / 1000)): InPlayCall[] {
  const minute = m.status === "HT" ? 45 : m.elapsed ?? 0;
  if (!["1H", "2H", "HT"].includes(m.status) || minute >= 80) return [];
  const from = minute + 6; // after betting closes (five minutes from now)
  const to = Math.min(90, Math.ceil((from + 10) / 5) * 5);
  const game = `${shortTeam(m.home.name)} v ${shortTeam(m.away.name)}`;
  const close = now + BETTING;
  return [
    { key: `goal-${m.id}-${from}`, text: `A goal between ${from}' and ${to}' in ${game}`, spec: JSON.stringify({ v: 1, left: { events: { type: "Goal", minute: [from, to] } }, op: ">=", value: 1 }), closeTime: close },
    { key: `card-${m.id}-${from}`, text: `A card between ${from}' and ${to}' in ${game}`, spec: JSON.stringify({ v: 1, left: { events: { type: "Card", minute: [from, to] } }, op: ">=", value: 1 }), closeTime: close },
  ];
}

/** Open the call as an in-play market and back it in one go (the creator's first bet opens the pool). */
export async function backInPlay(send: Send, _owner: string | null, m: MatchLite, call: InPlayCall, side: 1 | 2, dollars: number) {
  const stake = toUnits(dollars);
  return send({
    label: "inPlay",
    dollars,
    ixs: async (me) => {
      const id = binaryQuestionId(me, BigInt(Date.now()), call.spec);
      const q = await ix.createQuestion(me, id, Q_KIND.BINARY, m.id, call.closeTime, call.spec);
      const marketId = (await ix.game(true)).marketCount;
      return [
        q.ix,
        await ix.createMarket(me, { id: marketId, kind: M_KIND.TAKE, fixtureId: m.id, closesAt: call.closeTime, sealed: false, room: 0, text: call.text, question: q.question }),
        ...(await ix.ensureAta(me, me)),
        await ix.bet(me, marketId, side === 1 ? 0 : 1, stake),
      ];
    },
  });
}
