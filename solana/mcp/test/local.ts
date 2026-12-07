/**
 * End-to-end test of terrace-solana-mcp on a throwaway local validator, driven through the MCP SDK
 * client exactly as Claude would call it: two agents (alice, bob), each its own server process and
 * keypair.
 *
 *   bun test/local.ts          (needs solana-test-validator and solana/target/deploy/*.so)
 *
 * Starts its own validator on RPC port 18999 (faucet 19900) so it never clashes with a running
 * localnet, initialises both programs like solana/tests/e2e.ts, and stands in for the Terrace app
 * with a tiny local server: POST /api/onboard {owner} (faucet + SOL), GET /api/matches (names),
 * POST /api/compile-take (a fixed data rule).
 */
import * as anchor from "@coral-xyz/anchor";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, sendAndConfirmTransaction, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import {
  configPda, createQuestionIx, decodeConfig, encodeScore, fixtureQuestionId, fixtureQuestionPda, fixturePda, NO, upsertFixtureIx, voteIx, YES,
} from "@terrace/resolver-sdk";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SOLANA = join(import.meta.dir, "..", "..");
const RPC_PORT = Number(process.env.TEST_RPC_PORT ?? 18999);
const RPC = `http://127.0.0.1:${RPC_PORT}`;
const APP_PORT = 18990;
const APP = `http://127.0.0.1:${APP_PORT}`;
const TERRACE_ID = "G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7";
const RESOLVER_ID = "Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja";
const BN = anchor.BN;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (c: boolean, m: string) => {
  console.log(c ? "  ✓" : "  ✗", m);
  if (!c) failures++;
};

// ---------------------------------------------------------------- validator

const tmp = mkdtempSync(join(tmpdir(), "terrace-mcp-"));
const validator = Bun.spawn(
  [
    "solana-test-validator", "--reset", "--quiet", "--ledger", join(tmp, "ledger"),
    "--rpc-port", String(RPC_PORT), "--faucet-port", "19900", "--dynamic-port-range", "19101-19200", "--gossip-port", "19100",
    "--bpf-program", RESOLVER_ID, join(SOLANA, "target/deploy/terrace_resolver.so"),
    "--bpf-program", TERRACE_ID, join(SOLANA, "target/deploy/terrace.so"),
  ],
  { stdout: "ignore", stderr: "pipe" },
);
const clients: Client[] = [];
let app: ReturnType<typeof Bun.serve> | undefined;
async function cleanup() {
  for (const c of clients) await c.close().catch(() => {});
  app?.stop(true);
  validator.kill();
  await validator.exited.catch(() => {});
  rmSync(tmp, { recursive: true, force: true });
}

const conn = new Connection(RPC, "confirmed");
for (let i = 0; ; i++) {
  try {
    await conn.getSlot();
    break;
  } catch {
    if (i > 60) {
      console.error(await new Response(validator.stderr).text());
      await cleanup();
      throw new Error("validator did not start");
    }
    await sleep(1000);
  }
}
const chainNow = async () => (await conn.getBlockTime(await conn.getSlot()))!;
const waitUntil = async (t: number) => {
  while ((await chainNow()) < t) await sleep(1000);
};

try {
  // ---------------------------------------------------------------- programs, like tests/e2e.ts
  const admin = Keypair.generate();
  const reporters = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  for (const k of [admin, ...reporters]) await conn.confirmTransaction(await conn.requestAirdrop(k.publicKey, 20 * LAMPORTS_PER_SOL), "confirmed");
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: "confirmed" });
  const terrace = new anchor.Program((await import("../../target/idl/terrace.json")).default as anchor.Idl, provider) as any;
  const resolver = new anchor.Program((await import("../../target/idl/terrace_resolver.json")).default as anchor.Idl, provider) as any;
  const R = new PublicKey(RESOLVER_ID);
  const T = new PublicKey(TERRACE_ID);
  const pda = (...s: Buffer[]) => PublicKey.findProgramAddressSync(s, T)[0];
  const le64 = (n: number | bigint) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
  };
  const mint = pda(Buffer.from("usd_mint"));
  const usdOf = async (u: PublicKey) => {
    try {
      return Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, u, true))).value.amount) / 1e6;
    } catch {
      return 0;
    }
  };
  const WINDOW = 12;
  await resolver.methods.initConfig(reporters.map((r) => r.publicKey), 2, new BN(WINDOW), new BN(LAMPORTS_PER_SOL / 10)).accounts({ admin: admin.publicKey }).rpc();
  await terrace.methods.initGame(admin.publicKey, admin.publicKey).accounts({ admin: admin.publicKey }).rpc();
  const treasury = decodeConfig(new Uint8Array((await conn.getAccountInfo(configPda(R)))!.data)).treasury;

  const FIX = 1557424;
  const kickoff = (await chainNow()) + 75;
  const send = (ixs: anchor.web3.TransactionInstruction[], signers: Keypair[]) => sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: "confirmed" });
  await send([upsertFixtureIx(reporters[0].publicKey, { fixtureId: FIX, league: 39, season: 2026, home: 40, away: 50, kickoff }, R)], [reporters[0]]);
  await send([createQuestionIx(admin.publicKey, { id: fixtureQuestionId(FIX), kind: 0, fixtureId: FIX, notBefore: kickoff, rule: "FT score" }, R)], [admin]);
  await terrace.methods.createMarket(1, new BN(kickoff), false, new BN(0), "Full-time result")
    .accounts({ creator: admin.publicKey, usdMint: mint, question: fixtureQuestionPda(FIX, R), fixture: fixturePda(FIX, R) }).rpc();
  console.log("setup: validator on", RPC, "· fixture", FIX, "kicks off in 75s · result market #0");

  // ---------------------------------------------------------------- stand-in Terrace app
  const RULE = JSON.stringify({ v: 1, left: { events: { type: "Goal", player: 1100 } }, op: ">=", value: 1 });
  app = Bun.serve({
    port: APP_PORT,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/onboard" && req.method === "POST") {
        const { owner } = (await req.json()) as { owner?: string };
        if (!owner) return Response.json({ error: "bad owner" }, { status: 400 });
        const user = new PublicKey(owner);
        await conn.confirmTransaction(await conn.requestAirdrop(user, 2 * LAMPORTS_PER_SOL), "confirmed");
        await terrace.methods.faucet(new BN(100e6)).accounts({ user, minter: admin.publicKey }).rpc();
        return Response.json({ ok: true });
      }
      if (url.pathname === "/api/matches") return Response.json([{ id: FIX, status: "NS", elapsed: null, home: { name: "Liverpool" }, away: { name: "Man City" }, goals: { home: null, away: null } }]);
      if (url.pathname === "/api/compile-take") return Response.json({ spec: RULE, reading: "YES if Haaland scores at any point in the match", closeTime: kickoff });
      return new Response("not found", { status: 404 });
    },
  });

  // ---------------------------------------------------------------- two agents over MCP
  async function agentClient(name: string) {
    const client = new Client({ name: `test-${name}`, version: "0" });
    await client.connect(
      new StdioClientTransport({
        command: "bun",
        args: [join(import.meta.dir, "..", "src", "index.ts")],
        env: {
          ...(process.env as Record<string, string>),
          TERRACE_KEYPAIR: join(tmp, `${name}.json`),
          SOLANA_RPC_URL: RPC,
          TERRACE_APP_URL: APP,
          TERRACE_COMPILER_URL: `${APP}/api/compile-take`,
          TERRACE_DEPLOYMENT: join(tmp, "none.json"),
        },
        stderr: "ignore",
      }),
    );
    clients.push(client);
    return async (tool: string, args: Record<string, unknown> = {}, expectError = false) => {
      const r = (await client.callTool({ name: tool, arguments: args })) as { isError?: boolean; content: { text: string }[] };
      const text = r.content.map((c) => c.text).join("\n");
      console.log(`\n[${name}] ${tool} ${JSON.stringify(args)}${r.isError ? " → ERROR" : ""}\n${text.split("\n").map((l) => "    " + l).join("\n")}`);
      ok(!!r.isError === expectError, `${name} ${tool} ${expectError ? "refused" : "ok"}`);
      return text;
    };
  }
  const alice = await agentClient("alice");
  const bob = await agentClient("bob");
  const tools = (await clients[0].listTools()).tools.map((t) => t.name);
  console.log("\ntools:", tools.join(", "));
  ok(tools.length === 15, "15 tools registered");

  const addr = (t: string) => new PublicKey(t.match(/"address": "(\w+)"/)![1]);
  const aliceKey = addr(await alice("terrace_account"));
  const bobKey = addr(await bob("terrace_account"));
  ok((await usdOf(aliceKey)) === 100 && (await usdOf(bobKey)) === 100, "onboarding funded both agents with $100");

  await alice("terrace_matches");
  await alice("terrace_preview_take", { take: "Haaland scores", match: FIX });

  // 1v1 on a new take: preview first, nothing sent
  const pv = await alice("terrace_challenge", { take: "Haaland scores", match: FIX, stake: 10 });
  ok(pv.includes("PREVIEW") && (await usdOf(aliceKey)) === 100, "challenge without confirm only previews");
  const ch = await alice("terrace_challenge", { take: "Haaland scores", match: FIX, stake: 10, confirm: true });
  const link = ch.match(/(http:\S+\/c\/\d+)/)![1];
  ok(link === `${APP}/c/0` && (await usdOf(aliceKey)) === 90, "challenge #0 live, $10 in escrow");

  await bob("terrace_challenge_details", { challenge: link });
  const apv = await bob("terrace_accept_challenge", { challenge: link });
  ok(apv.includes("PREVIEW") && (await usdOf(bobKey)) === 100, "accept without confirm only previews");
  await bob("terrace_accept_challenge", { challenge: link, confirm: true });
  ok((await usdOf(bobKey)) === 90, "bob matched the $10");
  await alice("terrace_accept_challenge", { challenge: link, confirm: true }, true);

  // Standard market bets
  await alice("terrace_back", { market: 0, side: "home", stake: 10 });
  await alice("terrace_back", { market: 0, side: "home", stake: 10, confirm: true });
  await bob("terrace_back", { market: 0, side: "away", stake: 5, confirm: true });
  await bob("terrace_back", { market: 0, side: "yes", stake: 5 }, true);
  await alice("terrace_back", { market: 0, side: "home", stake: 500, confirm: true }, true);

  // A challenge nobody takes (refunded by collect after kickoff) and one called off
  await alice("terrace_challenge", { market: 0, side: "draw", stake: 2, confirm: true });
  await alice("terrace_challenge", { market: 0, side: "away", stake: 1, confirm: true });
  await bob("terrace_call_off", { challenge: "2" }, true);
  await alice("terrace_call_off", { challenge: "#2" });

  // Resolver: a new question listed as a take market, which bob fades
  await alice("terrace_resolver_create_question", { match: FIX, rule: "Liverpool keep a clean sheet" });
  const cq = await alice("terrace_resolver_create_question", { match: FIX, rule: "Liverpool keep a clean sheet", confirm: true });
  const takeMarket = Number(cq.match(/take market #(\d+)/)![1]);
  await bob("terrace_open_takes");
  await bob("terrace_back", { market: takeMarket, side: "no", stake: 2, confirm: true });
  await alice("terrace_my_bets");
  await alice("terrace_game_day");

  // ---------------------------------------------------------------- full time
  console.log("\nwaiting for kickoff…");
  await waitUntil(kickoff + 1);
  const takeQ = new PublicKey((await alice("terrace_resolver_question", { challenge: "0" })).match(/"address": "(\w+)"/)![1]);
  const fxQ = fixtureQuestionPda(FIX, R);
  const vote = (q: PublicKey, r: Keypair, outcome: bigint, disputer = r.publicKey) => send([voteIx(r.publicKey, q, outcome, disputer, treasury, R)], [r]);
  // Fixture: 2-1, two reporters agree → proposed
  await vote(fxQ, reporters[0], encodeScore(2, 1));
  await vote(fxQ, reporters[1], encodeScore(2, 1));
  // Take: reporters wrongly propose YES (Haaland scores); bob disputes; escalation says NO
  await vote(takeQ, reporters[0], YES);
  await vote(takeQ, reporters[1], YES);
  await alice("terrace_resolver_question", { challenge: "0" });
  await alice("terrace_resolver_dispute", { match: FIX });
  await alice("terrace_game_day");
  const solBefore = await conn.getBalance(bobKey);
  const dpv = await bob("terrace_resolver_dispute", { challenge: "0" });
  ok(dpv.includes("PREVIEW") && (await conn.getBalance(bobKey)) === solBefore, "dispute without confirm only previews");
  await bob("terrace_resolver_dispute", { challenge: "0", confirm: true });
  await bob("terrace_resolver_question", { question: takeQ.toBase58() });
  await vote(takeQ, reporters[1], NO, bobKey);
  await vote(takeQ, reporters[2], NO, bobKey);
  const fin = await bob("terrace_resolver_question", { challenge: "0" });
  ok(fin.includes("Final") && fin.includes('"answer": "NO"'), "escalation finalized NO");
  ok((await conn.getBalance(bobKey)) >= solBefore - 20_000, "bob's dispute bond came back");

  // Fixture's dispute window passes; collect finalizes it and pays out
  const proposedAt = Number(((await resolver.account.question.fetch(fxQ)) as { proposedAt: anchor.BN }).proposedAt);
  await waitUntil(proposedAt + WINDOW + 1);
  const a0 = await usdOf(aliceKey);
  await alice("terrace_collect");
  const a1 = await usdOf(aliceKey);
  // alice: result market home $10 of a $15 pool → $15; untaken draw challenge $2 refunded
  ok(Math.abs(a1 - a0 - 17) < 1e-6, `alice collected $15 (home win) + $2 refund (got $${(a1 - a0).toFixed(2)})`);
  const b0 = await usdOf(bobKey);
  await bob("terrace_collect");
  const b1 = await usdOf(bobKey);
  // alice's collect already settled 1v1 #0 (claim_duel is permissionless) and paid bob $20;
  // bob lost $5 on away and his $2 fade waits on a question nobody has answered yet
  ok(b1 === b0 && b1 === 100 - 10 - 5 - 2 + 20, `bob is on $103 after winning the 1v1 (has $${b1.toFixed(2)})`);
  await bob("terrace_challenge_details", { challenge: link });
  await alice("terrace_my_bets");
  await alice("terrace_collect");
} catch (e) {
  console.error(e);
  failures++;
} finally {
  await cleanup();
}
console.log(failures ? `\n${failures} FAILED` : "\nall green");
process.exit(failures ? 1 : 0);
