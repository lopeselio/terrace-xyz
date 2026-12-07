/**
 * Pure helpers for the Terrace Resolver, written for the CRE wasm runtime (no Buffer, no web3.js).
 * They mirror solana/sdk/src/index.ts; resolver.test.ts checks them against the SDK.
 */
import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha256";

export const KIND_FIXTURE = 0;
export const STATE = { OPEN: 0, PROPOSED: 1, DISPUTED: 2, FINAL: 3 } as const;
export const STATE_NAMES = ["Open", "Proposed", "Disputed", "Final"] as const;

/** Fixed byte offsets in a Question account (after the 8-byte discriminator), for memcmp filters. */
export const QUESTION_OFFSETS = { KIND: 72, STATE: 97 } as const;

export const VOID = 0xffff_ffff_ffff_ffffn;
const SCORE_FLAG = 1n << 32n;

/** Fixture outcome: 1<<32 | home<<8 | away, the 90-minute score. */
export function encodeScore(home: number, away: number): bigint {
  if (!Number.isInteger(home) || !Number.isInteger(away) || home < 0 || away < 0 || home > 255 || away > 255) {
    throw new Error(`bad score ${home}-${away}`);
  }
  return SCORE_FLAG | (BigInt(home) << 8n) | BigInt(away);
}

export function describeOutcome(outcome: bigint): string {
  if (outcome === VOID) return "VOID";
  if ((outcome & SCORE_FLAG) === 0n) return `?${outcome}`;
  return `${(outcome >> 8n) & 0xffn}-${outcome & 0xffn}`;
}

const enc = new TextEncoder();

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function u64le(n: bigint | number): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n), true);
  return b;
}

/** Fixture question id: "fx" ++ fixture_id u64 LE ++ 22 zero bytes. */
export function fixtureQuestionId(fixtureId: bigint | number): Uint8Array {
  const id = new Uint8Array(32);
  id.set(enc.encode("fx"), 0);
  id.set(u64le(fixtureId), 2);
  return id;
}

const isOnCurve = (point: Uint8Array): boolean => {
  try {
    ed25519.ExtendedPoint.fromHex(point);
    return true;
  } catch {
    return false;
  }
};

/** Solana findProgramAddress: highest bump whose sha256 lands off the ed25519 curve. */
export function findPda(seeds: Uint8Array[], programId: Uint8Array): Uint8Array {
  const marker = enc.encode("ProgramDerivedAddress");
  for (let bump = 255; bump >= 0; bump--) {
    const candidate = sha256(concat(...seeds, Uint8Array.of(bump), programId, marker));
    if (!isOnCurve(candidate)) return candidate;
  }
  throw new Error("no viable PDA bump");
}

export const configPda = (resolver: Uint8Array) => findPda([enc.encode("config")], resolver);
export const questionPda = (id: Uint8Array, resolver: Uint8Array) => findPda([enc.encode("question"), id], resolver);
export const fixtureQuestionPda = (fixtureId: bigint | number, resolver: Uint8Array) =>
  questionPda(fixtureQuestionId(fixtureId), resolver);

/** The Keystone Forwarder's per-receiver signer: PDA ["forwarder", state, receiver] of the forwarder program. */
export const forwarderAuthorityPda = (forwarderState: Uint8Array, receiver: Uint8Array, forwarderProgram: Uint8Array) =>
  findPda([enc.encode("forwarder"), forwarderState, receiver], forwarderProgram);

// ---------------------------------------------------------------------------
// API-Football results
// ---------------------------------------------------------------------------

type Goals = { home: number | null; away: number | null };
export type ApiFixture = {
  fixture: { id: number; status: { short: string } };
  goals: Goals;
  score?: { fulltime?: Goals };
};

const FINISHED = new Set(["FT", "AET", "PEN"]);
/*
 * Only statuses that can't turn into a result (same policy as the Monad oracle). Postponed (PST)
 * and abandoned (ABD) matches wait: API-Football marks a match PST when kickoff moves on the day,
 * and it can still be played.
 */
const CALLED_OFF = new Set(["CANC", "AWD", "WO"]);

/**
 * One compact, sorted line per match so every node's answer is byte-identical for consensus:
 * "id:FINAL:h:a", "id:VOID" or "id:PENDING". The score is the 90-minute one: for AET/PEN,
 * `goals` includes extra time, `score.fulltime` does not.
 */
export function summarize(fixtures: ApiFixture[]): string {
  return fixtures
    .map((f) => {
      const status = f.fixture.status.short;
      const ninety = status === "FT" ? f.goals : (f.score?.fulltime ?? f.goals);
      if (FINISHED.has(status) && ninety.home !== null && ninety.away !== null) {
        return `${f.fixture.id}:FINAL:${ninety.home}:${ninety.away}`;
      }
      return `${f.fixture.id}:${CALLED_OFF.has(status) ? "VOID" : "PENDING"}`;
    })
    .sort()
    .join(",");
}

/** Parse summarize() output into fixture id -> outcome (finished or called off only). */
export function outcomes(agreed: string): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const entry of agreed ? agreed.split(",") : []) {
    const [id, state, h, a] = entry.split(":");
    if (state === "FINAL") out.set(id, encodeScore(Number(h), Number(a)));
    else if (state === "VOID") out.set(id, VOID);
  }
  return out;
}
