import { NextResponse } from "next/server";
import { errorBody, executeOrder, sendRawMainnet } from "@/lib/jupiter";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const preferredRegion = ["fra1"];

/**
 * Submit a fan-signed order or sell through Jupiter.
 *   POST /api/jupiter/execute { signedTransaction: base64, context?: execution.context from the build, kind?: "claim" }
 * → { status: "Success" | "Failed", signature }
 * kind "claim" broadcasts through the mainnet RPC instead (claims have no execute context).
 */
export async function POST(req: Request) {
  let b: { signedTransaction?: string; context?: Record<string, unknown>; requestId?: string; kind?: "order" | "sell" | "claim" };
  try {
    b = await req.json();
  } catch {
    return NextResponse.json({ error: "Send JSON." }, { status: 400 });
  }
  if (typeof b.signedTransaction !== "string" || b.signedTransaction.length < 100 || b.signedTransaction.length > 4000) {
    return NextResponse.json({ error: "signedTransaction (base64) is required" }, { status: 400 });
  }
  try {
    if (b.kind === "claim") {
      const signature = await sendRawMainnet(b.signedTransaction);
      return NextResponse.json({ status: "Success", signature });
    }
    const r = await executeOrder(b.signedTransaction, b.context && typeof b.context === "object" ? b.context : undefined, b.requestId);
    return NextResponse.json(r, { status: r.status === "Success" ? 200 : 502 });
  } catch (e) {
    const { status, body } = errorBody(e);
    return NextResponse.json(body, { status });
  }
}
