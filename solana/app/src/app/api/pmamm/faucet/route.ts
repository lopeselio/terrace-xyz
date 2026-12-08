import { NextResponse } from "next/server";
import { PublicKey } from "@solana/web3.js";
import { faucet } from "@/lib/server/pmamm";

export const runtime = "nodejs";

/** POST { address }: 1,000 test USDC from the pm-AMM devnet faucet (once an hour per wallet). */
export async function POST(req: Request) {
  try {
    const { address } = (await req.json()) as { address: string };
    const ok = await faucet(new PublicKey(address));
    return NextResponse.json({ ok }, { status: ok ? 200 : 429 });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
