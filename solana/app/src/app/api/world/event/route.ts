import { NextResponse } from "next/server";
import { getWorldEvent, WorldError } from "@/lib/server/worldTrade";

export const runtime = "nodejs";

/**
 * One World event: YES-probability history for each outcome (the chart) and the live score.
 *   GET /api/world/event?ticker=WXUCL-…&hours=48
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try {
    const ev = await getWorldEvent(String(q.get("ticker") ?? ""), Number(q.get("hours")) || 48);
    const live = ev.live && /progress|half|live|break/i.test(ev.live.status);
    return NextResponse.json(ev, { headers: { "Cache-Control": `s-maxage=${live ? 15 : 120}, stale-while-revalidate=300` } });
  } catch (e) {
    const err = e as WorldError;
    return NextResponse.json({ error: err.message }, { status: err.status ?? 502 });
  }
}
