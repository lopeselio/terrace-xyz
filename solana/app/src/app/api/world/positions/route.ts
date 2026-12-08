import { NextResponse } from "next/server";
import { getWorldPositions, WorldError } from "@/lib/server/worldTrade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A wallet's open World positions, with value and profit so far.  GET /api/world/positions?owner=<base58> */
export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? "";
  try {
    return NextResponse.json({ positions: await getWorldPositions(owner) });
  } catch (e) {
    const err = e as WorldError;
    return NextResponse.json({ error: err.message, positions: [] }, { status: err.status ?? 502 });
  }
}
