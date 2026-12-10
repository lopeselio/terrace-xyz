/**
 * End-to-end on a local validator (never devnet): resolver quorum + dispute window + finalize,
 * standard markets, sealed bet reveal, sealed league picks reveal + scoring, parlay grading.
 *
 *   solana-test-validator --reset --rpc-port 18899 --faucet-port 19900 \
 *     --bpf-program Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja ../target/deploy/terrace_resolver.so \
 *     --bpf-program G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7 ../target/deploy/terrace.so
 *   E2E_RPC=http://127.0.0.1:18899 bun scripts/e2e-local.ts
 */
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";

const rpc = process.env.E2E_RPC ?? "http://127.0.0.1:18899";
if (!/127\.0\.0\.1|localhost/.test(rpc)) throw new Error("e2e-local only runs against a local validator");
process.env.SOLANA_RPC_URL = rpc;
const reporterKeys = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
process.env.REPORTER_KEYS = reporterKeys.map((k) => bs58.encode(k.secretKey)).join(",");
const revealSecret = crypto.getRandomValues(new Uint8Array(32));
process.env.REVEAL_SECRET_KEY = Buffer.from(revealSecret).toString("hex");
process.env.API_FOOTBALL_KEY = ""; // no data calls here

const { AnchorProvider, BN, Program, Wallet } = await import("@coral-xyz/anchor");
const { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_PROGRAM_ID } = await import("@solana/spl-token");
const sdk = await import("@terrace/resolver-sdk");
const sealed = await import("@terrace/resolver-sdk/sealed");
const { connection, reporters, SOLANA_DIR } = await import("../src/config");
const { send, questions } = await import("../src/chain");
const { P, ata, terrace } = await import("../src/terrace");
const { voteAll, finalizeJob } = await import("../src/jobs/resolver");
const { afterNewFixtures, revealJob, gradeJob } = await import("../src/jobs/game");
const { readFileSync } = await import("node:fs");

const ok = (c: unknown, m: string) => { if (!c) throw new Error(`FAIL: ${m}`); console.log(`  ✓ ${m}`); };
const sleepUntil = async (t: number) => { while (Math.floor(Date.now() / 1000) < t + 1) await Bun.sleep(1000); };
const now = () => Math.floor(Date.now() / 1000);

const admin = Keypair.generate();
const fan = Keypair.generate();
for (const k of [admin, fan, ...reporters]) {
  const sig = await connection.requestAirdrop(k.publicKey, 20 * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, "confirmed");
}
const resolverIdl = JSON.parse(readFileSync(`${SOLANA_DIR}/target/idl/terrace_resolver.json`, "utf8"));
const resolver = new Program(resolverIdl, new AnchorProvider(connection, new Wallet(admin), { commitment: "confirmed" }));
const WINDOW = 4;
await resolver.methods.initConfig(reporters.map((r) => r.publicKey), 2, new BN(WINDOW), new BN(0)).accounts({ admin: admin.publicKey }).rpc();
console.log("resolver config: 3 reporters, quorum 2, window 4s");

const adminGame = terrace(admin)!;
await adminGame.methods.initGame(admin.publicKey, reporters[0].publicKey).accounts({ admin: admin.publicKey }).rpc();
console.log("game initialised, reveal authority = reporter 1");

// A fixture kicking off in ~70 s, its question, and the three standard markets.
const FIX = 990001;
const kickoff = now() + 70;
await send([
  sdk.upsertFixtureIx(reporters[0].publicKey, { fixtureId: FIX, league: 39, season: 2026, home: 33, away: 36, kickoff }),
  sdk.createQuestionIx(reporters[0].publicKey, { id: sdk.fixtureQuestionId(FIX), kind: sdk.KIND.FIXTURE, fixtureId: FIX, notBefore: kickoff, rule: "" }),
], [reporters[0]]);
console.log(await afterNewFixtures([FIX]));
const markets = await adminGame.account.market.all();
ok(markets.filter((m) => Number(m.account.fixtureId) === FIX).length === 3, "three standard markets for the fixture");
ok((await afterNewFixtures([FIX])) === "", "standard markets are not duplicated");

// Fund the fan and place: a sealed take bet, a parlay, and sealed league picks.
await adminGame.methods.faucet(new BN(500_000_000)).accounts({ user: fan.publicKey, minter: admin.publicKey }).rpc();
const fanGame = terrace(fan)!;
const fanUsd = ata(fan.publicKey);

const rule = "Both keepers get booked";
const qid = sdk.binaryQuestionId(fan.publicKey, 1, rule);
const takeClose = now() + 8;
const qAddr = sdk.questionPda(qid);
const takeMarketId = BigInt((await adminGame.account.gameConfig.fetch(P.game())).marketCount.toString());
const takeMarket = P.market(takeMarketId);
const g = await adminGame.account.gameConfig.fetch(P.game());
await send([
  sdk.createQuestionIx(fan.publicKey, { id: qid, kind: sdk.KIND.BINARY, fixtureId: FIX, notBefore: takeClose, rule }),
  await fanGame.methods.createMarket(0, new BN(takeClose), true, new BN(7), rule).accountsPartial({
    game: P.game(), market: takeMarket, vault: ata(takeMarket, g.usdMint), usdMint: g.usdMint, question: qAddr, fixture: null,
    creator: fan.publicKey, tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
  }).instruction(),
], [fan]);
const salt = crypto.getRandomValues(new Uint8Array(32));
const box = sealed.sealBet(sealed.revealPublicKey(revealSecret), { side: 0, salt }, (n) => crypto.getRandomValues(new Uint8Array(n)));
await fanGame.methods.betSealed(new BN(10_000_000), Array.from(sealed.betCommitment(0, salt)), Buffer.from(box))
  .accountsPartial({ market: takeMarket, vault: ata(takeMarket, g.usdMint), userUsd: fanUsd, user: fan.publicKey }).rpc();
console.log("sealed take market + sealed bet placed");

const std = markets.filter((m) => Number(m.account.fixtureId) === FIX).sort((a, b) => a.account.kind - b.account.kind);
const week = Math.floor(now() / 604800);
const parlayId = BigInt(g.parlayCount.toString());
await fanGame.methods.placeParlay(week, [{ market: std[0].publicKey, side: 0 }, { market: std[1].publicKey, side: 1 }], new BN(5_000_000))
  .accountsPartial({ parlay: P.parlay(parlayId), pot: P.pot(week), potVault: ata(P.pot(week), g.usdMint), usdMint: g.usdMint, userUsd: fanUsd, owner: fan.publicKey })
  .remainingAccounts([std[0].publicKey, std[1].publicKey].map((pubkey) => ({ pubkey, isWritable: false, isSigner: false })))
  .rpc();
console.log("parlay placed: home win + under 2.5");

const league = P.league(0);
await adminGame.methods.createLeague("E2E", false, Array(32).fill(0), new BN(0), true, new BN(now() + 3600))
  .accountsPartial({ league, leagueVault: ata(league, g.usdMint), usdMint: g.usdMint, owner: admin.publicKey }).rpc();
await fanGame.methods.joinLeague("").accountsPartial({ league, member: P.member(league, fan.publicKey), leagueVault: ata(league, g.usdMint), userUsd: fanUsd, user: fan.publicKey }).rpc();
await adminGame.methods.setGameweek(1, new BN(kickoff), [new BN(FIX)], new BN(0)).accountsPartial({ league, gameweek: P.gameweek(league, 1), proposal: null, signer: admin.publicKey }).rpc();
const picks = { preds: [{ fixture: BigInt(FIX), home: 2, away: 1 }], salt: crypto.getRandomValues(new Uint8Array(32)) };
const picksBox = sealed.sealPicks(sealed.revealPublicKey(revealSecret), picks, (n) => crypto.getRandomValues(new Uint8Array(n)));
await fanGame.methods.submitSealedPicks(1, Array.from(sealed.picksCommitment(picks)), Buffer.from(picksBox))
  .accountsPartial({ league, member: P.member(league, fan.publicKey), gameweek: P.gameweek(league, 1), picks: P.picks(league, 1, fan.publicKey), user: fan.publicKey }).rpc();
console.log("sealed league picks submitted: 2-1");

// Take closes: reveal, vote YES (quorum 2), wait out the window, finalize.
await sleepUntil(takeClose);
console.log(await revealJob());
const pos = await adminGame.account.position.fetch(P.position(takeMarket, fan.publicKey));
ok(pos.sealedStake.toString() === "0" && pos.stakes[0].toString() === "10000000", "sealed bet revealed onto YES");
let take = (await questions({ kind: sdk.KIND.BINARY })).find((q) => q.address.equals(qAddr))!;
await voteAll("e2e", take, sdk.YES, "take");
take = (await questions({ kind: sdk.KIND.BINARY })).find((q) => q.address.equals(qAddr))!;
ok(take.account.state === sdk.STATE.PROPOSED && take.account.votes.length === 2, "take proposed YES by 2 of 3 reporters");
await sleepUntil(Number(take.account.proposedAt) + WINDOW);
console.log(await finalizeJob());
const ans = await sdk.fetchQuestion(connection, qAddr);
ok(ans?.final && ans.readable === "YES", "take question Final YES, readable via the SDK");

// Kickoff: sealed picks reveal, score 2-1 voted, finalized; parlay graded, picks scored.
await sleepUntil(kickoff);
console.log(await revealJob());
const pk = await adminGame.account.picks.fetch(P.picks(league, 1, fan.publicKey));
ok(pk.preds.length === 1 && pk.preds[0].home === 2, "sealed picks revealed after the gameweek locked");
const fq = (await questions({ kind: sdk.KIND.FIXTURE })).find((q) => Number(q.account.fixtureId) === FIX)!;
await voteAll("e2e", fq, sdk.encodeScore(2, 1), "fixture");
await sleepUntil(now() + WINDOW);
console.log(await finalizeJob());
const res = await sdk.fetchFixtureResult(connection, FIX);
ok(res.final && res.score?.home === 2 && res.score?.away === 1, "fixture Final 2-1");
console.log(await gradeJob());
const parlay = await adminGame.account.parlay.fetch(P.parlay(parlayId));
ok(parlay.status === 2, "parlay graded lost (2-1 is home win but over 2.5)");
const member = await adminGame.account.member.fetch(P.member(league, fan.publicKey));
ok(member.points === 3 && member.exact === 1, "exact score pick scored 3 points");
console.log("\nE2E passed");
process.exit(0);
