import { NextResponse } from "next/server";
import { getChain } from "@/lib/server/chainIndex";
import { decodeScore, Q_STATE_NAME, VOID } from "@/lib/solana/pda";

// Chainlink CRE forwarder authority PDA (solana/cre): a reporter like any other.
const CRE_FORWARDER = "DweqP1JTycLVd4qKsAjiKm4svMeWg5WTU6nf6aYaRdge";

export const dynamic = "force-dynamic";

/** What an outcome means, in words. */
function readable(kind: number, outcome: bigint, state: number) {
  if (state === 0) return null;
  if (outcome === VOID) return "Void (refunds)";
  if (kind === 0) {
    const s = decodeScore(outcome);
    return s ? `${s.home}-${s.away}` : `?${outcome}`;
  }
  if (kind === 1) return outcome === 1n ? "Yes" : outcome === 2n ? "No" : `?${outcome}`;
  return outcome >= 1n << 32n ? String(outcome - (1n << 32n)) : `?${outcome}`;
}

/**
 * The Terrace Resolver's questions and config, for the Resolver Playground (/resolver).
 *   GET /api/resolver            -> { config, questions: [...] } newest first (max 80)
 */
export async function GET() {
  const chain = await getChain();
  const textOf = new Map(chain.markets.filter((m) => m.kind === 0).map((m) => [m.question, m.text]));
  const c = chain.resolverConfig;
  const questions = [...chain.questions]
    .sort((a, b) => b.createdAt - a.createdAt)
    // The newest 80, plus every question Chainlink CRE has voted on.
    .filter((q, i) => i < 80 || q.votes.some((v) => String(v.reporter) === CRE_FORWARDER))
    .map((q) => ({
      address: q.address,
      kind: q.kind,
      kindName: ["Match score", "Yes / no", "Number"][q.kind] ?? "Other",
      fixtureId: Number(q.fixtureId),
      creator: q.creator,
      createdAt: q.createdAt,
      notBefore: q.notBefore,
      state: q.state,
      stateName: Q_STATE_NAME[q.state] ?? "Unknown",
      round: q.round,
      votes: q.votes.length,
      // The Chainlink CRE workflow votes through its forwarder PDA, one of the resolver's reporters.
      cre: q.votes.some((v) => String(v.reporter) === CRE_FORWARDER),
      agreeing: q.votes.length ? Math.max(...q.votes.map((v) => q.votes.filter((w) => w.outcome === v.outcome).length)) : 0,
      outcome: readable(q.kind, q.outcome, q.state),
      proposedAt: q.proposedAt,
      finalizedAt: q.finalizedAt,
      disputeEndsAt: q.state === 1 && c ? q.proposedAt + c.disputeWindow : null,
      disputed: q.disputer !== "" && q.disputer !== "11111111111111111111111111111111",
      text: textOf.get(q.address) ?? null,
      rule: q.rule,
    }));
  return NextResponse.json(
    {
      config: c ? { reporters: c.reporters.length, quorum: c.quorum, disputeWindow: c.disputeWindow, disputeBond: Number(c.disputeBond) / 1e9, questionCount: c.questionCount } : null,
      questions,
      at: Math.floor(Date.now() / 1000),
    },
    { headers: { "cache-control": "no-store" } },
  );
}
