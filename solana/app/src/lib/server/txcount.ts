import "server-only";
import { getEvents } from "./chainIndex";
import { RESOLVER_PROGRAM_ID, TERRACE_PROGRAM_ID } from "@/lib/solana/config";

/*
 * Transactions that touched Terrace's two programs, for the live counter on /ops. Read from the app's
 * own instruction log (lib/server/chainIndex.ts), which catches up with new signatures at most every
 * 4 seconds, so polling this costs a couple of RPC calls, not a rescan.
 */

const DAY = 86_400;

export type TxCount = {
  total: number;
  last24h: number;
  signers: number;
  slot: number;
  at: number;
  programs: { name: string; address: string; txs: number }[];
  instructions: { name: string; program: "terrace" | "resolver"; count: number }[];
};

export async function getTxCount(): Promise<TxCount> {
  const events = await getEvents();
  const now = Math.floor(Date.now() / 1000);
  const txs = new Map<string, { ts: number; programs: Set<string> }>();
  const signers = new Set<string>();
  const ixs = new Map<string, { name: string; program: "terrace" | "resolver"; count: number }>();
  let slot = 0;
  for (const e of events) {
    const sig = e.sig.split("#")[0];
    const t = txs.get(sig) ?? { ts: e.ts, programs: new Set<string>() };
    t.programs.add(e.program);
    txs.set(sig, t);
    signers.add(e.actor);
    const k = `${e.program}:${e.ix}`;
    const row = ixs.get(k) ?? { name: e.ix, program: e.program, count: 0 };
    row.count++;
    ixs.set(k, row);
    slot = Math.max(slot, e.slot);
  }
  const per = (p: string) => [...txs.values()].filter((t) => t.programs.has(p)).length;
  return {
    total: txs.size,
    last24h: [...txs.values()].filter((t) => t.ts >= now - DAY).length,
    signers: signers.size,
    slot,
    at: now,
    programs: [
      { name: "Terrace", address: TERRACE_PROGRAM_ID.toBase58(), txs: per("terrace") },
      { name: "Resolver", address: RESOLVER_PROGRAM_ID.toBase58(), txs: per("resolver") },
    ],
    instructions: [...ixs.values()].sort((a, b) => b.count - a.count),
  };
}
