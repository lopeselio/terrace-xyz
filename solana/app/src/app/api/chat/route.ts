import { NextResponse } from "next/server";
import { postNote } from "@/lib/signedNotes";
import { isAddress, signedBy } from "@/lib/server/azure";
import { invalidate } from "@/lib/server/indexer";
import { addMessage, newMessageId } from "@/lib/server/social";

/** Post to a room. POST { address, room: "match-<id>" | "league-<id>", text, replyTo, at, signature } -> { id } */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => ({}))) as { address?: string; room?: string; text?: string; replyTo?: string; at?: number; signature?: string };
  const text = (b.text ?? "").trim();
  if (!isAddress(b.address) || !b.room || !/^(match|league)-\d{1,20}$/.test(b.room) || !text || text.length > 280 || typeof b.at !== "number" || !b.signature || (b.replyTo && !/^\d{1,20}$/.test(b.replyTo)))
    return NextResponse.json({ error: "That didn't post. Keep it under 280 characters." }, { status: 400 });
  if (!(await signedBy(b.address, postNote(b.address, b.room, b.text ?? "", b.replyTo ?? "", b.at), b.signature, b.at)))
    return NextResponse.json({ error: "Sign in again to post." }, { status: 401 });
  const id = newMessageId();
  try {
    await addMessage({ id, room: b.room, author: b.address, text, replyTo: b.replyTo || null, postedAt: Math.floor(Date.now() / 1000) });
    invalidate();
    return NextResponse.json({ id });
  } catch {
    return NextResponse.json({ error: "The chat is catching up. Try again in a moment." }, { status: 503 });
  }
}
