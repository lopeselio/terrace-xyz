/**
 * @terrace/resolver-sdk
 *
 * Helpers for reading the Terrace resolver: an open outcome-resolution layer on Solana. Reporters
 * vote an outcome, a quorum proposes it, anyone can dispute inside the window (bond), an
 * escalation round is final. Any prediction market can settle on a `Question` account once its
 * state is Final.
 *
 * No Anchor needed: the account layout is decoded by hand below (Borsh, after the 8-byte
 * Anchor discriminator).
 */
import { PublicKey, type Connection, type AccountInfo } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";

export const RESOLVER_PROGRAM_ID = new PublicKey("Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja");
export const TERRACE_PROGRAM_ID = new PublicKey("G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7");

// ---------------------------------------------------------------------------
// Kinds, states, outcomes
// ---------------------------------------------------------------------------

export const KIND = { FIXTURE: 0, BINARY: 1, NUMERIC: 2 } as const;
export type QuestionKind = (typeof KIND)[keyof typeof KIND];

export const STATE = { OPEN: 0, PROPOSED: 1, DISPUTED: 2, FINAL: 3 } as const;
export const STATE_NAMES = ["Open", "Proposed", "Disputed", "Final"] as const;
export type StateName = (typeof STATE_NAMES)[number];
export const stateName = (state: number): StateName | "Unknown" => STATE_NAMES[state] ?? "Unknown";

/** VOID for any kind: postponed, abandoned or unresolvable. Markets refund. */
export const VOID = 0xffff_ffff_ffff_ffffn;
export const YES = 1n;
export const NO = 2n;
const TAG = 1n << 32n; // set on score and numeric outcomes so 0 never means "a real answer"

/** Score outcome: 1<<32 | home<<8 | away (full time; extra time and penalties excluded). */
export function encodeScore(home: number, away: number): bigint {
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 255 || away > 255) {
    throw new Error(`bad score ${home}-${away}`);
  }
  return TAG | (BigInt(home) << 8n) | BigInt(away);
}

export function decodeScore(outcome: bigint): { home: number; away: number } | null {
  if (outcome === VOID || (outcome & TAG) === 0n || outcome >> 33n !== 0n) return null;
  return { home: Number((outcome >> 8n) & 0xffn), away: Number(outcome & 0xffn) };
}

export const encodeBinary = (yes: boolean): bigint => (yes ? YES : NO);
export function decodeBinary(outcome: bigint): "YES" | "NO" | "VOID" | null {
  if (outcome === YES) return "YES";
  if (outcome === NO) return "NO";
  if (outcome === VOID) return "VOID";
  return null;
}

export const encodeNumeric = (value: number | bigint): bigint => TAG + BigInt(value);
export const decodeNumeric = (outcome: bigint): bigint | null => (outcome === VOID || outcome < TAG ? null : outcome - TAG);

/** Human-readable outcome for logs and UIs. */
export function describeOutcome(kind: number, outcome: bigint): string {
  if (outcome === VOID) return "VOID";
  if (kind === KIND.FIXTURE) {
    const s = decodeScore(outcome);
    return s ? `${s.home}-${s.away}` : `?${outcome}`;
  }
  if (kind === KIND.BINARY) return decodeBinary(outcome) ?? `?${outcome}`;
  const n = decodeNumeric(outcome);
  return n === null ? `?${outcome}` : String(n);
}

// ---------------------------------------------------------------------------
// Ids and PDAs
// ---------------------------------------------------------------------------

const u64le = (n: bigint | number) => {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
};
const enc = new TextEncoder();
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
};

/** Fixture question id: "fx" ++ fixture_id u64 LE ++ zeros (32 bytes). */
export function fixtureQuestionId(fixtureId: bigint | number): Uint8Array {
  const id = new Uint8Array(32);
  id.set(enc.encode("fx"), 0);
  id.set(u64le(fixtureId), 2);
  return id;
}

/** Binary (take) question id: sha256(creator ++ nonce u64 LE ++ rule). */
export function binaryQuestionId(creator: PublicKey, nonce: bigint | number, rule: string): Uint8Array {
  return sha256(concat(creator.toBytes(), u64le(nonce), enc.encode(rule)));
}

export const configPda = (programId = RESOLVER_PROGRAM_ID) => PublicKey.findProgramAddressSync([enc.encode("config")], programId)[0];
export const fixturePda = (fixtureId: bigint | number, programId = RESOLVER_PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([enc.encode("fixture"), u64le(fixtureId)], programId)[0];
export const questionPda = (id: Uint8Array, programId = RESOLVER_PROGRAM_ID) =>
  PublicKey.findProgramAddressSync([enc.encode("question"), id], programId)[0];
export const fixtureQuestionPda = (fixtureId: bigint | number, programId = RESOLVER_PROGRAM_ID) => questionPda(fixtureQuestionId(fixtureId), programId);

// ---------------------------------------------------------------------------
// Account decoding (Borsh, Anchor layout)
// ---------------------------------------------------------------------------

/** Anchor account discriminator: sha256("account:<Name>")[0..8]. */
export const accountDiscriminator = (name: string) => sha256(enc.encode(`account:${name}`)).slice(0, 8);

class Reader {
  o = 8; // skip discriminator
  constructor(private b: Uint8Array) {}
  private v = () => new DataView(this.b.buffer, this.b.byteOffset, this.b.byteLength);
  u8 = () => this.b[this.o++];
  u16 = () => ((this.o += 2), this.v().getUint16(this.o - 2, true));
  u32 = () => ((this.o += 4), this.v().getUint32(this.o - 4, true));
  u64 = () => ((this.o += 8), this.v().getBigUint64(this.o - 8, true));
  i64 = () => ((this.o += 8), this.v().getBigInt64(this.o - 8, true));
  bytes = (n: number) => ((this.o += n), this.b.slice(this.o - n, this.o));
  key = () => new PublicKey(this.bytes(32));
  str = () => new TextDecoder().decode(this.bytes(this.u32()));
}

export type Vote = { reporter: PublicKey; outcome: bigint };
export type Question = {
  id: Uint8Array;
  creator: PublicKey;
  kind: number;
  fixtureId: bigint;
  notBefore: bigint;
  createdAt: bigint;
  rule: string;
  state: number;
  stateName: StateName | "Unknown";
  round: number;
  votes: Vote[];
  outcome: bigint;
  proposedAt: bigint;
  finalizedAt: bigint;
  disputer: PublicKey;
  bond: bigint;
  bump: number;
};

export type Fixture = {
  fixtureId: bigint;
  league: number;
  season: number;
  home: number;
  away: number;
  kickoff: bigint;
  updatedAt: bigint;
  bump: number;
};

const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * Byte offsets of the fixed-size Question fields, for getProgramAccounts memcmp filters
 * (e.g. every Final fixture question: kind == 0 at KIND, state == 3 at STATE).
 */
export const QUESTION_OFFSETS = { ID: 8, CREATOR: 40, KIND: 72, FIXTURE_ID: 73, NOT_BEFORE: 81, CREATED_AT: 89, STATE: 97, ROUND: 98, OUTCOME: 99 } as const;

export function decodeQuestion(data: Uint8Array): Question {
  if (!sameBytes(data.slice(0, 8), accountDiscriminator("Question"))) throw new Error("not a Question account");
  const r = new Reader(data);
  const id = r.bytes(32);
  const creator = r.key();
  const kind = r.u8();
  const fixtureId = r.u64();
  const notBefore = r.i64();
  const createdAt = r.i64();
  const state = r.u8();
  const round = r.u8();
  const outcome = r.u64();
  const proposedAt = r.i64();
  const finalizedAt = r.i64();
  const disputer = r.key();
  const bond = r.u64();
  const bump = r.u8();
  const votes = Array.from({ length: r.u32() }, () => ({ reporter: r.key(), outcome: r.u64() }));
  const rule = r.str();
  return { id, creator, kind, fixtureId, notBefore, createdAt, rule, state, stateName: stateName(state), round, votes, outcome, proposedAt, finalizedAt, disputer, bond, bump };
}

export type ResolverConfig = {
  admin: PublicKey;
  reporters: PublicKey[];
  quorum: number;
  disputeWindow: bigint;
  disputeBond: bigint;
  treasury: PublicKey;
  questionCount: bigint;
  bump: number;
};

export function decodeConfig(data: Uint8Array): ResolverConfig {
  if (!sameBytes(data.slice(0, 8), accountDiscriminator("ResolverConfig"))) throw new Error("not a ResolverConfig account");
  const r = new Reader(data);
  const admin = r.key();
  const reporters = Array.from({ length: r.u32() }, () => r.key());
  return { admin, reporters, quorum: r.u8(), disputeWindow: r.i64(), disputeBond: r.u64(), treasury: r.key(), questionCount: r.u64(), bump: r.u8() };
}

export function decodeFixture(data: Uint8Array): Fixture {
  if (!sameBytes(data.slice(0, 8), accountDiscriminator("Fixture"))) throw new Error("not a Fixture account");
  const r = new Reader(data);
  return { fixtureId: r.u64(), league: r.u32(), season: r.u16(), home: r.u32(), away: r.u32(), kickoff: r.i64(), updatedAt: r.i64(), bump: r.u8() };
}

// ---------------------------------------------------------------------------
// Reading a final answer (what a third-party market does)
// ---------------------------------------------------------------------------

export type FinalAnswer =
  | { final: false; state: StateName | "Unknown"; question: Question }
  | { final: true; void: boolean; outcome: bigint; readable: string; question: Question };

/** Verify the account is a genuine resolver Question at the expected PDA, then read it. */
export function readQuestionAccount(address: PublicKey, info: AccountInfo<Uint8Array | Buffer>, programId = RESOLVER_PROGRAM_ID): FinalAnswer {
  if (!info.owner.equals(programId)) throw new Error(`owner ${info.owner.toBase58()} is not the resolver program`);
  const question = decodeQuestion(new Uint8Array(info.data));
  if (!questionPda(question.id, programId).equals(address)) throw new Error("account is not at the question PDA for its id");
  if (question.state !== STATE.FINAL) return { final: false, state: question.stateName, question };
  return { final: true, void: question.outcome === VOID, outcome: question.outcome, readable: describeOutcome(question.kind, question.outcome), question };
}

export async function fetchQuestion(connection: Connection, address: PublicKey, programId = RESOLVER_PROGRAM_ID): Promise<FinalAnswer | null> {
  const info = await connection.getAccountInfo(address);
  return info ? readQuestionAccount(address, info, programId) : null;
}

/** Shortcut for a football match: the final score (or VOID) once the fixture question is Final. */
export async function fetchFixtureResult(connection: Connection, fixtureId: bigint | number, programId = RESOLVER_PROGRAM_ID) {
  const answer = await fetchQuestion(connection, fixtureQuestionPda(fixtureId, programId), programId);
  if (!answer || !answer.final) return { final: false as const, state: answer ? answer.state : ("Missing" as const) };
  return { final: true as const, void: answer.void, score: decodeScore(answer.outcome) };
}

export const bs58Id = (id: Uint8Array) => new PublicKey(id).toBase58(); // compact printable id
export const hexId = (id: Uint8Array) => Buffer.from(id).toString("hex");


export * from "./instructions";
