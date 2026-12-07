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
