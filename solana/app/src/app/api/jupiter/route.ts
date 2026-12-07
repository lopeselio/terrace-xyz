import { NextResponse } from "next/server";
import { errorBody, getTradingStatus, isFootball, listFootballEvents, searchEvents, type EventFilter, type Provider } from "@/lib/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILTERS = new Set(["new", "live", "trending", "upcoming"]);
const PROVIDERS = new Set(["polymarket", "kalshi", "bisonfi"]);
const headers = { "Cache-Control": "s-maxage=30, stale-while-revalidate=60" };

/**
 * Football markets on Polymarket (and legacy Kalshi) via Jupiter's Prediction API.
 *   GET /api/jupiter                                   trending football events
 *   GET /api/jupiter?filter=upcoming|live|new|trending&league=epl&provider=polymarket&start=0&end=20&markets=1
 *   GET /api/jupiter?q=arsenal                         title search, football only
 *   GET /api/jupiter?status=1                          { trading_active }
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    if (q.get("status")) return NextResponse.json(await getTradingStatus());
    const provider = PROVIDERS.has(q.get("provider") ?? "") ? (q.get("provider") as Provider) : undefined;
    const search = q.get("q")?.trim();
    if (search) {
      const res = await searchEvents(search.slice(0, 80), { provider, limit: Math.min(50, Number(q.get("limit")) || 20) });
      return NextResponse.json({ data: res.data.filter(isFootball) }, { headers });
    }
    const filter = FILTERS.has(q.get("filter") ?? "") ? (q.get("filter") as EventFilter) : "trending";
    const start = Math.max(0, Number(q.get("start")) || 0);
    const end = Math.min(start + 50, Math.max(start + 1, Number(q.get("end")) || start + 20));
    const league = q.get("league")?.replace(/[^a-z0-9-]/gi, "") || undefined;
    const res = await listFootballEvents({ filter, provider, league, start, end, includeMarkets: q.get("markets") === "1" });
    return NextResponse.json(res, { headers });
  } catch (e) {
    const { status, body } = errorBody(e);
    return NextResponse.json(body, { status });
  }
}
