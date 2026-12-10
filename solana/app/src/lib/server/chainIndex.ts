import "server-only";
import { BN } from "@coral-xyz/anchor";
import { PublicKey, type VersionedTransactionResponse } from "@solana/web3.js";
import { connection, RESOLVER_PROGRAM_ID, TERRACE_PROGRAM_ID } from "@/lib/solana/config";
import { readChain, emptyChain, type Chain } from "@/lib/solana/accounts";
import { resolverProgram, terraceProgram } from "@/lib/solana/program";
import { ensureTable, listAll } from "./azure";

/*
 * Terrace's indexer on Solana, in two halves:
 *  - state: every account of both programs (getProgramAccounts), re-read at most every 4 seconds;
 *  - history: every terrace/resolver instruction, decoded with the IDL from the programs'
 *    signatures (getSignaturesForAddress, incremental), kept in memory and in Azure Tables so a cold
 *    server doesn't start from nothing. Points, the feed and timestamps come from this log.
 * The app also POSTs each signature it sends to /api/activity, so its own moves show up at once.
 */

export type ChainEvent = {
  sig: string;
  ts: number;
  slot: number;
  ix: string; // camelCase instruction name, e.g. "bet", "createMarket"
  program: "terrace" | "resolver";
  actor: string; // fee payer
  args: Record<string, unknown>;
  accounts: Record<string, string>;
};

// ---------- state ----------

const FRESH_MS = 4_000;
let state: { at: number; chain: Chain } | null = null;
let stateInflight: Promise<Chain> | null = null;

export async function getChain(): Promise<Chain> {
  if (state && Date.now() - state.at < FRESH_MS) return state.chain;
  if (!stateInflight) {
    stateInflight = readChain()
      .then((chain) => {
        state = { at: Date.now(), chain };
        return chain;
      })
      .catch((e) => {
        if (state) return state.chain;
        console.warn(`chain read failed: ${(e as Error).message}`);
        return emptyChain();
      })
      .finally(() => (stateInflight = null));
  }
  return stateInflight;
}

// ---------- history ----------

const events = new Map<string, ChainEvent>(); // key: sig#index
let newest: Record<string, string | undefined> = {};
let loaded: Promise<void> | null = null;
let syncing: Promise<void> | null = null;
let lastSync = 0;

const plain = (v: unknown): unknown => {
  if (v instanceof BN) return String(v);
  if (v instanceof PublicKey) return v.toBase58();
  if (v instanceof Uint8Array) return Buffer.from(v).toString("hex");
  if (Array.isArray(v)) return v.every((x) => typeof x === "number") && v.length === 32 ? Buffer.from(v).toString("hex") : v.map(plain);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
};

/** Decode the terrace/resolver instructions of one transaction. */
export function decodeTx(sig: string, tx: VersionedTransactionResponse): ChainEvent[] {
  if (!tx || tx.meta?.err) return [];
  const msg = tx.transaction.message;
  const keys = msg.getAccountKeys({ accountKeysFromLookups: tx.meta?.loadedAddresses }).keySegments().flat();
  const actor = keys[0]?.toBase58() ?? "";
  const out: ChainEvent[] = [];
  msg.compiledInstructions.forEach((ci, i) => {
    const pid = keys[ci.programIdIndex];
    const which = pid?.equals(TERRACE_PROGRAM_ID) ? "terrace" : pid?.equals(RESOLVER_PROGRAM_ID) ? "resolver" : null;
    if (!which) return;
    const program = which === "terrace" ? terraceProgram() : resolverProgram();
    const decoded = (program.coder.instruction as unknown as { decode: (b: Buffer) => { name: string; data: unknown } | null }).decode(Buffer.from(ci.data));
    if (!decoded) return;
    const def = program.idl.instructions.find((x) => x.name === decoded.name);
    const accounts: Record<string, string> = {};
    def?.accounts.forEach((a, j) => {
      const k = keys[ci.accountKeyIndexes[j]];
      if (k && "name" in a) accounts[a.name] = k.toBase58();
    });
    out.push({ sig: `${sig}#${i}`, ts: tx.blockTime ?? Math.floor(Date.now() / 1000), slot: tx.slot, ix: decoded.name, program: which, actor, args: plain(decoded.data) as Record<string, unknown>, accounts });
  });
  return out;
}

async function persist(list: ChainEvent[]) {
  if (!list.length) return;
  try {
    const t = await ensureTable("activity");
    await Promise.all(list.map((e) => t.upsertEntity({ partitionKey: "ev", rowKey: e.sig.replace("#", "-"), json: JSON.stringify(e) }, "Replace").catch(() => {})));
  } catch {}
}

async function loadSaved() {
  try {
    const t = await ensureTable("activity");
    for (const r of await listAll<{ json: string }>(t)) {
      try {
        const e = JSON.parse(r.json) as ChainEvent;
        events.set(e.sig, e);
      } catch {}
    }
  } catch {}
}

/** Add one signature's instructions (used by /api/activity right after the app sends). */
export async function ingest(sig: string) {
  if (!/^[1-9A-HJ-NP-Za-km-z]{60,100}$/.test(sig)) return 0;
  if ([...events.keys()].some((k) => k.startsWith(sig + "#"))) return 0;
  const tx = await connection().getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
  if (!tx) return 0;
  const list = decodeTx(sig, tx);
  list.forEach((e) => events.set(e.sig, e));
  await persist(list);
  return list.length;
}

async function syncProgram(program: PublicKey, key: string, cap: number) {
  const conn = connection();
  const sigs = await conn.getSignaturesForAddress(program, { limit: cap, until: newest[key] }, "confirmed");
  if (!sigs.length) return;
  newest[key] = sigs[0].signature;
  const fresh = sigs.filter((s) => !s.err && ![...events.keys()].some((k) => k.startsWith(s.signature + "#")));
  const added: ChainEvent[] = [];
  for (let i = 0; i < fresh.length; i += 25) {
    const batch = fresh.slice(i, i + 25);
    const txs = await Promise.all(batch.map((s) => conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }).catch(() => null)));
    txs.forEach((tx, j) => tx && decodeTx(batch[j].signature, tx).forEach((e) => (events.set(e.sig, e), added.push(e))));
  }
  await persist(added);
}

/** Every decoded instruction, oldest first. Syncs new signatures at most every 4 seconds. */
export async function getEvents(): Promise<ChainEvent[]> {
  loaded ??= loadSaved();
  await loaded;
  if (Date.now() - lastSync > FRESH_MS && !syncing) {
    lastSync = Date.now();
    syncing = Promise.all([syncProgram(TERRACE_PROGRAM_ID, "t", newest.t ? 200 : 1000), syncProgram(RESOLVER_PROGRAM_ID, "r", newest.r ? 200 : 500)])
      .then(() => {})
      .catch((e) => console.warn(`event sync failed: ${(e as Error).message}`))
      .finally(() => (syncing = null));
    // The first sync on a cold server waits (so points aren't empty); later ones run in the background.
    if (events.size === 0) await syncing;
  }
  return [...events.values()].sort((a, b) => a.slot - b.slot || a.sig.localeCompare(b.sig));
}

export const resetForTests = () => {
  events.clear();
  newest = {};
};

/** Fixtures seeded on the resolver (by the reporter node), as numbers. Replaces TerraceOracle.fixtureIds. */
export async function fixtureIds(window?: { pastH?: number; aheadH?: number }): Promise<number[]> {
  const chain = await getChain();
  if (!window) return chain.fixtures.map((f) => f.fixtureId);
  const now = Date.now() / 1000;
  const from = now - (window.pastH ?? 0) * 3600;
  const to = window.aheadH === undefined ? Infinity : now + window.aheadH * 3600;
  return chain.fixtures.filter((f) => f.kickoff >= from && f.kickoff <= to).map((f) => f.fixtureId);
}

/**
 * What the match list covers: the last two weeks through the coming days. Finished matches are fetched
 * once and never again, so the window mostly bounds memory; profiles, challenges and league gameweeks
 * still find their names.
 */
export const listedFixtureIds = () => fixtureIds({ pastH: 14 * 24 });
