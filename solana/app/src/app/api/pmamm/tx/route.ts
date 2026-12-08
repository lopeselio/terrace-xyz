import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { ixJson, marketForFixture, tradeIxs, type TradeAction } from "@/lib/server/pmamm";

export const runtime = "nodejs";

/** POST { fixture, user, kind: "buy"|"sell"|"claim", side?, amount? } -> instructions for the fan to sign. */
export async function POST(req: Request) {
  try {
    const b = (await req.json()) as { fixture: number; user: string; kind: string; side?: string; amount?: number };
    const user = new PublicKey(b.user);
    const row = await marketForFixture(Number(b.fixture));
    if (!row) return NextResponse.json({ error: "No live price for this match." }, { status: 404 });
    let action: TradeAction;
    if (b.kind === "claim") action = { kind: "claim" };
    else if ((b.kind === "buy" || b.kind === "sell") && (b.side === "yes" || b.side === "no") && Number(b.amount) > 0 && Number(b.amount) <= 10_000)
      action = { kind: b.kind, side: b.side, amount: Number(b.amount) };
    else return NextResponse.json({ error: "bad trade" }, { status: 400 });
    const { ixs, quote } = await tradeIxs(row, user, action);
    return NextResponse.json({ ixs: ixs.map(ixJson), quote });
  } catch (e) {
    const msg = (e as Error).message;
    return NextResponse.json({ error: /resolved or expired/.test(msg) ? "Trading has closed on this match." : msg }, { status: 400 });
  }
}
