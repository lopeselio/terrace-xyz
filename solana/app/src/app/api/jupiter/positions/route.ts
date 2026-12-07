import { NextResponse } from "next/server";
import { errorBody, getMainnetFunds, getPositions, isPubkey } from "@/lib/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A wallet's Jupiter prediction positions, plus what it holds on mainnet to trade with.
 *   GET /api/jupiter/positions?owner=<pubkey>          { positions, summary, funds: { sol, usdc } }
 *   GET /api/jupiter/positions?owner=<pubkey>&funds=only
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const owner = q.get("owner") ?? "";
  if (!isPubkey(owner)) return NextResponse.json({ error: "owner must be a Solana address" }, { status: 400 });
  const funds = await getMainnetFunds(owner).catch(() => null);
  if (q.get("funds") === "only") return NextResponse.json({ funds });
  try {
    const res = await getPositions(owner);
    return NextResponse.json({ positions: res.data, summary: res.summary ?? null, funds });
  } catch (e) {
    const { status, body } = errorBody(e);
    return NextResponse.json({ ...body, funds }, { status });
  }
}
