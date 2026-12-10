import { PublicKey } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { RESOLVER_PROGRAM_ID, TERRACE_PROGRAM_ID } from "./config";

/* PDAs, ids and outcome encoding for both programs (seeds from solana/SPEC.md). */

const enc = new TextEncoder();
const le = (n: bigint | number, bytes: number) => {
  const b = new Uint8Array(bytes);
  let v = BigInt(n);
  for (let i = 0; i < bytes; i++) (b[i] = Number(v & 0xffn)), (v >>= 8n);
  return b;
};
export const u64le = (n: bigint | number) => le(n, 8);
export const u32le = (n: bigint | number) => le(n, 4);
export const u16le = (n: bigint | number) => le(n, 2);
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
};
const pda = (program: PublicKey, ...seeds: (string | Uint8Array | PublicKey)[]) =>
  PublicKey.findProgramAddressSync(seeds.map((s) => (typeof s === "string" ? enc.encode(s) : s instanceof PublicKey ? s.toBytes() : s)), program)[0];

// ---- resolver ----
export const resolverConfigPda = () => pda(RESOLVER_PROGRAM_ID, "config");
export const fixturePda = (fixtureId: bigint | number) => pda(RESOLVER_PROGRAM_ID, "fixture", u64le(fixtureId));
export const questionPda = (id: Uint8Array) => pda(RESOLVER_PROGRAM_ID, "question", id);

/** Fixture result question id: "fx" ++ fixture_id u64 LE ++ zeros. */
export function fixtureQuestionId(fixtureId: bigint | number) {
  const id = new Uint8Array(32);
  id.set(enc.encode("fx"), 0);
  id.set(u64le(fixtureId), 2);
  return id;
}
export const fixtureQuestionPda = (fixtureId: bigint | number) => questionPda(fixtureQuestionId(fixtureId));
/** Binary (take) question id: sha256(creator ++ nonce u64 LE ++ rule). */
export const binaryQuestionId = (creator: PublicKey, nonce: bigint | number, rule: string) => sha256(concat(creator.toBytes(), u64le(nonce), enc.encode(rule)));

export const Q_KIND = { FIXTURE: 0, BINARY: 1, NUMERIC: 2 } as const;
export const Q_STATE = { OPEN: 0, PROPOSED: 1, DISPUTED: 2, FINAL: 3 } as const;
export const Q_STATE_NAME = ["Open", "Proposed", "Disputed", "Final"] as const;
export const VOID = 0xffff_ffff_ffff_ffffn;
const TAG = 1n << 32n;
export function decodeScore(outcome: bigint): { home: number; away: number } | null {
  if (outcome === VOID || (outcome & TAG) === 0n || outcome >> 33n !== 0n) return null;
  return { home: Number((outcome >> 8n) & 0xffn), away: Number(outcome & 0xffn) };
}

// ---- terrace ----
export const gamePda = () => pda(TERRACE_PROGRAM_ID, "game");
export const mintAuthPda = () => pda(TERRACE_PROGRAM_ID, "mint_auth");
/** tUSD mint (6 dp) is a PDA of the game program. */
export const usdMintPda = () => pda(TERRACE_PROGRAM_ID, "usd_mint");
export const claimPda = (user: PublicKey) => pda(TERRACE_PROGRAM_ID, "claim", user);
export const marketPda = (id: bigint | number) => pda(TERRACE_PROGRAM_ID, "market", u64le(id));
export const positionPda = (market: PublicKey, user: PublicKey) => pda(TERRACE_PROGRAM_ID, "pos", market, user);
export const duelPda = (id: bigint | number) => pda(TERRACE_PROGRAM_ID, "duel", u64le(id));
export const parlayPda = (id: bigint | number) => pda(TERRACE_PROGRAM_ID, "parlay", u64le(id));
export const potPda = (week: number) => pda(TERRACE_PROGRAM_ID, "pot", u32le(week));
export const leaguePda = (id: bigint | number) => pda(TERRACE_PROGRAM_ID, "league", u64le(id));
export const memberPda = (league: PublicKey, user: PublicKey) => pda(TERRACE_PROGRAM_ID, "member", league, user);
export const gameweekPda = (league: PublicKey, gw: number) => pda(TERRACE_PROGRAM_ID, "gw", league, u16le(gw));
export const picksPda = (league: PublicKey, gw: number, user: PublicKey) => pda(TERRACE_PROGRAM_ID, "picks", league, u16le(gw), user);
/** A member's once-a-season chips in a league (Joker, Late Switch). */
export const chipsPda = (league: PublicKey, user: PublicKey) => pda(TERRACE_PROGRAM_ID, "chips", league, user);
/** Marks a shielded acca; a fan's Shield allowance. */
export const shieldPda = (parlay: PublicKey) => pda(TERRACE_PROGRAM_ID, "shield", parlay);
export const shieldPassPda = (user: PublicKey) => pda(TERRACE_PROGRAM_ID, "shields", user);
export const proposalPda = (league: PublicKey, n: number) => pda(TERRACE_PROGRAM_ID, "prop", league, u32le(n));
export const ballotPda = (proposal: PublicKey, user: PublicKey) => pda(TERRACE_PROGRAM_ID, "pvote", proposal, user);

/** Token account of any owner (PDAs included) for the tUSD mint. */
export const ata = (mint: PublicKey, owner: PublicKey) => getAssociatedTokenAddressSync(mint, owner, true);

/** Market kinds on chain. */
export const M_KIND = { TAKE: 0, RESULT: 1, OVER25: 2, BTTS: 3 } as const;

/** Parlay week: unix / 604800. */
export const weekOf = (unix: number) => Math.floor(unix / 604_800);
