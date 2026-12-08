// Resolver-only loop on a local validator (see run-resolver.sh): reporters vote, quorum proposes,
// a dispute escalates, the window finalizes, and an API with no wallet reports through a signed
// attestation that someone else relays.
import * as anchor from "@coral-xyz/anchor";
import { Ed25519Program, Keypair, LAMPORTS_PER_SOL, PublicKey, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction } from "@solana/web3.js";
import { createHash } from "node:crypto";
import idl from "../target/idl/terrace_resolver.json";

const conn = new anchor.web3.Connection(process.env.RPC ?? "http://127.0.0.1:8899", "confirmed");
const admin = Keypair.generate();
const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: "confirmed" });
anchor.setProvider(provider);
const resolver = new anchor.Program(idl as anchor.Idl, provider) as any;
const R = resolver.programId as PublicKey;
const BN = anchor.BN;
const le64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, R)[0];
const sha = (s: string) => createHash("sha256").update(s).digest();
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("  ✓", m); };
const fails = async (p: Promise<unknown>) => { try { await p; return false; } catch { return true; } };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const YES = new BN(1), NO = new BN(2);

async function main() {
  const nodes = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  const api = Keypair.generate(); // signs answers only: never funded, never sends a transaction
  const outsider = Keypair.generate(), disputer = Keypair.generate();
  for (const k of [admin, ...nodes, outsider, disputer]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 10 * LAMPORTS_PER_SOL), "confirmed");

  await resolver.methods.initConfig([...nodes, api].map((k) => k.publicKey), 2, new BN(8), new BN(LAMPORTS_PER_SOL / 10)).accounts({ admin: admin.publicKey }).rpc();
  const treasury = (await resolver.account.resolverConfig.fetch(pda(Buffer.from("config")))).treasury;
  const question = async (rule: string, notBefore = 0) => {
    const id = sha(rule);
    await resolver.methods.createQuestion([...id], 1, new BN(0), new BN(notBefore), rule).accounts({ payer: admin.publicKey }).rpc();
    return pda(Buffer.from("question"), id);
  };
  const vote = (q: PublicKey, r: Keypair, o: anchor.BN, d = r.publicKey) =>
    resolver.methods.vote(o).accounts({ question: q, reporter: r.publicKey, disputer: d, treasury }).signers([r]).rpc();
  const state = (q: PublicKey) => resolver.account.question.fetch(q);

  console.log("reporters, quorum, dispute");
  const q1 = await question("Liverpool beat City");
  await vote(q1, nodes[0], NO);
  ok((await state(q1)).state === 0, "one vote is not a quorum");
  await vote(q1, nodes[1], NO);
  ok((await state(q1)).state === 1, "two agreeing reporters propose NO");
  await resolver.methods.dispute().accounts({ question: q1, disputer: disputer.publicKey }).signers([disputer]).rpc();
  ok((await state(q1)).state === 2, "a bonded dispute opens an escalation round");
  await vote(q1, nodes[1], YES, disputer.publicKey);
  await vote(q1, nodes[2], YES, disputer.publicKey);
  const s1 = await state(q1);
  ok(s1.state === 3 && s1.outcome.toNumber() === 1, "escalation finalizes YES and pays the disputer");

  console.log("any API as a reporter");
  const q2 = await question("BTC closes above 100k");
  const msg = (round: number, outcome: bigint) => Buffer.concat([Buffer.from("TERRACE_RESOLVER_V1"), R.toBuffer(), q2.toBuffer(), Buffer.from([round]), le64(outcome)]);
  const relay = async (signer: Keypair, m: Buffer, o: anchor.BN) =>
    provider.sendAndConfirm(new Transaction().add(
      Ed25519Program.createInstructionWithPrivateKey({ privateKey: signer.secretKey, message: m }),
      await resolver.methods.submitAttestation(o).accounts({ question: q2, disputer: admin.publicKey, treasury, instructions: SYSVAR_INSTRUCTIONS_PUBKEY }).instruction(),
    ));
  ok(await fails(relay(outsider, msg(0, 1n), YES)), "an unregistered key's attestation is rejected");
  ok(await fails(relay(api, msg(0, 2n), YES)), "a signature over another outcome is rejected");
  ok(await fails(relay(api, msg(1, 1n), YES)), "a signature for another round is rejected");
  ok(await fails(resolver.methods.submitAttestation(YES).accounts({ question: q2, disputer: admin.publicKey, treasury, instructions: SYSVAR_INSTRUCTIONS_PUBKEY }).rpc()), "no Ed25519 proof, no vote");
  await relay(api, msg(0, 1n), YES);
  let s2 = await state(q2);
  ok(s2.votes.length === 1 && s2.votes[0].reporter.equals(api.publicKey), "the API's signed YES is its vote; the relayer paid");
  await vote(q2, nodes[0], YES);
  s2 = await state(q2);
  ok(s2.state === 1, "API + node reach quorum");
  while ((await conn.getBlockTime(await conn.getSlot()))! < s2.proposedAt.toNumber() + 9) await sleep(1000);
  await resolver.methods.finalize().accounts({ question: q2 }).rpc();
  ok((await state(q2)).state === 3, "final after the dispute window");

  console.log("liveness");
  ok(await fails(resolver.methods.voidStale().accounts({ question: q2, disputer: admin.publicKey }).rpc()), "void_stale can't touch a settled question");
  const q3 = await question("an event nobody reports yet", Math.floor(Date.now() / 1000));
  ok(await fails(resolver.methods.voidStale().accounts({ question: q3, disputer: admin.publicKey }).rpc()), "void_stale waits a week past the event");
  const q4 = await question("an event from 1970 nobody ever reported");
  await resolver.methods.voidStale().accounts({ question: q4, disputer: admin.publicKey }).rpc();
  const s4 = await state(q4);
  ok(s4.state === 3 && BigInt(s4.outcome.toString()) === 2n ** 64n - 1n, "a week overdue with no quorum: anyone voids it, markets refund");
  console.log("\nall green");
}

main().catch((e) => { console.error(e); process.exit(1); });
