"use client";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import type { Send } from "./account";
import { FanError } from "./errors";
import { query } from "./indexer";
import { toUnits } from "./play";
import * as ix from "./solana/ix";
import { readOne, type FixtureAcc, type MarketAcc } from "./solana/accounts";
import { fixturePda, fixtureQuestionId, fixtureQuestionPda, marketPda, Q_KIND, shieldPassPda, weekOf } from "./solana/pda";
import { chainKind, chainSide, STD, unvid, vid } from "./solana/vid";

/** Standard question kinds (as the UI knows them). */
export const KIND = STD;

/** How long after kickoff reporters may vote on a fixture result. */
const RESULT_AFTER = 105 * 60;

/** The app's id for a match's open standard market of this kind, if there is one. */
async function findStandard(fixtureId: number, kind: number): Promise<number | null> {
  const d = await query<{ Market: { id: string }[] }>(
    `query S($f: String!, $k: Int!) { Market(where: { question: { fixture_id: { _eq: $f }, kind: { _eq: $k } }, isSealed: { _eq: false } }, order_by: { createdAt: asc }, limit: 1) { id } }`,
    { f: String(fixtureId), k: kind },
  ).catch(() => ({ Market: [] }));
  return d.Market[0] ? Number(d.Market[0].id) : null;
}

/**
 * Instructions that open a match's standard market of this kind (and its fixture question if no one
 * has made it yet), plus the app id it will have. Empty list if it already exists.
 */
export async function openStandard(me: PublicKey, fixtureId: number, kind: number): Promise<{ ixs: TransactionInstruction[]; v: number }> {
  const existing = await findStandard(fixtureId, kind);
  if (existing !== null) return { ixs: [], v: existing };
  const fx = await readOne<FixtureAcc>(fixturePda(fixtureId), "resolver");
  if (!fx) throw new FanError("This match isn't open for picks yet.");
  if (fx.value.kickoff <= Date.now() / 1000) throw new FanError("Too late: this one has kicked off.");
  const { kind: mk, sub } = chainKind(kind);
  // A RESULT market serves home, draw and away: check the other two before making a new one.
  if (mk === 1) {
    for (const k of [STD.HOME, STD.DRAW, STD.AWAY]) {
      const other = k === kind ? null : await findStandard(fixtureId, k);
      if (other !== null) return { ixs: [], v: vid(unvid(other).marketId, sub) };
    }
  }
  const out: TransactionInstruction[] = [];
  const qKey = fixtureQuestionPda(fixtureId);
  if (!(await readOne(qKey, "resolver"))) out.push((await ix.createQuestion(me, fixtureQuestionId(fixtureId), Q_KIND.FIXTURE, fixtureId, fx.value.kickoff + RESULT_AFTER, "")).ix);
  const id = (await ix.game(true)).marketCount;
  out.push(await ix.createMarket(me, { id, kind: mk, fixtureId, closesAt: fx.value.kickoff, sealed: false, room: 0, text: "", question: qKey }));
  return { ixs: out, v: vid(id, sub) };
}

/** Find (or create, once) the market for a match's standard question. Returns its app id. */
export async function standardQuestion(send: Send, fixtureId: number, kind: number, _line = 0): Promise<bigint> {
  const existing = await findStandard(fixtureId, kind);
  if (existing !== null) return BigInt(existing);
  let v = 0;
  await send({
    label: "openMarket",
    ixs: async (me) => {
      const o = await openStandard(me, fixtureId, kind);
      v = o.v;
      return o.ixs;
    },
  });
  return BigInt(v);
}

// ---- 1v1 challenges ----------------------------------------------------------

/** A challenge on a market (app id): open to anyone with the link, or one named fan. Returns its id. */
export async function challenge(send: Send, _owner: string | null, questionId: bigint | number, side: 1 | 2, _token: string | null, dollars: number, opponent: string = ix.NO_OPPONENT.toBase58(), message = ""): Promise<bigint> {
  const { marketId, sub } = unvid(questionId);
  const s = chainSide(sub, side);
  if (s === null) throw new FanError("Pick a team or the draw for a 1v1.");
  const stake = toUnits(dollars);
  let id = 0;
  await send({
    label: "createDuel",
    dollars,
    ixs: async (me) => {
      id = (await ix.game(true)).duelCount;
      return [...(await ix.ensureAta(me, me)), await ix.createDuel(me, { id, marketId, side: s, stake, opponent: new PublicKey(opponent || ix.NO_OPPONENT), message })];
    },
  });
  return BigInt(id);
}

async function duelOrThrow(id: bigint | number) {
  const d = await ix.duel(Number(id));
  if (!d) throw new FanError("That challenge has gone.");
  return d;
}

export async function acceptChallenge(send: Send, _owner: string | null, matchupId: bigint | number) {
  const d = await duelOrThrow(matchupId);
  return send({ label: "acceptDuel", dollars: Number(d.stake) / 1e6, ixs: async (me) => [...(await ix.ensureAta(me, me)), await ix.acceptDuel(me, d)] });
}
/** Settle a taken 1v1 once the result is final: pays the winner (anyone can do it). */
export const settleChallenge = async (send: Send, id: bigint | number) => {
  const d = await duelOrThrow(id);
  return send({
    label: "claimDuel",
    ixs: async (me) => [...(await ix.ensureAta(me, new PublicKey(d.challenger))), ...(d.opponent ? await ix.ensureAta(me, new PublicKey(d.opponent)) : []), await ix.claimDuel(d)],
  });
};
/** The challenger calls it off before anyone takes it (stake back). */
export const callOffChallenge = async (send: Send, id: bigint | number) => {
  const d = await duelOrThrow(id);
  return send({ label: "cancelDuel", ixs: async (me) => [await ix.cancelDuel(me, d)] });
};
/** Nobody took it before kickoff: the challenger takes the stake back. */
export const expireChallenge = callOffChallenge;

// ---- Parlays (weekly pot) --------------------------------------------------------

export type Leg = { questionId: bigint; side: 1 | 2 };

/** One Shield every 4 weeks: whether this fan has one now, else the week it comes back. */
export const SHIELD_EVERY = 4;
export async function shieldStatus(owner: string): Promise<{ ready: boolean; backOn: number | null }> {
  const pass = await readOne<{ used: boolean; lastWeek: number }>(shieldPassPda(new PublicKey(owner)));
  const week = weekOf(Math.floor(Date.now() / 1000));
  if (!pass?.value.used || week >= pass.value.lastWeek + SHIELD_EVERY) return { ready: true, backOn: null };
  return { ready: false, backOn: (pass.value.lastWeek + SHIELD_EVERY) * 7 * 86_400 };
}

/** Place a parlay; with `shield`, it survives one wrong leg (one Shield every 4 weeks). */
export async function placeAcca(send: Send, _owner: string | null, legs: Leg[], _token: string | null, dollars: number, shield = false) {
  const stake = toUnits(dollars);
  const chainLegs = legs.map((l) => {
    const { marketId, sub } = unvid(l.questionId);
    const s = chainSide(sub, l.side);
    if (s === null) throw new FanError("Each leg needs a team, the draw or a yes/no pick.");
    return { market: marketPda(marketId), side: s };
  });
  return send({
    label: "placeParlay",
    dollars,
    ixs: async (me) => {
      const id = (await ix.game(true)).parlayCount;
      return [
        ...(await ix.ensureAta(me, me)),
        await ix.placeParlay(me, { week: weekOf(Math.floor(Date.now() / 1000)), legs: chainLegs, stake }),
        ...(shield ? [await ix.shieldParlay(me, id, chainLegs.map((l) => l.market))] : []),
      ];
    },
  });
}

/** Grade a parlay once every leg's result is final (anyone can). */
export async function settleAcca(send: Send, id: bigint | number) {
  const p = await ix.parlay(Number(id));
  if (!p) throw new FanError("That parlay has gone.");
  const qs = await Promise.all(p.legs.map(async (l) => (await readOne<MarketAcc>(new PublicKey(l.market)))?.value.question));
  if (qs.some((q) => !q)) throw new FanError("One of the legs has gone. Try again later.");
  return send({ label: "gradeParlay", ixs: async () => [await ix.gradeParlay(p, qs.map((q) => new PublicKey(q!)))] });
}
export async function claimAcca(send: Send, id: bigint | number) {
  const p = await ix.parlay(Number(id));
  if (!p) throw new FanError("That parlay has gone.");
  return send({ label: "claimParlay", ixs: async (me) => [...(await ix.ensureAta(me, new PublicKey(p.owner))), await ix.claimParlay(p)] });
}
