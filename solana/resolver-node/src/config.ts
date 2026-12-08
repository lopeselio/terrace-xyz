/**
 * Environment, keys and the Solana connection for the resolver node. Never logs secrets.
 *
 *   SOLANA_RPC_URL     devnet RPC (default https://api.devnet.solana.com)
 *   REPORTER_KEYS      comma list of base58 secret keys or keypair file paths. N keys = N reporters
 *                      in one process (a simulated quorum). Production: one key per operator.
 *   API_FOOTBALL_KEY   API-Football v3 key
 *   AI_PROVIDER        anthropic (default) | gemini; AI_MODEL (default claude-sonnet-5-5)
 *   ANTHROPIC_API_KEY / GEMINI_API_KEY
 *   REVEAL_SECRET_KEY  X25519 secret (hex) that opens sealed bets and picks
 *   REVEAL_AUTHORITY   which key signs `reveal` (index into REPORTER_KEYS, default 0)
 *   CRE_GRACE_HOURS    match results: only the first reporter votes until this long after kickoff, so the
 *                      Chainlink CRE workflow casts the other vote of the quorum (default 0: off)
 */
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import type { Judge } from "./ai";

export const ROOT = join(import.meta.dir, "..");
export const SOLANA_DIR = join(ROOT, "..");

// Bun loads .env from the cwd; load ours explicitly so `bun run` from anywhere works.
const envPath = join(ROOT, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_0-9]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}
const env = process.env;

export function loadKeypair(spec: string, base = ROOT): Keypair {
  const s = spec.trim();
  if (s.startsWith("[")) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(s)));
  const path = isAbsolute(s) ? s : join(base, s);
  if (s.endsWith(".json") || existsSync(path)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8"))));
  return Keypair.fromSecretKey(bs58.decode(s));
}

export const RPC_URL = env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
export const connection = new Connection(RPC_URL, "confirmed");

export const reporters: Keypair[] = (env.REPORTER_KEYS ?? "").split(",").filter((s) => s.trim()).map((s) => loadKeypair(s));
export const revealAuthority: Keypair | undefined = reporters[Number(env.REVEAL_AUTHORITY ?? 0)];

export const API_FOOTBALL_KEY = env.API_FOOTBALL_KEY ?? "";
export const API_FOOTBALL_URL = env.API_FOOTBALL_URL ?? "https://v3.football.api-sports.io";

const provider = (env.AI_PROVIDER ?? (env.ANTHROPIC_API_KEY ? "anthropic" : "gemini")) as Judge["provider"];
export const judge: Judge | null = (() => {
  const apiKey = provider === "anthropic" ? env.ANTHROPIC_API_KEY : env.GEMINI_API_KEY;
  if (!apiKey) return null;
  return { provider, apiKey, model: env.AI_MODEL ?? (provider === "anthropic" ? "claude-sonnet-5-5" : "gemini-2.5-flash") };
})();

export const REVEAL_SECRET_KEY: Uint8Array | null = env.REVEAL_SECRET_KEY
  ? Uint8Array.from(Buffer.from(env.REVEAL_SECRET_KEY.replace(/^0x/, ""), "hex"))
  : null;

/** Same leagues the Monad settlement workflow scheduled (monad/cre/settlement/config.*.json). */
export const LEAGUES: { id: number; season: number }[] = [39, 140, 135, 78, 61, 88, 94, 179, 203, 40, 2, 3, 848, 17, 307, 253, 71, 128, 262].map((id) => ({
  id,
  season: Number(env.SEASON ?? 2026),
}));
export const DAYS_AHEAD = Number(env.DAYS_AHEAD ?? 3);
export const MAX_NEW_FIXTURES = Number(env.MAX_NEW_FIXTURES ?? 40);
/** Also open the three standard markets (1X2, over 2.5, BTTS) for each new fixture, once the game is live. */
export const CREATE_STANDARD_MARKETS = (env.CREATE_STANDARD_MARKETS ?? "1") !== "0";
/** Postponed / abandoned matches with no result this long after kickoff are voided (as the Monad oracle did). */
export const VOID_AFTER_S = Number(env.VOID_AFTER_HOURS ?? 72) * 3600;
export const CRE_GRACE_S = Number(env.CRE_GRACE_HOURS ?? 0) * 3600;

function deployments(): Record<string, string> {
  const p = join(SOLANA_DIR, "deployments", "devnet.json");
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return {};
  }
}
const dep = deployments();
export const RESOLVER_ID = new PublicKey(env.RESOLVER_PROGRAM_ID ?? dep.terrace_resolver ?? dep.resolver ?? "Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja");
export const TERRACE_ID = new PublicKey(env.TERRACE_PROGRAM_ID ?? dep.terrace ?? "G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7");

export const stamp = () => new Date().toISOString().slice(11, 19);
export const log = (job: string, ...a: unknown[]) => console.log(stamp(), job.padEnd(9), ...a);
export const short = (k: PublicKey | string) => {
  const s = typeof k === "string" ? k : k.toBase58();
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
};
