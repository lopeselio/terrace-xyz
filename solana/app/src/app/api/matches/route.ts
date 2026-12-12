import { NextResponse } from "next/server";
import { matches, scoresResting } from "@/lib/server/football";
import { listedFixtureIds } from "@/lib/server/chainIndex";

/** Matches seeded on the Terrace Resolver (by the reporter node), with names, crests and live state. */
export async function GET() {
  const ids = await listedFixtureIds();
  const list = await matches(ids);
  // While the day's match-data quota is spent, say so (the app shows a "scoreboard's resting" popup) and keep the CDN copy short.
  if (scoresResting()) return NextResponse.json(list, { headers: { "Cache-Control": "s-maxage=60", "x-terrace-scores": "resting" } });
  return NextResponse.json(list, { headers: { "Cache-Control": "s-maxage=20, stale-while-revalidate=40" } });
}
