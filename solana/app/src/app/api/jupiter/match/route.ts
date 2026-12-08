import { NextResponse } from "next/server";
import {
  errorBody, findFixtureEvents, getTradingStatus, headlineMarkets, matchWorldMarkets, polymarketUrl, toFanMarkets,
  type FanMarket, type Fixture,
} from "@/lib/jupiter";
import { getWorldMarket, getWorldMarkets, type WorldMarket } from "@/lib/world";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const headers = { "Cache-Control": "s-maxage=20, stale-while-revalidate=60" };

export type MatchEvent = { eventId: string; title: string; league: string | null; volume: number; beginAt: number | null; isLive: boolean; url: string | null };
export type MatchResponse = {
  fixture: Fixture;
  events: MatchEvent[];
  /** Home / draw / away, over/under 2.5, both teams score. */
  markets: FanMarket[];
  /** Every market on the matched events (only with ?all=1). */
  all?: FanMarket[];
  tradingActive: boolean | null;
  world: (WorldMarket & { side: "home" | "away" })[];
  worldError?: string;
};

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timed out")), ms))]);

/** World markets for these two clubs, priced (last on-chain fill) for the few that match. */
async function worldFor(f: Fixture) {
  const all = await getWorldMarkets({ category: "football", limit: 200, priced: 0 });
  const hits = matchWorldMarkets(all, f).slice(0, 6);
  if (hits.every((m) => m.priceSource === "quote")) return hits; // World's API already priced them
  const priced = await Promise.all(hits.map((m) => getWorldMarket(m.id).then((p) => (p ? { ...p, side: m.side } : m)).catch(() => m)));
  return priced;
}

/**
 * The markets for one Terrace fixture, found by team names (+ kickoff):
 *   GET /api/jupiter/match?home=Arsenal&away=Bournemouth&kickoff=1797170400[&world=0][&all=1]
 */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const home = q.get("home")?.trim().slice(0, 60);
  const away = q.get("away")?.trim().slice(0, 60);
  if (!home || !away) return NextResponse.json({ error: "home and away are required" }, { status: 400 });
  const kickoff = Number(q.get("kickoff")) || undefined;
  const f: Fixture = { home, away, kickoff };

  const [events, status, world] = await Promise.allSettled([
    findFixtureEvents(f),
    getTradingStatus(),
    q.get("world") === "0" ? Promise.resolve([]) : withTimeout(worldFor(f), 25_000),
  ]);
  if (events.status === "rejected") {
    const { status: code, body } = errorBody(events.reason);
    return NextResponse.json(body, { status: code });
  }
  const all = events.value.flatMap((e) => toFanMarkets(e, f));
  const body: MatchResponse = {
    fixture: f,
    events: events.value.map((e) => ({
      eventId: e.eventId,
      title: e.metadata.title,
      league: e.metadata.league ?? e.subcategory ?? null,
      volume: Math.round(Number(e.volumeUsd) / 1e6),
      beginAt: e.beginAt ? Number(e.beginAt) : null,
      isLive: e.isLive,
      url: polymarketUrl(e),
    })),
    markets: headlineMarkets(all),
    ...(q.get("all") === "1" ? { all } : {}),
    tradingActive: status.status === "fulfilled" ? status.value.trading_active : null,
    world: world.status === "fulfilled" ? world.value : [],
    ...(world.status === "rejected" ? { worldError: (world.reason as Error)?.message } : {}),
  };
  return NextResponse.json(body, { headers });
}
