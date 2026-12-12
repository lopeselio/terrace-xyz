import { NextResponse } from "next/server";
import { ADDR, oracleAbi } from "@/lib/contracts";
import { matches, scoresResting } from "@/lib/server/football";
import { serverClient } from "@/lib/server/rpc";

/** Matches scheduled on TerraceOracle (by CRE), with names, crests and live state. */
export async function GET() {
  const ids = await serverClient.readContract({ address: ADDR.oracle, abi: oracleAbi, functionName: "fixtureIds" });
  const list = await matches(ids);
  // While the day's match-data quota is spent, say so (the app shows a "scoreboard's resting" popup) and keep the CDN copy short.
  if (scoresResting()) return NextResponse.json(list, { headers: { "Cache-Control": "s-maxage=60", "x-terrace-scores": "resting" } });
  return NextResponse.json(list, { headers: { "Cache-Control": "s-maxage=20, stale-while-revalidate=40" } });
}
