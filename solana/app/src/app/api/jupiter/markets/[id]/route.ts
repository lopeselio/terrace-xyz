import { NextResponse } from "next/server";
import { errorBody, getMarket, getOrderbook } from "@/lib/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One market with its orderbook.
 *   GET /api/jupiter/markets/POLY-7607115            { market, orderbook }
 *   GET /api/jupiter/markets/POLY-7607115?book=0     { market }
 * Orderbook levels are [price in cents, contracts] bids for YES and for NO. Buying YES at p
 * fills against NO bids at 100 − p.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const wantBook = new URL(req.url).searchParams.get("book") !== "0";
  try {
    const [market, orderbook] = await Promise.all([getMarket(id), wantBook ? getOrderbook(id).catch(() => null) : Promise.resolve(undefined)]);
    return NextResponse.json({ market, ...(wantBook ? { orderbook } : {}) }, { headers: { "Cache-Control": "s-maxage=5, stale-while-revalidate=20" } });
  } catch (e) {
    const { status, body } = errorBody(e);
    return NextResponse.json(body, { status });
  }
}
