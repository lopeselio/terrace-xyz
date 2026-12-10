import { NextResponse } from "next/server";
import { matches } from "@/lib/server/football";
import { listedFixtureIds } from "@/lib/server/chainIndex";

/** Matches seeded on the Terrace Resolver (by the reporter node), with names, crests and live state. */
export async function GET() {
  const ids = await listedFixtureIds();
  const list = await matches(ids);
  return NextResponse.json(list, { headers: { "Cache-Control": "s-maxage=20, stale-while-revalidate=40" } });
}
