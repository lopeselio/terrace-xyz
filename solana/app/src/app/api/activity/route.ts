import { NextResponse } from "next/server";
import { ingest } from "@/lib/server/chainIndex";
import { invalidate } from "@/lib/server/indexer";

/**
 * The app posts each signature it just sent, so points and the feed pick it up straight away
 * instead of at the next sync. The transaction is read back from the chain and decoded, so a
 * made-up signature adds nothing.
 */
export async function POST(req: Request) {
  const { sig } = (await req.json().catch(() => ({}))) as { sig?: string };
  if (!sig) return NextResponse.json({ error: "sig required" }, { status: 400 });
  try {
    const added = await ingest(sig);
    invalidate();
    return NextResponse.json({ ok: true, added });
  } catch {
    return NextResponse.json({ ok: false }, { status: 202 });
  }
}
