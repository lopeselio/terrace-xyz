import { NextResponse } from "next/server";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction } from "@solana/web3.js";
import bs58 from "bs58";
import { connection } from "@/lib/solana/config";
import { faucet, usdAta } from "@/lib/solana/ix";
import { isAddress } from "@/lib/server/azure";

/**
 * Tops up a new fan so their first pick just works: devnet SOL for fees and test dollars (the
 * server key is the game's `minter`). Idempotent: anyone already topped up gets nothing. Balances
 * are the only state, so it survives restarts and serverless instances.
 */
const SOL_TOP_UP_BELOW = 0.02 * LAMPORTS_PER_SOL;
const SOL_GIFT = 0.05 * LAMPORTS_PER_SOL;
const USD_TARGET = 100_000_000n; // 100 test dollars (6 dp)

// Light abuse guard per server instance: a handful of top-ups per IP per hour.
const recent = new Map<string, number[]>();
function allow(ip: string) {
  const now = Date.now();
  const hits = (recent.get(ip) ?? []).filter((t) => now - t < 3_600_000);
  if (hits.length >= 6) return false;
  recent.set(ip, [...hits, now]);
  return true;
}

function minter(): Keypair {
  const key = process.env.ONBOARDING_SECRET_KEY;
  if (!key) throw new Error("ONBOARDING_SECRET_KEY is not set");
  return Keypair.fromSecretKey(bs58.decode(key.trim()));
}

export async function POST(req: Request) {
  const { address } = (await req.json().catch(() => ({}))) as { address?: string };
  if (!isAddress(address)) return NextResponse.json({ error: "bad address" }, { status: 400 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  try {
    return await topUp(new PublicKey(address), ip);
  } catch (e) {
    console.warn(`onboard: ${(e as Error).message}`);
    return NextResponse.json({ error: "kit_bag" }, { status: 502 });
  }
}

async function topUp(fan: PublicKey, ip: string) {
  const conn = connection();
  const [sol, usd] = await Promise.all([
    conn.getBalance(fan),
    conn.getTokenAccountBalance(usdAta(fan)).then((r) => BigInt(r.value.amount)).catch(() => 0n),
  ]);
  const needs = { sol: sol < SOL_TOP_UP_BELOW, usd: usd < USD_TARGET / 2n };
  if (!needs.sol && !needs.usd) return NextResponse.json({ ok: true, topUp: false });
  if (!allow(ip)) return NextResponse.json({ error: "kit_bag" }, { status: 429 });

  const server = minter();
  const tx = new Transaction();
  const sent: string[] = [];
  if (needs.sol) {
    tx.add(SystemProgram.transfer({ fromPubkey: server.publicKey, toPubkey: fan, lamports: SOL_GIFT }));
    sent.push("sol");
  }
  if (needs.usd) {
    tx.add(await faucet(server.publicKey, fan, USD_TARGET - usd));
    sent.push("usd");
  }
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = server.publicKey;
  tx.sign(server);
  try {
    const sig = await conn.sendRawTransaction(tx.serialize());
    // Wait for it to land (a second or two) so the fan's first bet sees the money.
    await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    return NextResponse.json({ ok: true, topUp: true, sent, sig });
  } catch (e) {
    // Hit the test-dollar cap (or the game isn't live yet): still send fees on their own.
    if (needs.sol && needs.usd) {
      const only = new Transaction().add(SystemProgram.transfer({ fromPubkey: server.publicKey, toPubkey: fan, lamports: SOL_GIFT }));
      only.recentBlockhash = (await conn.getLatestBlockhash("confirmed")).blockhash;
      only.feePayer = server.publicKey;
      only.sign(server);
      const sig = await conn.sendRawTransaction(only.serialize());
      await conn.confirmTransaction(sig, "confirmed");
      return NextResponse.json({ ok: true, topUp: true, sent: ["sol"], note: (e as Error).message.slice(0, 120) });
    }
    throw e;
  }
}
