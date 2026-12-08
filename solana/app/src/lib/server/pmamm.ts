import "server-only";
import { createRequire } from "node:module";
import { Connection, PublicKey, TransactionInstruction } from "@solana/web3.js";
import { createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { MarketAccount, PmAmmClient as Client, SwapDirection } from "@pm-amm/sdk";
import { marketState, minOutput, quoteSwap } from "./pmammQuote";

/*
 * PREDICT pm-AMM markets for Terrace fixtures (devnet). The resolver node opens one "<home> win?" market
 * per big fixture and resolves it from the Terrace Resolver; this module finds them, quotes, and builds
 * the fan's trade instructions (the fan's embedded wallet signs them in the browser).
 */
const require = createRequire(import.meta.url);
const { PmAmmClient } = require("@pm-amm/sdk") as typeof import("@pm-amm/sdk");

export const PMAMM_PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
export const PMAMM_USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
/** Terrace's market maker: creator and resolution authority of every Terrace pm-AMM market. */
export const PMAMM_AUTHORITY = new PublicKey("D7Xa8uAYd8NyqRWhrqTu1mUvNYqqB94V8EsuASq3iGp4");
export const PMAMM_FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";

// Built on first use: at build time server secrets are placeholders, so nothing connects on import.
let connection: Connection | null = null;
const conn = () => (connection ??= new Connection(process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com", "confirmed"));
let client: Client | null = null;
export const pm = () => (client ??= PmAmmClient.readOnly(conn(), PMAMM_PROGRAM, PMAMM_USDC));

const nameOf = (m: MarketAccount) => Buffer.from(m.name).toString("utf8").replace(/\0+$/, "");
const fixtureOf = (m: MarketAccount) => Number(/^#(\d+) /.exec(nameOf(m))?.[1] ?? 0);

type Row = { address: PublicKey; account: MarketAccount; fixtureId: number };
let cache: { at: number; rows: Row[] } | null = null;

/** Every Terrace pm-AMM market (one filtered getProgramAccounts, cached 20 s). */
export async function terraceMarkets(): Promise<Row[]> {
  if (cache && Date.now() - cache.at < 20_000) return cache.rows;
  const ns = pm().program.account as unknown as { market: { all(f: unknown[]): Promise<{ publicKey: PublicKey; account: MarketAccount }[]> } };
  const all = await ns.market.all([{ memcmp: { offset: 8, bytes: PMAMM_AUTHORITY.toBase58() } }]);
  const rows = all.map((r) => ({ address: r.publicKey, account: r.account, fixtureId: fixtureOf(r.account) })).filter((r) => r.fixtureId);
  cache = { at: Date.now(), rows };
  return rows;
}

export async function marketForFixture(fixtureId: number): Promise<Row | null> {
  return (await terraceMarkets()).find((r) => r.fixtureId === fixtureId) ?? null;
}

const raw = (n: number) => Math.round(n * 1e6);
const ui = (n: number | bigint) => Number(n) / 1e6;

async function tokenBalance(owner: PublicKey, mint: PublicKey): Promise<number> {
  const r = await conn().getTokenAccountBalance(getAssociatedTokenAddressSync(mint, owner)).catch(() => null);
  return r ? Number(r.value.uiAmount ?? 0) : 0;
}

export type PmView = {
  market: string;
  fixtureId: number;
  title: string;
  /** YES ("home win") price 0..1. */
  price: number;
  secondsLeft: number;
  resolved: boolean;
  winner: "yes" | "no" | null;
  /** Fan's holdings, when ?user= is given. */
  me?: { usdc: number; yes: number; no: number; value: number };
  history?: { t: number; p: number }[];
  /** From the Envio indexer, newest first (empty when it isn't configured). */
  trades?: Trade[];
  volume?: number;
};

export async function viewMarket(row: Row, user?: PublicKey): Promise<PmView> {
  const s = marketState(row.account);
  const view: PmView = {
    market: row.address.toBase58(),
    fixtureId: row.fixtureId,
    title: nameOf(row.account).replace(/^#\d+ /, ""),
    price: s.price,
    secondsLeft: s.secondsLeft,
    resolved: s.resolved,
    winner: s.winner,
  };
  if (user) {
    const [usdc, yes, no] = await Promise.all([
      tokenBalance(user, PMAMM_USDC),
      tokenBalance(user, pm().yesMint(row.address)),
      tokenBalance(user, pm().noMint(row.address)),
    ]);
    view.me = { usdc, yes, no, value: yes * s.price + no * (1 - s.price) };
  }
  return view;
}

export type TradeAction = { kind: "buy" | "sell"; side: "yes" | "no"; amount: number } | { kind: "claim" };

/** Instructions for one fan trade, plus the quote it was priced at. */
export async function tradeIxs(row: Row, user: PublicKey, a: TradeAction): Promise<{ ixs: TransactionInstruction[]; quote?: { out: number; fee: number } }> {
  const c = pm();
  const market = row.address;
  const ata = (mint: PublicKey) => createAssociatedTokenAccountIdempotentInstruction(user, getAssociatedTokenAddressSync(mint, user), user, mint);
  const setup = [ata(PMAMM_USDC), ata(c.yesMint(market)), ata(c.noMint(market))];
  if (a.kind === "claim") return { ixs: [...setup, await c.ix.claimWinnings({ signer: user, market })] };
  const direction: SwapDirection = a.kind === "buy" ? (a.side === "yes" ? "usdcToYes" : "usdcToNo") : a.side === "yes" ? "yesToUsdc" : "noToUsdc";
  const amountIn = raw(a.amount);
  const q = quoteSwap(row.account, direction, amountIn);
  const swap = await c.ix.swap({ signer: user, market, direction, amountIn, minOutput: minOutput(q, 200), creatorAuthority: row.account.authority });
  return { ixs: [...setup, swap], quote: { out: ui(q.out), fee: ui(q.fee) } };
}

export async function faucet(user: PublicKey): Promise<boolean> {
  const r = await fetch(PMAMM_FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: user.toBase58() }) });
  return !!((await r.json().catch(() => ({}))) as { ok?: boolean }).ok;
}

/** TransactionInstruction -> JSON the browser turns back into one. */
export const ixJson = (ix: TransactionInstruction) => ({
  programId: ix.programId.toBase58(),
  keys: ix.keys.map((k) => ({ pubkey: k.pubkey.toBase58(), isSigner: k.isSigner, isWritable: k.isWritable })),
  data: Buffer.from(ix.data).toString("base64"),
});

/*
 * Price history. pm-AMM emits no swap events, but its price only moves on a trade (accrual rescales
 * both reserves by the same factor), so a sample a minute catches every move. Rows: partition =
 * market, row = unix seconds; partition "latest" keeps the last price per market so unchanged
 * markets write nothing.
 */
export async function recordPrices(): Promise<number> {
  const { ensureTable } = await import("./azure");
  const t = await ensureTable("pmprices");
  cache = null;
  const rows = await terraceMarkets();
  const now = Math.floor(Date.now() / 1000);
  let wrote = 0;
  for (const r of rows) {
    const s = marketState(r.account);
    const price = Math.round(s.price * 10_000) / 10_000;
    const key = r.address.toBase58();
    const last = await t.getEntity<{ price: number }>("latest", key).catch(() => null);
    if (last && Math.abs(last.price - price) < 0.0005) continue;
    await t.upsertEntity({ partitionKey: key, rowKey: String(now).padStart(10, "0"), price, fixtureId: r.fixtureId }, "Replace");
    await t.upsertEntity({ partitionKey: "latest", rowKey: key, price }, "Replace");
    wrote++;
  }
  return wrote;
}

export async function priceHistory(market: string): Promise<{ t: number; p: number }[]> {
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(market)) return [];
  const { ensureTable, listAll } = await import("./azure");
  const t = await ensureTable("pmprices");
  const rows = await listAll<{ price: number }>(t, `PartitionKey eq '${market}'`);
  return rows.map((r) => ({ t: Number(r.rowKey), p: Number(r.price) })).sort((a, b) => a.t - b.t);
}

/*
 * Trades from the Envio HyperIndex indexer (solana/indexer): every swap with its exact USDC and share
 * legs, decoded from HyperSync. SOLANA_INDEXER_URL is its GraphQL endpoint.
 */
export type Trade = { trader: string; side: "yes" | "no"; buy: boolean; usdc: number; shares: number; time: number; signature: string };

export async function marketTrades(market: string): Promise<{ trades: Trade[]; volume: number } | null> {
  const url = process.env.SOLANA_INDEXER_URL?.trim().replace(/^"|"$/g, "");
  if (!url || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(market)) return null;
  const query = `{ PmTrade(where: { market: { _eq: "${market}" } }, order_by: { time: desc }, limit: 200) { trader side buy usdc shares time signature } PmMarket_by_pk(id: "${market}") { volume } }`;
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    // Local `envio dev` Hasura wants its admin secret; the hosted endpoint is public and rejects one.
    if (process.env.SOLANA_INDEXER_SECRET && /localhost|127\.0\.0\.1/.test(url)) headers["x-hasura-admin-secret"] = process.env.SOLANA_INDEXER_SECRET;
    const r = await fetch(url, { method: "POST", headers, body: JSON.stringify({ query }), signal: AbortSignal.timeout(5000), cache: "no-store" });
    const j = (await r.json()) as { data?: { PmTrade: (Omit<Trade, "usdc" | "shares"> & { usdc: string; shares: string })[]; PmMarket_by_pk: { volume: string } | null } };
    if (!j.data) {
      console.warn("[indexer] no data", JSON.stringify(j).slice(0, 200));
      return null;
    }
    return {
      trades: j.data.PmTrade.map((t) => ({ ...t, usdc: Number(t.usdc) / 1e6, shares: Number(t.shares) / 1e6 })),
      volume: Number(j.data.PmMarket_by_pk?.volume ?? 0) / 1e6,
    };
  } catch (e) {
    console.warn("[indexer] request failed", (e as Error).message);
    return null;
  }
}
