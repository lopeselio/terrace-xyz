/**
 * The terrace game program through Anchor, from the IDL in solana/target/idl/terrace.json.
 * Missing IDL = the game jobs skip (the resolver jobs don't need it).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AnchorProvider, BorshCoder, EventParser, Program, Wallet, type Idl } from "@coral-xyz/anchor";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Keypair, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { connection, SOLANA_DIR, TERRACE_ID } from "./config";

const IDL_PATH = join(SOLANA_DIR, "target", "idl", "terrace.json");

let idl: Idl | null = null;
export function terraceIdl(): Idl | null {
  if (idl) return idl;
  if (!existsSync(IDL_PATH)) return null;
  idl = JSON.parse(readFileSync(IDL_PATH, "utf8")) as Idl;
  (idl as { address: string }).address = TERRACE_ID.toBase58();
  return idl;
}

import type { Terrace } from "../../target/types/terrace";
export type AnyProgram = Program<Terrace>;

const programs = new Map<string, AnyProgram>();
/** A Program bound to `signer` as the provider wallet (or a throwaway one for reads). */
export function terrace(signer?: Keypair): AnyProgram | null {
  const i = terraceIdl();
  if (!i) return null;
  const k = signer ?? Keypair.generate();
  const key = signer ? k.publicKey.toBase58() : "read";
  if (!programs.has(key)) programs.set(key, new Program(i as Terrace, new AnchorProvider(connection, new Wallet(k), { commitment: "confirmed" })));
  return programs.get(key)!;
}

const enc = new TextEncoder();
const u64 = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const u32 = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
};
const u16 = (n: number) => {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
};
const pda = (...seeds: (Uint8Array | Buffer)[]) => PublicKey.findProgramAddressSync(seeds, TERRACE_ID)[0];

export const P = {
  game: () => pda(enc.encode("game")),
  mintAuth: () => pda(enc.encode("mint_auth")),
  usdMint: () => pda(enc.encode("usd_mint")),
  claim: (user: PublicKey) => pda(enc.encode("claim"), user.toBytes()),
  market: (id: bigint | number) => pda(enc.encode("market"), u64(id)),
  position: (market: PublicKey, user: PublicKey) => pda(enc.encode("pos"), market.toBytes(), user.toBytes()),
  duel: (id: bigint | number) => pda(enc.encode("duel"), u64(id)),
  parlay: (id: bigint | number) => pda(enc.encode("parlay"), u64(id)),
  pot: (week: number) => pda(enc.encode("pot"), u32(week)),
  league: (id: bigint | number) => pda(enc.encode("league"), u64(id)),
  member: (league: PublicKey, user: PublicKey) => pda(enc.encode("member"), league.toBytes(), user.toBytes()),
  gameweek: (league: PublicKey, gw: number) => pda(enc.encode("gw"), league.toBytes(), u16(gw)),
  picks: (league: PublicKey, gw: number, user: PublicKey) => pda(enc.encode("picks"), league.toBytes(), u16(gw), user.toBytes()),
  shield: (parlay: PublicKey) => pda(enc.encode("shield"), parlay.toBytes()),
};

export const ata = (owner: PublicKey, mint = P.usdMint()) => getAssociatedTokenAddressSync(mint, owner, true);

/** Byte offsets for memcmp filters on Market (fixed fields come first). */
export const MARKET_OFFSETS = { ID: 8, CREATOR: 16, QUESTION: 48, FIXTURE_ID: 80, KIND: 88, CLOSES_AT: 90, SEALED: 98 } as const;
export const POSITION_OFFSETS = { MARKET: 8, USER: 40 } as const;

export const memcmp = (offset: number, bytes: Uint8Array | Buffer | number[]) => ({ memcmp: { offset, bytes: bs58.encode(Uint8Array.from(bytes)) } });
export const u64Bytes = u64;

export const toNum = (x: { toString(): string } | number | bigint) => Number(x.toString());
export const toBig = (x: { toString(): string } | number | bigint) => BigInt(x.toString());

/**
 * Anchor events emitted by transactions that touched `address`, newest first.
 * Used for sealed-bet / sealed-pick ciphertexts, which only live in events.
 */
export async function eventsFor(address: PublicKey, names: string[], limit = 200): Promise<{ name: string; data: Record<string, unknown>; slot: number }[]> {
  const i = terraceIdl();
  if (!i) return [];
  const parser = new EventParser(TERRACE_ID, new BorshCoder(i));
  const sigs = await connection.getSignaturesForAddress(address, { limit });
  const out: { name: string; data: Record<string, unknown>; slot: number }[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await connection.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    const logs = tx?.meta?.logMessages;
    if (!logs) continue;
    for (const e of parser.parseLogs(logs)) {
      const name = e.name.charAt(0).toUpperCase() + e.name.slice(1);
      if (names.includes(name) || names.includes(e.name)) out.push({ name, data: e.data as Record<string, unknown>, slot: s.slot });
    }
  }
  return out;
}

export async function ix(builder: { instruction(): Promise<TransactionInstruction> }) {
  return builder.instruction();
}

export async function gameConfig() {
  const p = terrace();
  if (!p) return null;
  return (await p.account.gameConfig.fetchNullable(P.game())) as null | {
    admin: PublicKey; minter: PublicKey; revealAuthority: PublicKey; usdMint: PublicKey; marketCount: { toString(): string };
  };
}
