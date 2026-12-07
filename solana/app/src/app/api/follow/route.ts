import { NextResponse } from "next/server";
import { followNote } from "@/lib/signedNotes";
import { isAddress, signedBy } from "@/lib/server/azure";
import { invalidate } from "@/lib/server/indexer";
import { setFollow } from "@/lib/server/social";

/** Follow or unfollow a fan. POST { address, who, on, at, signature } */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { address?: string; who?: string; on?: boolean; at?: number; signature?: string };
  if (!isAddress(b.address) || !isAddress(b.who) || b.who === b.address || typeof b.at !== "number" || !b.signature)
    return NextResponse.json({ error: "That didn't go through." }, { status: 400 });
  if (!(await signedBy(b.address, followNote(b.address, b.who, !!b.on, b.at), b.signature, b.at))) return NextResponse.json({ error: "Sign in again." }, { status: 401 });
  try {
    await setFollow(b.address, b.who, !!b.on);
    invalidate();
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ error: "Follows are catching up. Try again in a moment." }, { status: 503 });
  }
}
