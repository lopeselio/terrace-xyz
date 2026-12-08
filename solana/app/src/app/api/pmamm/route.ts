import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { marketForFixture, marketTrades, priceHistory, terraceMarkets, viewMarket } from "@/lib/server/pmamm";

export const runtime = "nodejs";

/**
 * PREDICT pm-AMM markets Terrace runs on devnet.
 *   GET /api/pmamm?fixture=<id>[&user=<address>]   one fixture's market (+ the fan's holdings)
 *   GET /api/pmamm                                   all of them
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const fixture = Number(q.get("fixture"));
    let user: PublicKey | undefined;
    try {
      user = q.get("user") ? new PublicKey(q.get("user")!) : undefined;
    } catch {
      return NextResponse.json({ error: "bad user" }, { status: 400 });
    }
    if (fixture) {
      const row = await marketForFixture(fixture);
      if (!row) return NextResponse.json(null);
      const market = row.address.toBase58();
      const withHistory = !!q.get("history");
      const [view, history, flow] = await Promise.all([
        viewMarket(row, user),
        withHistory ? priceHistory(market) : Promise.resolve(undefined),
        withHistory ? marketTrades(market) : Promise.resolve(null),
      ]);
      return NextResponse.json({ ...view, history, trades: flow?.trades, volume: flow?.volume }, { headers: { "Cache-Control": "no-store" } });
    }
    const rows = await terraceMarkets();
    const views = await Promise.all(rows.map((r) => viewMarket(r)));
    return NextResponse.json(views, { headers: { "Cache-Control": "s-maxage=15" } });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
