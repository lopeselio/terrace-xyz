/**
 * Terrace on Solana devnet, indexed with Envio HyperIndex (HyperSync, no RPC).
 *
 *   Terrace   every game instruction -> TerraceAction, plus running totals per Fan
 *   Resolver  question lifecycle (create, reporter vote, Chainlink CRE report, dispute, finalize)
 *   PmAmm     Terrace's own markets: creation and resolution
 */
import { indexer } from "envio";

const ACTION = {
  instruction: ["args", "path"],
  transaction: ["signature", "feePayer", "transactionIndex", "success"],
  block: ["time"],
} as const;

const idOf = (slot: number, txIndex: number, path: readonly number[]) => `${slot}-${txIndex}-${path.join(".")}`;

// ---------------------------------------------------------------- Terrace game program

const TERRACE_INSTRUCTIONS = [
  "accept_duel", "bet", "bet_sealed", "cancel_duel", "claim", "claim_duel", "claim_parlay", "close_proposal",
  "create_duel", "create_league", "create_market", "crown", "faucet", "grade_parlay", "init_game", "join_league",
  "pay_gameweek", "place_parlay", "propose", "reveal", "reveal_picks", "score_picks", "set_gameweek", "set_joker",
  "set_roles", "shield_parlay", "submit_picks", "submit_sealed_picks", "vote_proposal",
] as const;

for (const name of TERRACE_INSTRUCTIONS) {
  indexer.onInstruction({ program: "Terrace", instruction: name, fields: ACTION }, async ({ instruction, context }) => {
    const tx = instruction.transaction;
    if (!tx.success) return;
    const args = instruction.args as Record<string, unknown>;
    const raw = args.amount ?? args.stake;
    const stake = typeof raw === "bigint" ? raw : undefined;
    const time = instruction.block.time;
    context.TerraceAction.set({
      id: idOf(instruction.block.slot, tx.transactionIndex, instruction.path),
      kind: name,
      signer: tx.feePayer,
      signature: tx.signature,
      slot: BigInt(instruction.block.slot),
      time,
      stake,
    });
    const fan = await context.Fan.get(tx.feePayer);
    context.Fan.set({
      id: tx.feePayer,
      actions: (fan?.actions ?? 0) + 1,
      staked: (fan?.staked ?? 0n) + (stake ?? 0n),
      firstSeen: fan?.firstSeen ?? time,
      lastSeen: time,
    });
  });
}

// ---------------------------------------------------------------- Terrace Resolver

const RESOLVER = {
  instruction: ["args", "accounts", "path"],
  transaction: ["signature", "transactionIndex", "success"],
  block: ["time"],
} as const;

for (const name of ["create_question", "vote", "on_report", "dispute", "finalize"] as const) {
  indexer.onInstruction({ program: "Resolver", instruction: name, fields: RESOLVER }, async ({ instruction, context }) => {
    const tx = instruction.transaction;
    if (!tx.success) return;
    const acc = instruction.accounts as Record<string, { address: string } | undefined>;
    const actor = acc.reporter?.address ?? acc.forwarder_authority?.address ?? acc.disputer?.address ?? acc.payer?.address ?? "";
    const args = instruction.args as Record<string, unknown>;
    context.ResolverEvent.set({
      id: idOf(instruction.block.slot, tx.transactionIndex, instruction.path),
      kind: name === "on_report" ? "cre_report" : name,
      question: acc.question?.address ?? "",
      actor: name === "finalize" ? "" : actor,
      outcome: name === "vote" && typeof args.outcome === "bigint" ? args.outcome : undefined,
      signature: tx.signature,
      slot: BigInt(instruction.block.slot),
      time: instruction.block.time,
    });
  });
}

// ---------------------------------------------------------------- PREDICT pm-AMM
//
// pm-AMM is shared: other apps open thousands of markets on it (SOL/BTC prices, traffic counts...), over
// 95% of its traffic. Only Terrace's markets are indexed, filtered at the source so the rest never counts
// as processed events: Terrace's key creates and resolves them. Swaps aren't indexed: nothing among a
// swap's first ten accounts (all Envio can filter on) is Terrace's own, and the price card does without.
const PM_AUTHORITY = "D7Xa8uAYd8NyqRWhrqTu1mUvNYqqB94V8EsuASq3iGp4";

indexer.onInstruction(
  {
    program: "PmAmm",
    instruction: "initializeMarket",
    fields: { instruction: ["args", "accounts"], transaction: ["success"], block: ["time"] },
    where: { accounts: { authority: PM_AUTHORITY } },
  },
  async ({ instruction, context }) => {
    if (!instruction.transaction.success) return;
    const { name, endTs, initialPriceBps } = instruction.args;
    const fixture = /^#(\d+) /.exec(name)?.[1];
    context.PmMarket.set({
      id: instruction.accounts.market.address,
      name,
      fixtureId: fixture ? Number(fixture) : undefined,
      authority: instruction.accounts.authority.address,
      endTs,
      openingPriceBps: initialPriceBps,
      trades: 0,
      volume: 0n,
      resolved: false,
      winner: undefined,
      createdAt: instruction.block.time,
    });
  },
);

indexer.onInstruction(
  {
    program: "PmAmm",
    instruction: "resolveMarket",
    fields: { instruction: ["args", "accounts"], transaction: ["success"] },
    where: { accounts: { signer: PM_AUTHORITY } },
  },
  async ({ instruction, context }) => {
    if (!instruction.transaction.success) return;
    const m = await context.PmMarket.get(instruction.accounts.market.address);
    if (m) context.PmMarket.set({ ...m, resolved: true, winner: instruction.args.winningSide });
  },
);
