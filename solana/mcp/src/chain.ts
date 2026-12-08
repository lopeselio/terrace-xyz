/**
 * Shared core for the Terrace MCP server on Solana: config, the local agent keypair, the terrace
 * game program (Anchor, from solana/target/idl/terrace.json), the open resolver (via
 * @terrace/resolver-sdk), match names and live scores, and sending with plain-English errors.
 *
 * The agent wallet is a Solana keypair file on this machine (TERRACE_KEYPAIR, default
 * ~/.config/terrace/agent.json, made on first run). Test dollars (tUSD) come from the Terrace app's
 * onboarding endpoint, and every stake is capped by TERRACE_MAX_STAKE.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import bundledIdl from "../idl/terrace.json" with { type: "json" };
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { AnchorProvider, BN, Program, Wallet, type Idl } from "@coral-xyz/anchor";
import { ASSOCIATED_TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import {
  Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, SystemProgram, Transaction, type TransactionInstruction,
} from "@solana/web3.js";
import { accountDiscriminator, configPda, decodeConfig, decodeQuestion, fixtureQuestionPda, type Question, type ResolverConfig } from "@terrace/resolver-sdk";

export { BN, ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID, SystemProgram, PublicKey, LAMPORTS_PER_SOL };

const env = process.env;
// Repo checkout: ../../ is solana/. Published package: there is no deployments file, the defaults apply.
export const SOLANA_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// ---------------------------------------------------------------- config

function deployment(): Record<string, string> {
  try {
    return JSON.parse(readFileSync(env.TERRACE_DEPLOYMENT ?? join(SOLANA_DIR, "deployments", "devnet.json"), "utf8"));
  } catch {
    return {};
  }
}
const dep = deployment();

export const RPC_URL = env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
export const APP_URL = (env.TERRACE_APP_URL || "https://solana.terrace.social").replace(/\/$/, "");
export const COMPILER_URL = env.TERRACE_COMPILER_URL || "https://solana.terrace.social/api/compile-take";
export const MAX_STAKE = Number(env.TERRACE_MAX_STAKE ?? 25);
export const TERRACE_ID = new PublicKey(env.TERRACE_PROGRAM_ID || dep.terraceProgram || dep.terrace || "G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7");
export const RESOLVER_ID = new PublicKey(env.RESOLVER_PROGRAM_ID || dep.resolverProgram || dep.terrace_resolver || "Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja");
export const CLUSTER = /devnet/.test(RPC_URL) ? "devnet" : /mainnet/.test(RPC_URL) ? "mainnet-beta" : "custom";

export const connection = new Connection(RPC_URL, "confirmed");

// ---------------------------------------------------------------- agent keypair

export const KEYPAIR_PATH = env.TERRACE_KEYPAIR || join(homedir(), ".config", "terrace", "agent.json");
export let createdKeypair = false;

function loadAgent(): Keypair {
  if (existsSync(KEYPAIR_PATH)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(KEYPAIR_PATH, "utf8"))));
  mkdirSync(dirname(KEYPAIR_PATH), { recursive: true, mode: 0o700 });
  const k = Keypair.generate();
  writeFileSync(KEYPAIR_PATH, JSON.stringify(Array.from(k.secretKey)), { mode: 0o600 });
  createdKeypair = true;
  return k;
}

export const agent = loadAgent();
export const me = agent.publicKey;

// ---------------------------------------------------------------- programs and PDAs

// The IDL ships inside the package (bundled at build); TERRACE_IDL overrides it for a local program build.
const idl = (env.TERRACE_IDL ? JSON.parse(readFileSync(env.TERRACE_IDL, "utf8")) : structuredClone(bundledIdl)) as Idl & { address: string };
idl.address = TERRACE_ID.toBase58();
// No generated IDL types in this package: account and method names are checked at runtime.
export const program = new Program(idl, new AnchorProvider(connection, new Wallet(agent), { commitment: "confirmed" })) as any;

const enc = new TextEncoder();
const u64 = (n: bigint | number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
};
const pda = (...seeds: (Uint8Array | Buffer)[]) => PublicKey.findProgramAddressSync(seeds, TERRACE_ID)[0];

export const P = {
  game: () => pda(enc.encode("game")),
  usdMint: () => pda(enc.encode("usd_mint")),
  market: (id: bigint | number) => pda(enc.encode("market"), u64(id)),
  position: (market: PublicKey, user: PublicKey) => pda(enc.encode("pos"), market.toBytes(), user.toBytes()),
  duel: (id: bigint | number) => pda(enc.encode("duel"), u64(id)),
};
export const ata = (owner: PublicKey, mint = P.usdMint()) => getAssociatedTokenAddressSync(mint, owner, true);

/** Byte offsets for memcmp filters (fixed fields come first in each account). */
export const OFFSETS = {
  market: { CREATOR: 16, FIXTURE_ID: 80, KIND: 88 },
  position: { USER: 40 },
  duel: { CHALLENGER: 16, OPPONENT: 48, MARKET: 80 },
} as const;
export const memcmp = (offset: number, bytes: Uint8Array | number[]) => ({ memcmp: { offset, bytes: base58(Uint8Array.from(bytes)) } });
const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = "";
  while (n > 0n) {
    out = ALPHABET[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = "1" + out;
  }
  return out;
}
export const u64Bytes = (n: bigint | number) => Uint8Array.from(u64(n));
export const discFilter = (name: string) => ({ memcmp: { offset: 0, bytes: base58(accountDiscriminator(name)) } });

export const toNum = (x: { toString(): string } | number | bigint) => Number(x.toString());
export const toBig = (x: { toString(): string } | number | bigint) => BigInt(x.toString());

export type GameConfig = { usdMint: PublicKey; marketCount: BN; duelCount: BN };
export async function gameConfig(): Promise<GameConfig> {
  const g = await program.account.gameConfig.fetchNullable(P.game());
  if (!g) throw new Error(`Terrace isn't set up on this cluster yet (no game config for program ${TERRACE_ID.toBase58()} on ${RPC_URL}).`);
  return g as GameConfig;
}

export async function resolverConfig(): Promise<ResolverConfig> {
  const info = await connection.getAccountInfo(configPda(RESOLVER_ID));
  if (!info) throw new Error(`The resolver isn't set up on this cluster yet (no config for program ${RESOLVER_ID.toBase58()}).`);
  return decodeConfig(new Uint8Array(info.data));
}

export async function questionsAt(addresses: PublicKey[]): Promise<Map<string, Question>> {
  const out = new Map<string, Question>();
  const uniq = [...new Map(addresses.map((a) => [a.toBase58(), a])).values()];
  for (let i = 0; i < uniq.length; i += 100) {
    const infos = await connection.getMultipleAccountsInfo(uniq.slice(i, i + 100));
    infos.forEach((info, j) => {
      if (info && info.owner.equals(RESOLVER_ID)) out.set(uniq[i + j].toBase58(), decodeQuestion(new Uint8Array(info.data)));
    });
  }
  return out;
}

export async function questionAt(address: PublicKey): Promise<Question | null> {
  return (await questionsAt([address])).get(address.toBase58()) ?? null;
}

export const fixtureQuestion = (fixtureId: bigint | number) => fixtureQuestionPda(fixtureId, RESOLVER_ID);

// ---------------------------------------------------------------- money

export const dollars = (raw: bigint | number | { toString(): string }) => `$${(Number(raw.toString()) / 1e6).toFixed(2)}`;
export const sol = (lamports: bigint | number) => `${(Number(lamports) / LAMPORTS_PER_SOL).toFixed(3)} SOL`;

export async function usdBalance(owner = me): Promise<bigint> {
  try {
    return BigInt((await connection.getTokenAccountBalance(ata(owner))).value.amount);
  } catch {
    return 0n;
  }
}

export function checkStake(amount: number): bigint {
  if (!(amount >= 0.1)) throw new Error("The minimum stake is $0.10.");
  if (amount > MAX_STAKE) throw new Error(`This agent is capped at $${MAX_STAKE} a bet (TERRACE_MAX_STAKE).`);
  return BigInt(Math.round(amount * 1e6));
}

const SOL_LOW = 0.02 * LAMPORTS_PER_SOL;

/** Ask the Terrace app to fund this agent (POST /api/onboard {address}). Returns a plain status line. */
export async function onboard(): Promise<string> {
  try {
    const res = await fetch(`${APP_URL}/api/onboard`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ address: me.toBase58(), owner: me.toBase58() }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    return res.ok ? "ok" : `${APP_URL}/api/onboard answered ${res.status}${body.error ? ` (${body.error})` : ""}`;
  } catch (e) {
    return `${APP_URL}/api/onboard is not reachable (${(e as Error).message})`;
  }
}

/** Make sure the agent can pay `stake` in tUSD plus fees; asks onboarding (and the devnet faucet for SOL) when short. */
export async function ensureFunds(stake = 0n, solNeeded = 0) {
  let [lamports, usd] = await Promise.all([connection.getBalance(me), usdBalance()]);
  const solWant = SOL_LOW + solNeeded;
  let onboardStatus = "";
  if (usd < stake || lamports < solWant) {
    onboardStatus = await onboard();
    [lamports, usd] = await Promise.all([connection.getBalance(me), usdBalance()]);
  }
  if (lamports < solWant && CLUSTER !== "mainnet-beta") {
    try {
      const sig = await connection.requestAirdrop(me, LAMPORTS_PER_SOL);
      await connection.confirmTransaction(sig, "confirmed");
      lamports = await connection.getBalance(me);
    } catch {}
  }
  if (lamports < solWant) {
    throw new Error(
      `This agent has ${sol(lamports)} for fees and needs about ${sol(solWant)}. ` +
        `${onboardStatus && onboardStatus !== "ok" ? `Terrace onboarding failed: ${onboardStatus}. ` : ""}` +
        `Send some devnet SOL to ${me.toBase58()} (e.g. https://faucet.solana.com).`,
    );
  }
  if (usd < stake) {
    throw new Error(
      `Not enough test dollars for a ${dollars(stake)} stake (this agent has ${dollars(usd)}). ` +
        (onboardStatus && onboardStatus !== "ok" ? `Terrace onboarding failed: ${onboardStatus}.` : "Try a smaller stake or collect winnings first."),
    );
  }
}

// ---------------------------------------------------------------- sending

const PLAIN: Record<string, string> = {
  Closed: "Too late: betting on that has closed.",
  NotYet: "No final result yet: the resolver settles it after full time (and its dispute window).",
  Unauthorized: "Not allowed: that challenge is for someone else, or it's your own.",
  AlreadyClaimed: "Already collected.",
  BadParams: "Terrace turned that down (bad input, or it's no longer open).",
  WrongQuestion: "That market and question don't match.",
  TooLong: "That text is too long.",
  FaucetCap: "This agent has had its share of test dollars.",
  NotProposed: "The resolver has no proposed answer on that question right now.",
  WindowClosed: "Too late: the dispute window has closed.",
  WindowOpen: "The dispute window is still open, so it can't be finalized yet.",
  NotVoting: "That question isn't taking votes.",
  TooEarly: "Too early: the question can't be answered before its match.",
  RuleTooLong: "That rule is too long (600 bytes at most).",
  NotReporter: "Only the resolver's reporters can vote.",
};

export function plainError(e: unknown): Error {
  const err = e as { message?: string; logs?: string[]; transactionLogs?: string[] };
  const logs = err.logs ?? err.transactionLogs ?? [];
  const text = [err.message ?? String(e), ...logs].join("\n");
  const code = text.match(/Error Code: (\w+)/)?.[1];
  if (code && PLAIN[code]) return new Error(PLAIN[code]);
  if (/insufficient funds/i.test(text) || /custom program error: 0x1\b/.test(text)) return new Error("Not enough test dollars for that.");
  if (/no record of a prior credit/i.test(text)) return new Error(`This agent has no SOL for fees yet: send devnet SOL to ${me.toBase58()}.`);
  if (/already in use/i.test(text)) return new Error("Someone got there first (account already in use). Try again.");
  if (code) return new Error(code);
  return new Error((err.message ?? String(e)).split("\n")[0]);
}

/** Sign with the agent and send; waits for confirmation. Returns the signature. */
export async function send(ixs: TransactionInstruction[], extraSigners: Keypair[] = []): Promise<string> {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = me;
  try {
    return await sendAndConfirmTransaction(connection, tx, [agent, ...extraSigners], { commitment: "confirmed" });
  } catch (e) {
    throw plainError(e);
  }
}

export const explorer = (kind: "tx" | "address", id: string) =>
  CLUSTER === "custom" ? undefined : `https://explorer.solana.com/${kind}/${id}?cluster=${CLUSTER}`;
export const challengeLink = (id: bigint | number | string) => `${APP_URL}/c/${id}`;

/** "12", "#12" or ".../c/12" → 12n. */
export function challengeId(ref: string): bigint {
  const m = ref.trim().match(/(?:\/c\/|#)?(\d+)\/?\s*$/);
  if (!m) throw new Error(`"${ref}" isn't a Terrace challenge link or number.`);
  return BigInt(m[1]);
}

export const nowS = () => Math.floor(Date.now() / 1000);
/** Chain time (validators can drift from the wall clock, and the programs check this one). */
export async function chainNow(): Promise<number> {
  try {
    return (await connection.getBlockTime(await connection.getSlot())) ?? nowS();
  } catch {
    return nowS();
  }
}
export const when = (unix: number | bigint) => new Date(Number(unix) * 1000).toUTCString().replace(":00 GMT", " UTC");

// ---------------------------------------------------------------- match names and live scores

export type MatchInfo = { id: number; home: string; away: string; status?: string; elapsed?: number | null; goals?: { home: number | null; away: number | null } };
type ApiMatch = { id: number; status?: string; elapsed?: number | null; home: { name: string }; away: { name: string }; goals?: { home: number | null; away: number | null } };
type ApiFootball = { fixture: { id: number; status: { short: string; elapsed: number | null } }; teams: { home: { name: string }; away: { name: string } }; goals: { home: number | null; away: number | null } };

let infoCache: { at: number; map: Map<number, MatchInfo> } | null = null;

/** Team names and live state for fixture ids: the app's /api/matches first, then API-Football if API_FOOTBALL_KEY is set. Best effort. */
export async function matchInfo(ids: number[]): Promise<Map<number, MatchInfo>> {
  if (!infoCache || Date.now() - infoCache.at > 60_000) {
    const map = new Map<number, MatchInfo>();
    try {
      const res = await fetch(`${APP_URL}/api/matches`, { signal: AbortSignal.timeout(6000) });
      if (res.ok) for (const m of (await res.json()) as ApiMatch[]) map.set(Number(m.id), { id: Number(m.id), home: m.home.name, away: m.away.name, status: m.status, elapsed: m.elapsed, goals: m.goals });
    } catch {}
    infoCache = { at: Date.now(), map };
  }
  const map = infoCache.map;
  const missing = [...new Set(ids)].filter((id) => !map.has(id));
  if (missing.length && env.API_FOOTBALL_KEY) {
    for (let i = 0; i < missing.length; i += 20) {
      try {
        const res = await fetch(`${env.API_FOOTBALL_URL ?? "https://v3.football.api-sports.io"}/fixtures?ids=${missing.slice(i, i + 20).join("-")}`, {
          headers: { "x-apisports-key": env.API_FOOTBALL_KEY },
          signal: AbortSignal.timeout(10_000),
        });
        const body = (await res.json()) as { response?: ApiFootball[] };
        for (const f of body.response ?? [])
          map.set(f.fixture.id, { id: f.fixture.id, home: f.teams.home.name, away: f.teams.away.name, status: f.fixture.status.short, elapsed: f.fixture.status.elapsed, goals: f.goals });
      } catch {}
    }
  }
  return map;
}

export async function fixtureName(id: number | bigint): Promise<string> {
  const m = (await matchInfo([Number(id)])).get(Number(id));
  return m ? `${m.home} v ${m.away}` : `match ${id}`;
}

// ---------------------------------------------------------------- the take compiler

export type Compiled = { rule: string; reading: string; closeTime: number; byData: boolean };
const compiled = new Map<string, { at: number; c: Compiled }>();

/**
 * Plain words → the rule the resolver settles by. A data rule (JSON) is evaluated by every reporter
 * from match data; anything else is stored as text and answered by the resolver's AI judge after
 * full time. Cached for 15 minutes so a confirmed call uses exactly the rule the user was shown.
 */
export async function compileTake(text: string, fixtureId: number, kickoff: number): Promise<Compiled> {
  const key = `${fixtureId}|${text.trim().toLowerCase()}`;
  const hit = compiled.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.c;
  let out: { spec?: string; reading?: string; closeTime?: number; error?: string } = {};
  try {
    const res = await fetch(COMPILER_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, fixtureId }), signal: AbortSignal.timeout(45_000) });
    out = (await res.json().catch(() => ({}))) as typeof out;
  } catch {}
  const closeTime = Math.min(out.closeTime ?? kickoff, kickoff);
  const c: Compiled = out.spec
    ? { rule: out.spec, reading: out.reading ?? text, closeTime, byData: true }
    : { rule: text.trim(), reading: `YES if, after full time, "${text.trim()}" is true (the resolver's AI judge decides from the match report)`, closeTime, byData: false };
  if (Buffer.byteLength(c.rule) > 600) throw new Error("That take's rule comes out over 600 bytes: say it more simply.");
  compiled.set(key, { at: Date.now(), c });
  return c;
}
