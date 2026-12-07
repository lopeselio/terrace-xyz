import { NextResponse } from "next/server";
import { backNote } from "@/lib/signedNotes";
import { isAddress, signedBy } from "@/lib/server/azure";
import { invalidate } from "@/lib/server/indexer";
import { addBack } from "@/lib/server/social";

/** Back a take (one per fan). POST { address, message, at, signature } */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { address?: string; message?: string; at?: number; signature?: string };
  if (!isAddress(b.address) || !b.message || !/^\d{1,20}$/.test(b.message) || typeof b.at !== "number" || !b.signature)
    return NextResponse.json({ error: "That didn't go through." }, { status: 400 });
  if (!(await signedBy(b.address, backNote(b.address, b.message, b.at), b.signature, b.at))) return NextResponse.json({ error: "Sign in again to back this." }, { status: 401 });
  try {
    await addBack(b.message, b.address);
    invalidate();
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "You've already backed this take." }, { status: 409 });
  }
}
