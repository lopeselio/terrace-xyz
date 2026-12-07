"use client";
import { postNote, backNote } from "./signedNotes";
import { PublicKey } from "@solana/web3.js";
import { parseUnits } from "viem";
import type { Send } from "./account";
import { FanError } from "./errors";
import * as ix from "./solana/ix";
import { binaryQuestionId, M_KIND, marketPda, Q_KIND } from "./solana/pda";
import { chainSide, unvid } from "./solana/vid";

/** One currency on Solana devnet: test dollars (tUSD). "usdc" is kept as a type for old call sites. */
export type Money = "usd" | "usdc";
export const tokenOf = (_m?: Money): string => ix.usdMint().toBase58();
export const toUnits = (dollars: number) => parseUnits(dollars.toString(), 6);

/** Who is posting: chat is off chain, signed with the fan's key (silent). */
export type Poster = { address: string | null; sign: (message: string) => Promise<string> };

/** Posts to a room ("match-<fixture>" or "league-<id>") and returns the new message id. */
export async function postMessage(p: Poster, roomKind: 0 | 1, roomId: bigint | number, text: string, replyTo: bigint | number | string = 0): Promise<bigint> {
  if (!p.address) throw new FanError("Sign in to post.");
  const room = `${roomKind === 0 ? "match" : "league"}-${roomId}`;
  const at = Math.floor(Date.now() / 1000);
  const reply = String(replyTo || "");
  const signature = await p.sign(postNote(p.address, room, text, reply, at));
  const res = await fetch("/api/chat", { method: "POST", body: JSON.stringify({ address: p.address, room, text, replyTo: reply, at, signature }) });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !body.id) throw new FanError(body.error ?? "Your take didn't post. Try again.");
  return BigInt(body.id);
}

export async function backTake(p: Poster, messageId: bigint | string) {
  if (!p.address) throw new FanError("Sign in to back this.");
  const at = Math.floor(Date.now() / 1000);
  const signature = await p.sign(backNote(p.address, String(messageId), at));
  const res = await fetch("/api/chat/back", { method: "POST", body: JSON.stringify({ address: p.address, message: String(messageId), at, signature }) });
  if (!res.ok) throw new FanError(((await res.json().catch(() => ({}))) as { error?: string }).error ?? "That didn't go through.");
}

/**
 * Make a take a market: a resolver question (the rule), a TAKE market that remembers the message it
 * came from, and the author's own stake on YES, all in one transaction.
 */
export async function listTake(
  send: Send,
  _owner: string,
  t: { messageId: bigint | number; fixtureId: bigint | number; closeTime: number; text: string; spec: string; money?: Money; dollars: number; sealed?: boolean; feeBps?: number },
) {
  const stake = toUnits(t.dollars);
  return send({
    label: "listTake",
    dollars: t.dollars,
    ixs: async (me) => {
      const g = await ix.game(true);
      const rule = (t.spec || t.text).slice(0, 600);
      const id = binaryQuestionId(me, BigInt(Date.now()), rule);
      const q = await ix.createQuestion(me, id, Q_KIND.BINARY, Number(t.fixtureId), t.closeTime, rule);
      const marketId = g.marketCount;
      const out = [
        q.ix,
        await ix.createMarket(me, { id: marketId, kind: M_KIND.TAKE, fixtureId: Number(t.fixtureId), closesAt: t.closeTime, sealed: !!t.sealed, room: Number(t.messageId), text: t.text.slice(0, 200), question: q.question }),
      ];
      if (stake > 0n) out.push(...(await ix.ensureAta(me, me)), await ix.bet(me, marketId, 0, stake));
      return out;
    },
  });
}

/** Back a side of a market. `marketId` is the app's id (see lib/solana/vid.ts); side 1 yes, 2 no. */
export async function bet(send: Send, _owner: string | null, marketId: bigint | number | string, _token: string | null, side: 1 | 2, dollars: number) {
  const { marketId: id, sub } = unvid(marketId);
  const s = chainSide(sub, side);
  if (s === null) throw new FanError("Pick a team or the draw: a three-way market has no 'not' side.");
  const stake = toUnits(dollars);
  return send({ label: "bet", dollars, ixs: async (me) => [...(await ix.ensureAta(me, me)), await ix.bet(me, id, s, stake)] });
}

/** Collect a settled bet (anyone can; it always pays the bettor). */
export async function collect(send: Send, marketId: bigint | number | string, bettor: string) {
  const { marketId: id } = unvid(marketId);
  const m = await ix.market(id);
  if (!m) throw new FanError("That market has gone. Refresh and try again.");
  return send({ label: "claim", ixs: async (me) => [...(await ix.ensureAta(me, new PublicKey(bettor))), await ix.claim(new PublicKey(bettor), id, new PublicKey(m.question))] });
}

export const marketAddress = (marketId: bigint | number | string) => marketPda(unvid(marketId).marketId);
