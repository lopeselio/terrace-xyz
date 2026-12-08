/**
 * Sign and relay attestations: how any API becomes a Terrace Resolver reporter.
 *
 *   bun src/attest.ts check  <sources.json> <question> key=value…   read the sources, print the consensus
 *   bun src/attest.ts sign   <sources.json> <question> key=value…   …then sign it with ATTEST_KEY and relay it
 *   bun src/attest.ts relay  <question> <outcome> <signer> <signature-base58>
 *                                     relay a signature made elsewhere (an API server, HSM, TEE, another oracle)
 *
 *   ATTEST_KEY   the reporter's ed25519 key (base58 or keypair file). It only signs; it needs no SOL.
 *   RELAYER_KEY  pays the fee (default: the first of REPORTER_KEYS). Anyone can relay.
 *   ATTEST_MIN   how many sources must agree (default 2, or 1 when there is one source)
 *
 * The signed bytes are `attestationMessage(question, round, outcome)` from the SDK: bound to this
 * program, this question and this voting round, so a signature can't be replayed anywhere else.
 */
import { readFileSync } from "node:fs";
import { PublicKey, type Keypair } from "@solana/web3.js";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";
import { attestationMessage, describeOutcome, submitAttestationIxs } from "@terrace/resolver-sdk";
import { loadKeypair, reporters, RESOLVER_ID } from "./config";
import { question as readQuestion, resolverConfig, send } from "./chain";
import { consensus, type Source } from "./sources";

/** Sign an attestation with a raw ed25519 key: the only thing an API operator ever has to do. */
export function signAttestation(key: Keypair, question: PublicKey, round: number, outcome: bigint): Uint8Array {
  return ed25519.sign(attestationMessage(question, round, outcome, RESOLVER_ID), key.secretKey.slice(0, 32));
}

export async function relay(question: PublicKey, outcome: bigint, signer: PublicKey, signature: Uint8Array, payer: Keypair) {
  const q = await readQuestion(question);
  if (!q) throw new Error("question not found");
  const cfg = await resolverConfig();
  if (!cfg?.reporters.some((k) => k.equals(signer))) throw new Error(`${signer.toBase58()} is not a registered reporter`);
  const ok = ed25519.verify(signature, attestationMessage(question, q.round, outcome, RESOLVER_ID), signer.toBytes());
  if (!ok) throw new Error("signature does not match this question, round and outcome");
  const ixs = submitAttestationIxs(
    { signer, signature, question, round: q.round, outcome, disputer: q.disputer.equals(PublicKey.default) ? payer.publicKey : q.disputer, treasury: cfg.treasury },
    RESOLVER_ID,
  );
  return send(ixs, [payer]);
}

if (import.meta.main) {
  const [cmd, ...rest] = process.argv.slice(2);
  const payer = process.env.RELAYER_KEY ? loadKeypair(process.env.RELAYER_KEY) : reporters[0];
  if (cmd === "relay") {
    const [q, outcome, signer, sig] = rest;
    console.log(await relay(new PublicKey(q), BigInt(outcome), new PublicKey(signer), bs58.decode(sig), payer));
  } else if (cmd === "check" || cmd === "sign") {
    const [file, q, ...kv] = rest;
    const sources: Source[] = JSON.parse(readFileSync(file, "utf8"));
    const params = Object.fromEntries(kv.map((s) => s.split("=") as [string, string]));
    const min = Number(process.env.ATTEST_MIN ?? Math.min(2, sources.length));
    const c = await consensus(sources, params, min);
    for (const r of c.readings) console.log(`  ${r.source.padEnd(24)} ${r.outcome === null ? "—" : r.outcome} ${r.note}`);
    console.log(c.outcome === null ? `no vote: ${c.reason}` : `consensus: ${c.outcome} (${c.reason})`);
    if (cmd === "sign" && c.outcome !== null) {
      const key = loadKeypair(process.env.ATTEST_KEY ?? "");
      const question = new PublicKey(q);
      const st = await readQuestion(question);
      if (!st) throw new Error("question not found");
      const sig = signAttestation(key, question, st.round, c.outcome);
      console.log(`signed ${describeOutcome(st.kind, c.outcome)} as ${key.publicKey.toBase58()}`);
      console.log(await relay(question, c.outcome, key.publicKey, sig, payer));
    }
  } else {
    console.log("usage: bun src/attest.ts check|sign <sources.json> <question> key=value…  |  relay <question> <outcome> <signer> <sig>");
  }
}
