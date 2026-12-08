/**
 * Instruction builders for terrace_resolver, hand-encoded (Anchor discriminator + Borsh args),
 * so reporters, cranks and third-party markets don't need the IDL or Anchor.
 */
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { configPda, fixturePda, questionPda, RESOLVER_PROGRAM_ID } from "./index";

const enc = new TextEncoder();
const disc = (name: string) => sha256(enc.encode(`global:${name}`)).slice(0, 8);

class Writer {
  parts: Uint8Array[] = [];
  raw(b: Uint8Array) { this.parts.push(b); return this; }
  u8(n: number) { return this.raw(Uint8Array.of(n)); }
  u16(n: number) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return this.raw(b); }
  u32(n: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return this.raw(b); }
  u64(n: bigint | number) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return this.raw(b); }
  i64(n: bigint | number) { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(n), true); return this.raw(b); }
  str(s: string) { const b = enc.encode(s); return this.u32(b.length).raw(b); }
  done() {
    const out = new Uint8Array(this.parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of this.parts) out.set(p, o), (o += p.length);
    return Buffer.from(out);
  }
}

const meta = (pubkey: PublicKey, isWritable: boolean, isSigner = false) => ({ pubkey, isWritable, isSigner });

export type FixtureArgs = { fixtureId: bigint | number; league: number; season: number; home: number; away: number; kickoff: bigint | number };

export function upsertFixtureIx(reporter: PublicKey, a: FixtureArgs, programId = RESOLVER_PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [meta(configPda(programId), false), meta(fixturePda(a.fixtureId, programId), true), meta(reporter, true, true), meta(SystemProgram.programId, false)],
    data: new Writer().raw(disc("upsert_fixture")).u64(a.fixtureId).u32(a.league).u16(a.season).u32(a.home).u32(a.away).i64(a.kickoff).done(),
  });
}

export type QuestionArgs = { id: Uint8Array; kind: number; fixtureId: bigint | number; notBefore: bigint | number; rule: string };

export function createQuestionIx(payer: PublicKey, a: QuestionArgs, programId = RESOLVER_PROGRAM_ID) {
  if (a.id.length !== 32) throw new Error("question id must be 32 bytes");
  return new TransactionInstruction({
    programId,
    keys: [meta(configPda(programId), true), meta(questionPda(a.id, programId), true), meta(payer, true, true), meta(SystemProgram.programId, false)],
    data: new Writer().raw(disc("create_question")).raw(a.id).u8(a.kind).u64(a.fixtureId).i64(a.notBefore).str(a.rule).done(),
  });
}

/** `disputer` / `treasury` only matter when an escalation vote settles a bond; pass question.disputer and config.treasury. */
export function voteIx(reporter: PublicKey, question: PublicKey, outcome: bigint, disputer: PublicKey, treasury: PublicKey, programId = RESOLVER_PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [meta(configPda(programId), false), meta(question, true), meta(reporter, false, true), meta(disputer, true), meta(treasury, true)],
    data: new Writer().raw(disc("vote")).u64(outcome).done(),
  });
}

export function disputeIx(disputer: PublicKey, question: PublicKey, programId = RESOLVER_PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [meta(configPda(programId), false), meta(question, true), meta(disputer, true, true), meta(SystemProgram.programId, false)],
    data: new Writer().raw(disc("dispute")).done(),
  });
}

export function finalizeIx(question: PublicKey, programId = RESOLVER_PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [meta(configPda(programId), false), meta(question, true)],
    data: new Writer().raw(disc("finalize")).done(),
  });
}

// ── Any API as a reporter ────────────────────────────────────────────────────────────────
// A reporter doesn't need a Solana wallet. It signs a 92-byte attestation with its ed25519 key
// (an API server, an HSM, a TEE, another oracle network), and anyone relays it on chain.

const ATTEST_DOMAIN = enc.encode("TERRACE_RESOLVER_V1");
/** Native Ed25519 signature-verify program. */
export const ED25519_PROGRAM_ID = new PublicKey("Ed25519SigVerify111111111111111111111111111");
const SYSVAR_INSTRUCTIONS = new PublicKey("Sysvar1nstructions1111111111111111111111111");

/** The exact bytes a reporter signs: domain || program || question || round (u8) || outcome (u64 LE). */
export function attestationMessage(question: PublicKey, round: number, outcome: bigint, programId = RESOLVER_PROGRAM_ID): Uint8Array {
  return new Writer().raw(ATTEST_DOMAIN).raw(programId.toBytes()).raw(question.toBytes()).u8(round).u64(outcome).done();
}

/** The Ed25519 verify instruction for one signed attestation (key, signature and message inline). */
export function ed25519VerifyIx(signer: PublicKey, signature: Uint8Array, message: Uint8Array): TransactionInstruction {
  const HEADER = 16, pkOff = HEADER, sigOff = pkOff + 32, msgOff = sigOff + 64;
  const data = new Writer().u8(1).u8(0)
    .u16(sigOff).u16(0xffff).u16(pkOff).u16(0xffff).u16(msgOff).u16(message.length).u16(0xffff)
    .raw(signer.toBytes()).raw(signature).raw(message).done();
  return new TransactionInstruction({ programId: ED25519_PROGRAM_ID, keys: [], data });
}

/**
 * Relay a signed attestation: returns [Ed25519 verify, submit_attestation], to send in that order
 * in one transaction. Anyone can send it; the vote counts for `signer`, which must be a reporter.
 */
export function submitAttestationIxs(
  a: { signer: PublicKey; signature: Uint8Array; question: PublicKey; round: number; outcome: bigint; disputer: PublicKey; treasury: PublicKey },
  programId = RESOLVER_PROGRAM_ID,
): TransactionInstruction[] {
  const message = attestationMessage(a.question, a.round, a.outcome, programId);
  return [
    ed25519VerifyIx(a.signer, a.signature, message),
    new TransactionInstruction({
      programId,
      keys: [meta(configPda(programId), false), meta(a.question, true), meta(a.disputer, true), meta(a.treasury, true), meta(SYSVAR_INSTRUCTIONS, false)],
      data: new Writer().raw(disc("submit_attestation")).u64(a.outcome).done(),
    }),
  ];
}

/** Liveness: void a question nobody settled a week after it was due, so its markets refund. */
export function voidStaleIx(question: PublicKey, disputer: PublicKey, programId = RESOLVER_PROGRAM_ID) {
  return new TransactionInstruction({
    programId,
    keys: [meta(question, true), meta(disputer, true)],
    data: new Writer().raw(disc("void_stale")).done(),
  });
}
