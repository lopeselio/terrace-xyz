import { NextResponse } from "next/server";
import { buildClaim, buildClosePosition, errorBody, isPubkey } from "@/lib/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["fra1"];

/**
 * Build the transaction that collects a winning position ($1 a contract, no fee), or with
 * action "sell" the one that cashes out a position before the match is settled.
 *   POST /api/jupiter/claim { positionPubkey, owner, action?: "claim" | "sell" }
 * → { transaction (base64, unsigned), txMeta, execution? }
 * Sign on solana:mainnet. Sells go through /api/jupiter/execute with `execution.context`;
 * claims can go through /api/jupiter/execute too (no context) or any mainnet RPC.
 * Unclaimed wins are claimed for the fan by Jupiter's keepers after 24 h anyway.
 */
export async function POST(req: Request) {
  let b: { positionPubkey?: string; owner?: string; action?: string };
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  if (!isPubkey(b.positionPubkey) || !isPubkey(b.owner)) return NextResponse.json({ error: "positionPubkey and owner are required" }, { status: 400 });
  try {
    if (b.action === "sell") {
      const r = await buildClosePosition(b.positionPubkey, b.owner);
      return NextResponse.json({ transaction: r.transaction, txMeta: r.txMeta, execution: r.execution ?? null });
    }
    const r = await buildClaim(b.positionPubkey, b.owner);
    return NextResponse.json({ transaction: r.transaction, txMeta: r.txMeta, execution: null });
  } catch (e) {
    const { status, body } = errorBody(e);
    return NextResponse.json(body, { status });
  }
}
