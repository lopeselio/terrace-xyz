import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import { connection } from "./config";

const LOW_SOL = 5_000_000; // 0.005 SOL: ask the onboarding server for more before sending

/** The program's error message out of a failed simulation or send, for friendlyError. */
export function programError(e: unknown): string {
  const logs = (e as { logs?: string[] })?.logs ?? (e as { transactionLogs?: string[] })?.transactionLogs;
  const msg = logs?.find((l) => l.includes("Error Code:")) ?? logs?.find((l) => /failed|insufficient|error/i.test(l));
  return msg ?? (e as Error)?.message ?? String(e);
}

/**
 * Build a v0 transaction for `payer`, have it signed (Privy, silently), send it and wait for
 * confirmation. Returns the base58 signature.
 */
export async function sendInstructions(payer: PublicKey, ixs: TransactionInstruction[], signTx: (tx: Uint8Array) => Promise<Uint8Array>, units = 400_000): Promise<string> {
  const conn = connection();
  if ((await conn.getBalance(payer).catch(() => LOW_SOL)) < LOW_SOL) {
    await fetch("/api/onboard", { method: "POST", body: JSON.stringify({ address: payer.toBase58() }) }).catch(() => {});
  }
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
  const message = new TransactionMessage({
    payerKey: payer,
    recentBlockhash: blockhash,
    instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units }), ...ixs],
  }).compileToV0Message();
  const tx = new VersionedTransaction(message);
  // Simulate first: a clear program error beats a failed transaction the fan has to read about.
  const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true }).catch(() => null);
  if (sim?.value.err) {
    const err = new Error(programError({ logs: sim.value.logs ?? [] }) || JSON.stringify(sim.value.err)) as Error & { logs?: string[] };
    err.logs = sim.value.logs ?? [];
    throw err;
  }
  const signed = await signTx(tx.serialize());
  const sig = await conn.sendRawTransaction(signed, { skipPreflight: true, maxRetries: 5 });
  const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (res.value.err) throw new Error(`failed: ${JSON.stringify(res.value.err)}`);
  return sig;
}
