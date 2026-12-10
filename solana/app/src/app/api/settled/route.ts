import { NextResponse } from "next/server";
import { getChain } from "@/lib/server/chainIndex";
import { decodeScore, Q_STATE, VOID } from "@/lib/solana/pda";

/** Chainlink CRE votes through this forwarder PDA, one of the resolver's reporters (see /api/resolver). */
const CRE_FORWARDER = "DweqP1JTycLVd4qKsAjiKm4svMeWg5WTU6nf6aYaRdge";
const NOBODY = new Set(["", "11111111111111111111111111111111"]);

export type Settled = {
  settled: boolean;
  /** score: the final score settled it; rule: a take checked against the match stats; referee: the AI referee ruled */
  how: "score" | "rule" | "referee";
  score: { home: number; away: number } | null;
  verdict: "yes" | "no" | null;
  calledOff: boolean;
  checks: number; // separate checks that agreed
  chainlink: boolean;
  challengeMinutes: number;
  challenged: boolean;
  settledAt: number | null;
  question: string;
};

/**
 * How a market's question was settled, in facts the app turns into plain football language.
 *   GET /api/settled?q=<resolver question address>
 */
export async function GET(req: Request) {
  const addr = new URL(req.url).searchParams.get("q") ?? "";
  const chain = await getChain();
  const q = chain.questions.find((x) => x.address === addr);
  if (!q) return NextResponse.json({ error: "unknown question" }, { status: 404 });
  const final = q.state === Q_STATE.FINAL;
  const agreeing = q.votes.filter((v) => v.outcome === q.outcome);
  const isRule = q.rule.trim().startsWith("{");
  const body: Settled = {
    settled: final,
    how: q.kind === 0 ? "score" : isRule ? "rule" : "referee",
    score: final && q.kind === 0 && q.outcome !== VOID ? decodeScore(q.outcome) : null,
    verdict: final && q.kind === 1 ? (q.outcome === 1n ? "yes" : q.outcome === 2n ? "no" : null) : null,
    calledOff: final && q.outcome === VOID,
    checks: agreeing.length,
    chainlink: agreeing.some((v) => String(v.reporter) === CRE_FORWARDER),
    challengeMinutes: Math.round((chain.resolverConfig?.disputeWindow ?? 600) / 60),
    challenged: !NOBODY.has(String(q.disputer)),
    settledAt: final && q.finalizedAt ? q.finalizedAt : null,
    question: q.address,
  };
  return NextResponse.json(body, { headers: { "Cache-Control": final ? "s-maxage=3600" : "s-maxage=30" } });
}
