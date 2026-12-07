import { NextResponse } from "next/server";
import { getEvents } from "@/lib/server/chainIndex";
import { leaguePda, picksPda } from "@/lib/solana/pda";
import { PublicKey } from "@solana/web3.js";
import { isAddress } from "@/lib/server/azure";

/**
 * The newest sealed-picks ciphertext a fan submitted for a gameweek (public on chain anyway, in the
 * transaction). Only the fan's own key opens their half of it.
 */
export async function GET(req: Request) {
  const u = new URL(req.url).searchParams;
  const league = Number(u.get("league")), gw = Number(u.get("gw")), user = u.get("user") ?? "";
  if (!isAddress(user) || !Number.isFinite(league) || !Number.isFinite(gw)) return NextResponse.json({}, { status: 400 });
  const l = leaguePda(league);
  const picks = picksPda(l, gw, new PublicKey(user)).toBase58();
  const ev = (await getEvents()).filter((e) => e.ix === "submitSealedPicks" && e.accounts.picks === picks).pop();
  return NextResponse.json({ ciphertext: (ev?.args.ciphertext as string | undefined) ?? null });
}
