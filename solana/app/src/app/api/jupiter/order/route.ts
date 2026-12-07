import { NextResponse } from "next/server";
import { blockedRegion, buildBuyOrder, errorBody } from "@/lib/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Jupiter rejects buy orders from US/KR/AU IPs, and it sees this function's IP, not the fan's.
// Run trade routes in Europe and enforce the fan's own country below instead.
// (On Vercel Hobby, set the project's Function Region too: Settings → Functions.)
export const preferredRegion = ["fra1"];

/**
 * Build a real-money buy on Polymarket via Jupiter. Nothing moves until the fan signs.
 *   POST /api/jupiter/order { marketId, side: "yes"|"no", amount: dollars, owner: base58 pubkey }
 * → { transaction (base64 unsigned v0 tx), execution, order: { contracts, cost, fee, payout } }
 * The client signs with the Privy wallet on solana:mainnet and posts it to /api/jupiter/execute.
 */
export async function POST(req: Request) {
  const country = blockedRegion(req.headers);
  if (country) return NextResponse.json({ error: "Real-money markets aren't available in your country.", code: "unsupported_region" }, { status: 451 });
  let b: { marketId?: string; side?: string; amount?: number | string; owner?: string; depositMint?: string };
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  try {
    const r = await buildBuyOrder({
      ownerPubkey: String(b.owner ?? ""),
      marketId: String(b.marketId ?? ""),
      side: b.side === "no" ? "no" : b.side === "yes" ? "yes" : (b.side as "yes"),
      amountUsd: Number(b.amount),
      depositMint: b.depositMint,
    });
    const o = r.order;
    return NextResponse.json({
      transaction: r.transaction,
      txMeta: r.txMeta,
      execution: r.execution ?? null,
      isGasless: r.isGasless ?? false,
      order: o
        ? {
            orderPubkey: o.orderPubkey,
            positionPubkey: o.positionPubkey,
            contracts: Number(o.contractsDecimal),
            cost: Number(o.orderCostUsd) / 1e6,
            fee: Number(o.estimatedTotalFeeUsd) / 1e6,
            maxPrice: o.maxBuyPriceUsd ? Number(o.maxBuyPriceUsd) / 1e6 : null,
            payout: Number(o.payoutUsd) / 1e6,
          }
        : null,
    });
  } catch (e) {
    const { status, body } = errorBody(e);
    return NextResponse.json(body, { status });
  }
}
