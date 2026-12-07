/**
 * Shared plumbing for the Solana agents: env, keys, the terrace program, tUSD top-ups, AI text.
 * The program client, PDAs and API-Football reader are reused from ../resolver-node.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Our .env first, so nothing from the resolver node's .env leaks in for keys we set.
const envPath = join(import.meta.dir, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_0-9]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim();
  }
}
process.env.REPORTER_KEYS ??= ""; // agents are not reporters, and never hold the reveal key
process.env.REVEAL_SECRET_KEY ??= "";

const { BN } = await import("@coral-xyz/anchor");
const { TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID } = await import("@solana/spl-token");
const { LAMPORTS_PER_SOL, SystemProgram } = await import("@solana/web3.js");
const cfg = await import("../resolver-node/src/config");
const chain = await import("../resolver-node/src/chain");
const tr = await import("../resolver-node/src/terrace");
const football = await import("../resolver-node/src/football");

import type { Keypair, PublicKey, TransactionInstruction } from "@solana/web3.js";

export const { connection, loadKeypair, RESOLVER_ID } = cfg;
export const { send, shortErr, nowS } = chain;
export const { P, ata, terrace, gameConfig, memcmp, MARKET_OFFSETS, POSITION_OFFSETS, toBig, toNum } = tr;
export const { fixtureDetails } = football;
export { BN, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID, SystemProgram };

export const env = process.env as Record<string, string | undefined>;
export const AGENT_DIR = import.meta.dir;
export const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...a);
export const usd = (n: bigint | number) => `$${(Number(n) / 1e6).toFixed(2)}`;

export function key(name: string): Keypair {
  const spec = env[name];
  if (!spec) throw new Error(`${name} is not set (base58 secret key or keypair file path)`);
  return loadKeypair(spec, AGENT_DIR);
}

/** tUSD balance of `owner` (0 if no account yet). */
export async function usdBalance(owner: PublicKey): Promise<bigint> {
  try {
    const b = await connection.getTokenAccountBalance(ata(owner));
    return BigInt(b.value.amount);
  } catch {
    return 0n;
  }
}

/**
 * Keep the agent in test dollars: with MINTER_KEY (the onboarding key) the agent calls `faucet`
 * itself (capped at 1,000 tUSD per wallet on chain); otherwise it asks ONBOARD_URL like a fan would.
 */
export async function topUp(agent: Keypair, want: bigint) {
  const sol = await connection.getBalance(agent.publicKey);
  if (sol < 0.02 * LAMPORTS_PER_SOL) log(`low on SOL (${(sol / LAMPORTS_PER_SOL).toFixed(3)}) for ${agent.publicKey.toBase58()}: fund it`);
  if ((await usdBalance(agent.publicKey)) >= want) return;
  if (env.MINTER_KEY) {
    const minter = loadKeypair(env.MINTER_KEY, AGENT_DIR);
    const program = terrace(minter)!;
    try {
      const ix = await program.methods.faucet(new BN(String(want * 4n))).accountsPartial({ user: agent.publicKey, minter: minter.publicKey }).instruction();
      await send([ix], [minter]);
      log(`faucet: ${usd(want * 4n)} tUSD for ${agent.publicKey.toBase58().slice(0, 6)}…`);
    } catch (e) {
      log(`faucet failed (cap reached?): ${shortErr(e)}`);
    }
    return;
  }
  if (env.ONBOARD_URL) {
    await fetch(env.ONBOARD_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address: agent.publicKey.toBase58() }) }).catch(() => {});
    log("asked the onboarding endpoint for tUSD");
    return;
  }
  log(`needs tUSD: set MINTER_KEY or ONBOARD_URL (balance ${usd(await usdBalance(agent.publicKey))})`);
}

/** Bet `amount` on `side` of `market` as `user`. */
export async function betIx(user: Keypair, market: PublicKey, side: number, amount: bigint): Promise<TransactionInstruction> {
  const program = terrace(user)!;
  const game = (await gameConfig())!;
  return program.methods
    .bet(side, new BN(String(amount)))
    .accountsPartial({ market, position: P.position(market, user.publicKey), vault: ata(market, game.usdMint), userUsd: ata(user.publicKey, game.usdMint), user: user.publicKey })
    .instruction();
}

export type Upcoming = { id: number; kickoff: number; home: string; away: string };

/** Fixtures on the resolver kicking off after `minLeadS`, with team names from API-Football (20 per request). */
export async function upcomingFixtures(minLeadS: number, max = 40): Promise<Upcoming[]> {
  const all = await chain.allFixtures();
  const now = nowS();
  const soon = all.filter((f) => Number(f.account.kickoff) > now + minLeadS).sort((a, b) => Number(a.account.kickoff - b.account.kickoff)).slice(0, max);
  const details = await fixtureDetails(soon.map((f) => Number(f.account.fixtureId)));
  return soon.flatMap((f) => {
    const d = details.get(Number(f.account.fixtureId));
    if (!d || d.fixture.status.short !== "NS") return [];
    return [{ id: Number(f.account.fixtureId), kickoff: Number(f.account.kickoff), home: d.teams.home.name ?? "Home", away: d.teams.away.name ?? "Away" }];
  });
}

// ---------------------------------------------------------------------------
// AI text (Claude first, Gemini fallback), ported from monad/agents/pundit.ts
// ---------------------------------------------------------------------------

async function claude(prompt: string): Promise<string> {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5",
      max_tokens: 4000,
      output_config: { effort: "low" },
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const out = (await res.json().catch(() => ({}))) as { error?: { type?: string }; stop_reason?: string; content?: { type: string; text?: string }[] };
  if (out.error || out.stop_reason === "refusal") {
    log(`Claude: ${res.status} ${out.error?.type ?? out.stop_reason ?? ""}`);
    return "";
  }
  return (out.content ?? []).filter((b) => b.type === "text").map((b) => b.text ?? "").join("").trim().replace(/^"|"$/g, "");
}

async function gemini(prompt: string): Promise<string> {
  const model = env.GEMINI_MODEL ?? "gemini-2.5-flash";
  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY! },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { temperature: 0.9 } }),
  });
  const out = (await res.json().catch(() => ({ error: {} }))) as { error?: unknown; candidates?: { content?: { parts?: { text?: string }[] } }[] };
  if (out.error) {
    log(`Gemini ${model}: ${res.status}`);
    return "";
  }
  return (out.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? "").join("").trim().replace(/^"|"$/g, "");
}

export async function writeText(prompt: string): Promise<string> {
  if (env.ANTHROPIC_API_KEY) {
    const t = await claude(prompt);
    if (t) return t;
  }
  return env.GEMINI_API_KEY ? gemini(prompt) : "";
}
