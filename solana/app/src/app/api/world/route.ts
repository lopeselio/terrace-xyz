import { NextResponse } from "next/server";
import { getWorldMarket, getWorldMarkets, getWorldResolution, type WorldCategory } from "@/lib/world";

export const runtime = "nodejs";
export const maxDuration = 60;

const TTL = 300_000;
const cache = new Map<string, { at: number; body: unknown }>();
const headers = { "Cache-Control": "s-maxage=300, stale-while-revalidate=3600" };

/**
 * World (world.xyz) markets read from Solana mainnet, no API key.
 *   GET /api/world                       football markets (open + indicative)
 *   GET /api/world?category=sports|all&limit=40&final=1
 *   GET /api/world?id=<market address>   one market
 *   GET /api/world?resolution=<address>  resolution state (+ dispute window timing)
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const key = q.toString();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return NextResponse.json(hit.body, { headers });
  try {
    let body: unknown;
    const id = q.get("id");
    const res = q.get("resolution");
    if (res) {
      body = await getWorldResolution(res, { findIndicativeTime: true });
      if (!body) return NextResponse.json({ error: "not a World market" }, { status: 404 });
    } else if (id) {
      body = await getWorldMarket(id);
      if (!body) return NextResponse.json({ error: "not a World market" }, { status: 404 });
    } else {
      const cat = q.get("category");
      const category: WorldCategory = cat === "sports" || cat === "all" ? cat : "football";
      const limit = Math.min(100, Math.max(1, Number(q.get("limit")) || 40));
      const markets = await getWorldMarkets({ category, limit, includeFinal: q.get("final") === "1" });
      body = { source: process.env.WORLD_API_KEY ? "world-api" : "solana-mainnet", program: "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM", at: Math.floor(Date.now() / 1000), markets };
    }
    cache.set(key, { at: Date.now(), body });
    return NextResponse.json(body, { headers });
  } catch (e) {
    if (hit) return NextResponse.json(hit.body, { headers }); // serve stale on RPC failure
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
