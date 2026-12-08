import { NextResponse } from "next/server";
import { submitWorldOrder, WorldError } from "@/lib/server/worldTrade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const preferredRegion = ["fra1"];

/**
 * Submit a fan-signed World trade through World's Lander and wait for it to land.
 *   POST /api/world/submit { signedTransaction: base64, lastValidBlockHeight }
 * → { status: "Success" | "Failed" | "Pending", signature, error? }
 */
export async function POST(req: Request) {
  let b: { signedTransaction?: string; lastValidBlockHeight?: number };
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  if (typeof b.signedTransaction !== "string" || b.signedTransaction.length < 100 || b.signedTransaction.length > 6000) {
    return NextResponse.json({ error: "signedTransaction (base64) is required" }, { status: 400 });
  }
  try {
    const r = await submitWorldOrder(b.signedTransaction, Number(b.lastValidBlockHeight) || 0);
    return NextResponse.json(r, { status: r.status === "Failed" ? 502 : 200 });
  } catch (e) {
    const err = e as WorldError;
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status ?? 502 });
  }
}
