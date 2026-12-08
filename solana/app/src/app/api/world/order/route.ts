import { NextResponse } from "next/server";
import { blockedRegion } from "@/lib/jupiter";
import { buildWorldOrder, WorldError } from "@/lib/server/worldTrade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const preferredRegion = ["fra1"];

/**
 * Build a real-money World trade. Nothing moves until the fan signs.
 *   POST /api/world/order { mint, side: "buy"|"sell", amount (USDC to spend, or shares to sell), owner }
 * → { transaction (base64, for the Privy wallet on mainnet), lastValidBlockHeight, pay, get, minGet, priceImpactPct }
 */
export async function POST(req: Request) {
  const country = blockedRegion(req.headers);
  if (country) return NextResponse.json({ error: "Real-money markets aren't available in your country.", code: "unsupported_region" }, { status: 451 });
  let b: { mint?: string; side?: string; amount?: number | string; owner?: string };
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  try {
    const order = await buildWorldOrder({ owner: String(b.owner ?? ""), mint: String(b.mint ?? ""), side: b.side === "sell" ? "sell" : "buy", amount: Number(b.amount) });
    return NextResponse.json(order);
  } catch (e) {
    const err = e as WorldError;
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status ?? 502 });
  }
}
