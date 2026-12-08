/**
 * pm-AMM (PREDICT, predict-pm-amm.dev) markets for Terrace fixtures.
 *
 * Terrace opens one binary pm-AMM market per big fixture, "<home> win?", priced at the bookmakers'
 * line, live until full time. Fans trade YES/NO in the app. When the Terrace Resolver has the final
 * score, this node (the market's authority) resolves it: the pm-AMM has no oracle of its own.
 *
 * Market name carries the fixture: "#<fixtureId> <home> beat <away>?" (≤ 64 bytes).
 *
 *   PMAMM_KEY   creator / resolution authority keypair (default ../.keys/pmamm.json)
 */
import { createRequire } from "node:module";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import type { MarketAccount, PmAmmClient as Client } from "@pm-amm/sdk";
import { connection, loadKeypair } from "./config";

// @anchor-lang/core ships CommonJS only; load the SDK the same way so both share one Anchor.
const require = createRequire(import.meta.url);
const { PmAmmClient } = require("@pm-amm/sdk") as typeof import("@pm-amm/sdk");
const anchor = require("@anchor-lang/core") as typeof import("@anchor-lang/core");

export const PMAMM_PROGRAM = new PublicKey("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y");
/** Devnet mock USDC (6 dp) with a public faucet. */
export const PMAMM_USDC = new PublicKey("3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ");
export const PMAMM_FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
/** Market account: 8-byte discriminator, then authority. */
const AUTHORITY_OFFSET = 8;

export const pmKey = (): Keypair => loadKeypair(process.env.PMAMM_KEY ?? "../.keys/pmamm.json");

export function pmClient(signer?: Keypair, conn: Connection = connection): Client {
  if (!signer) return PmAmmClient.readOnly(conn, PMAMM_PROGRAM, PMAMM_USDC);
  const wallet = new anchor.Wallet(signer);
  const provider = new anchor.AnchorProvider(conn, wallet, { commitment: "confirmed" });
  return PmAmmClient.fromProvider(provider, PMAMM_PROGRAM, PMAMM_USDC);
}

export const marketName = (fixtureId: number, home: string, away: string) => {
  const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "." : s);
  let name = `#${fixtureId} ${home} beat ${away}?`;
  for (let n = 24; Buffer.byteLength(name) > 64 && n > 6; n -= 2) name = `#${fixtureId} ${cut(home, n)} beat ${cut(away, n)}?`;
  return name;
};
export const nameOf = (m: Pick<MarketAccount, "name">) => Buffer.from(m.name).toString("utf8").replace(/\0+$/, "");
export const fixtureOf = (m: Pick<MarketAccount, "name">) => {
  const hit = /^#(\d+) /.exec(nameOf(m));
  return hit ? Number(hit[1]) : null;
};

export type Located = { address: PublicKey; account: MarketAccount; fixtureId: number };

/** Every market our key created, by fixture (one getProgramAccounts call). */
export async function ourMarkets(client: Client, authority: PublicKey): Promise<Located[]> {
  const ns = client.program.account as unknown as {
    market: { all(filters: unknown[]): Promise<{ publicKey: PublicKey; account: MarketAccount }[]> };
  };
  const rows = await ns.market.all([{ memcmp: { offset: AUTHORITY_OFFSET, bytes: authority.toBase58() } }]);
  return rows.flatMap((r) => {
    const fixtureId = fixtureOf(r.account);
    return fixtureId ? [{ address: r.publicKey, account: r.account, fixtureId }] : [];
  });
}

export async function faucet(wallet: PublicKey): Promise<boolean> {
  const r = await fetch(PMAMM_FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: wallet.toBase58() }) });
  const body = (await r.json().catch(() => ({}))) as { ok?: boolean };
  return !!body.ok;
}
