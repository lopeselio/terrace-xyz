import { NextResponse } from "next/server";
import { runPush } from "@/lib/server/push";
import { recordPrices } from "@/lib/server/pmamm";

/** One push round (results, challenges, followers, swings): called every minute by the terrace-push timer on the Azure VM, with the cron key. */
export const maxDuration = 60;

export async function POST(req: Request) {
  const key = process.env.PUSH_CRON_KEY;
  if (!key || req.headers.get("authorization") !== `Bearer ${key}`) return new NextResponse(null, { status: 404 });
  try {
    // pm-AMM price history rides the same minute timer.
    const prices = await recordPrices().catch(() => -1);
    return NextResponse.json({ ...(await runPush()), prices });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
