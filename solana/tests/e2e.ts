// End-to-end loop against a local validator (see run-local.sh):
// fixture → standard market + take market → bets (one sealed) → 1v1 → acca → league picks →
// reporters vote → dispute + escalation → finalize → claims, duel, parlay grade, picks score.
import * as anchor from "@coral-xyz/anchor";
import { Ed25519Program, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, SYSVAR_INSTRUCTIONS_PUBKEY, Transaction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, getAccount } from "@solana/spl-token";
import { createHash, randomBytes } from "node:crypto";
import terraceIdl from "../target/idl/terrace.json";
import resolverIdl from "../target/idl/terrace_resolver.json";
import { encodePicks } from "../sdk/src/sealed";

const conn = new anchor.web3.Connection(process.env.RPC ?? "http://127.0.0.1:8899", "confirmed");
const admin = Keypair.generate();
const wallet = new anchor.Wallet(admin);
const provider = new anchor.AnchorProvider(conn, wallet, { commitment: "confirmed" });
anchor.setProvider(provider);
const terrace = new anchor.Program(terraceIdl as anchor.Idl, provider) as any;
const resolver = new anchor.Program(resolverIdl as anchor.Idl, provider) as any;
const BN = anchor.BN;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const le64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const le32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const le16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const pda = (prog: PublicKey, ...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, prog)[0];
const sha = (...parts: Buffer[]) => createHash("sha256").update(Buffer.concat(parts)).digest();
const T = terrace.programId as PublicKey, R = resolver.programId as PublicKey;
const ok = (c: boolean, m: string) => { if (!c) throw new Error("FAIL: " + m); console.log("  ✓", m); };

async function fund(...keys: Keypair[]) {
  for (const k of keys) {
    const sig = await conn.requestAirdrop(k.publicKey, 10 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
  }
}

const SCORE = (h: number, a: number) => new BN((1n << 32n | BigInt(h) << 8n | BigInt(a)).toString());
const YES = new BN(1), NO = new BN(2);
const fxId = (id: number) => Buffer.concat([Buffer.from("fx"), le64(id), Buffer.alloc(22)]);

async function main() {
  const reporters = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
  const api = Keypair.generate(); // an API that only signs attestations: never funded, never sends a tx
  const alice = Keypair.generate(), bob = Keypair.generate(), carol = Keypair.generate(), disputer = Keypair.generate();
  await fund(admin, ...reporters, alice, bob, carol, disputer);

  const config = pda(R, Buffer.from("config"));
  const game = pda(T, Buffer.from("game"));
  const mint = pda(T, Buffer.from("usd_mint"));
  const usd = (u: PublicKey) => getAssociatedTokenAddressSync(mint, u, true);
  const bal = async (u: PublicKey) => Number((await getAccount(conn, usd(u))).amount) / 1e6;

  console.log("setup");
  await resolver.methods.initConfig([...reporters, api].map((r) => r.publicKey), 2, new BN(15), new BN(LAMPORTS_PER_SOL / 10))
    .accounts({ admin: admin.publicKey }).rpc();
  await terrace.methods.initGame(admin.publicKey, admin.publicKey).accounts({ admin: admin.publicKey }).rpc();
  for (const u of [alice, bob, carol]) {
    await terrace.methods.faucet(new BN(100e6)).accounts({ user: u.publicKey, minter: admin.publicKey }).rpc();
  }
  ok((await bal(alice.publicKey)) === 100, "faucet pays 100 test dollars");
  let capped = false;
  try { await terrace.methods.faucet(new BN(1000e6)).accounts({ user: alice.publicKey, minter: admin.publicKey }).rpc(); } catch { capped = true; }
  ok(capped, "faucet is capped per fan");

  console.log("fixture + markets");
  const FIX = 1557424, kickoff = now() + 40;
  const fixture = pda(R, Buffer.from("fixture"), le64(FIX));
  await resolver.methods.upsertFixture(new BN(FIX), 39, 2026, 40, 50, new BN(kickoff))
    .accounts({ reporter: reporters[0].publicKey }).signers([reporters[0]]).rpc();
  const fxQ = pda(R, Buffer.from("question"), fxId(FIX));
  await resolver.methods.createQuestion([...fxId(FIX)], 0, new BN(FIX), new BN(kickoff), "FT score")
    .accounts({ payer: admin.publicKey }).rpc();
  // A second match, kicking off much later: its pick stays open after the first kicks off.
  const FIX2 = 1557425, kickoff2 = kickoff + 900;
  const fixture2 = pda(R, Buffer.from("fixture"), le64(FIX2));
  await resolver.methods.upsertFixture(new BN(FIX2), 39, 2026, 60, 70, new BN(kickoff2))
    .accounts({ reporter: reporters[0].publicKey }).signers([reporters[0]]).rpc();
  const fxQ2 = pda(R, Buffer.from("question"), fxId(FIX2));
  // (The question opens at the first kickoff so this test can settle it without waiting 15 minutes.)
  await resolver.methods.createQuestion([...fxId(FIX2)], 0, new BN(FIX2), new BN(kickoff), "FT score")
    .accounts({ payer: admin.publicKey }).rpc();

  const market = (id: number) => pda(T, Buffer.from("market"), le64(id));
  await terrace.methods.createMarket(1, new BN(kickoff), false, new BN(0), "Liverpool v Man City")
    .accounts({ creator: alice.publicKey, usdMint: mint, question: fxQ, fixture }).signers([alice]).rpc();
  const resultMkt = market(0);

  const rule = JSON.stringify({ metric: "goals", player: "Haaland", half: 1, op: ">=", value: 1 });
  const nonce = 7;
  const takeId = sha(alice.publicKey.toBuffer(), le64(nonce), Buffer.from(rule));
  const takeQ = pda(R, Buffer.from("question"), takeId);
  await resolver.methods.createQuestion([...takeId], 1, new BN(FIX), new BN(kickoff), rule)
    .accounts({ payer: alice.publicKey }).signers([alice]).rpc();
  await terrace.methods.createMarket(0, new BN(kickoff), true, new BN(42), "Haaland scores in the first half")
    .accounts({ creator: alice.publicKey, usdMint: mint, question: takeQ, fixture: null }).signers([alice]).rpc();
  const takeMkt = market(1);
  ok((await terrace.account.market.fetch(takeMkt)).room.toNumber() === 42, "take market keeps its chat room");

  let early = false;
  try {
    await terrace.methods.createMarket(1, new BN(kickoff + 60), false, new BN(0), "late")
      .accounts({ creator: bob.publicKey, usdMint: mint, question: fxQ, fixture }).signers([bob]).rpc();
  } catch { early = true; }
  ok(early, "standard markets must close at kickoff");

  console.log("bets");
  const bet = (m: PublicKey, u: Keypair, side: number, amt: number) =>
    terrace.methods.bet(side, new BN(amt * 1e6)).accounts({ market: m, vault: usd(m), userUsd: usd(u.publicKey), user: u.publicKey }).signers([u]).rpc();
  await bet(resultMkt, alice, 0, 10); // home
  await bet(resultMkt, bob, 2, 30); // away
  await bet(takeMkt, bob, 1, 20); // NO
  const salt = randomBytes(32);
  await terrace.methods.betSealed(new BN(10e6), [...sha(Buffer.from([0]), salt)], Buffer.from("ciphertext"))
    .accounts({ market: takeMkt, vault: usd(takeMkt), userUsd: usd(carol.publicKey), user: carol.publicKey }).signers([carol]).rpc();
  ok((await terrace.account.market.fetch(takeMkt)).sealedPool.toNumber() === 10e6, "sealed stake is held apart, side hidden");

  console.log("1v1 + acca + league");
  const duel = pda(T, Buffer.from("duel"), le64(0));
  await terrace.methods.createDuel(0, new BN(5e6), bob.publicKey, "City won't get near it")
    .accounts({ market: resultMkt, usdMint: mint, userUsd: usd(alice.publicKey), challenger: alice.publicKey }).signers([alice]).rpc();
  await terrace.methods.acceptDuel()
    .accounts({ duel, market: resultMkt, escrow: usd(duel), userUsd: usd(bob.publicKey), opponent: bob.publicKey }).signers([bob]).rpc();
  ok((await terrace.account.duel.fetch(duel)).accepted, "bob accepts alice's 1v1");

  const week = Math.floor(now() / 604800);
  await terrace.methods.placeParlay(week, [{ market: resultMkt, side: 0 }, { market: takeMkt, side: 0 }], new BN(4e6))
    .accounts({ usdMint: mint, userUsd: usd(carol.publicKey), owner: carol.publicKey })
    .remainingAccounts([resultMkt, takeMkt].map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })))
    .signers([carol]).rpc();

  // Carol's second acca has a losing leg (away win), so she shields it.
  const legsOf = (ms: PublicKey[]) => ms.map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }));
  await terrace.methods.placeParlay(week, [{ market: resultMkt, side: 2 }, { market: takeMkt, side: 0 }], new BN(4e6))
    .accounts({ usdMint: mint, userUsd: usd(carol.publicKey), owner: carol.publicKey })
    .remainingAccounts(legsOf([resultMkt, takeMkt])).signers([carol]).rpc();
  const parlay1 = pda(T, Buffer.from("parlay"), le64(1));
  await terrace.methods.shieldParlay().accounts({ parlay: parlay1, owner: carol.publicKey }).remainingAccounts(legsOf([resultMkt, takeMkt])).signers([carol]).rpc();
  await terrace.methods.placeParlay(week, [{ market: resultMkt, side: 2 }, { market: takeMkt, side: 1 }], new BN(1e6))
    .accounts({ usdMint: mint, userUsd: usd(carol.publicKey), owner: carol.publicKey })
    .remainingAccounts(legsOf([resultMkt, takeMkt])).signers([carol]).rpc();
  const parlay2 = pda(T, Buffer.from("parlay"), le64(2));
  let twice = false;
  try { await terrace.methods.shieldParlay().accounts({ parlay: parlay2, owner: carol.publicKey }).remainingAccounts(legsOf([resultMkt, takeMkt])).signers([carol]).rpc(); } catch { twice = true; }
  ok(twice, "one Shield every four weeks");

  const league = pda(T, Buffer.from("league"), le64(0));
  await terrace.methods.createLeague("Sunday League", true, [...sha(Buffer.from("KOP"))], new BN(2e6), false, new BN(now() + 60))
    .accounts({ usdMint: mint, owner: alice.publicKey }).signers([alice]).rpc();
  for (const u of [alice, bob]) {
    await terrace.methods.joinLeague("KOP").accounts({ league, leagueVault: usd(league), userUsd: usd(u.publicKey), user: u.publicKey }).signers([u]).rpc();
  }
  let wrong = false;
  try { await terrace.methods.joinLeague("nope").accounts({ league, leagueVault: usd(league), userUsd: usd(carol.publicKey), user: carol.publicKey }).signers([carol]).rpc(); } catch { wrong = true; }
  ok(wrong, "private league needs the invite code");
  const fails = async (p: Promise<unknown>) => { try { await p; return false; } catch { return true; } };
  // Pot $4; $2 of it is this gameweek's prize.
  ok(await fails(terrace.methods.setGameweek(1, new BN(kickoff), [new BN(FIX), new BN(FIX2)], new BN(5e6))
    .accounts({ league, proposal: null, signer: alice.publicKey }).signers([alice]).rpc()), "a prize can't exceed the pot");
  await terrace.methods.setGameweek(1, new BN(kickoff), [new BN(FIX), new BN(FIX2)], new BN(2e6))
    .accounts({ league, proposal: null, signer: alice.publicKey }).signers([alice]).rpc();
  ok((await terrace.account.league.fetch(league)).pot.toNumber() === 2e6, "the gameweek prize is set aside from the pot");
  const gwPda = pda(T, Buffer.from("gw"), league.toBuffer(), le16(1));
  const picks = (u: PublicKey) => pda(T, Buffer.from("picks"), league.toBuffer(), le16(1), u.toBuffer());
  const member = (u: PublicKey) => pda(T, Buffer.from("member"), league.toBuffer(), u.toBuffer());
  const fixtures = legsOf([fixture, fixture2]);
  const pick = (u: Keypair, a: [number, number], b: [number, number], banker: number) =>
    terrace.methods.submitPicks(1, [{ fixture: new BN(FIX), home: a[0], away: a[1] }, { fixture: new BN(FIX2), home: b[0], away: b[1] }], new BN(banker))
      .accounts({ league, user: u.publicKey }).remainingAccounts(fixtures).signers([u]).rpc();
  await pick(alice, [2, 1], [0, 0], FIX); // banker on the first match
  await pick(bob, [0, 2], [0, 0], 0);
  ok(await fails(pick(alice, [2, 1], [0, 0], 999)), "the banker must be one of your picks");
  ok(await fails(terrace.methods.setGameweek(1, new BN(kickoff), [new BN(FIX)], new BN(0))
    .accounts({ league, proposal: null, signer: alice.publicKey }).signers([alice]).rpc()), "a gameweek is fixed once picks are in");
  await terrace.methods.setJoker(1, true).accounts({ picks: picks(bob.publicKey), user: bob.publicKey }).signers([bob]).rpc();
  ok((await terrace.account.picks.fetch(picks(bob.publicKey))).joker, "bob plays his joker before kick-off");

  // A sealed league: the banker is hidden inside the commitment with the picks.
  const sealedLg = pda(T, Buffer.from("league"), le64(1));
  await terrace.methods.createLeague("Sealed Sundays", false, Array(32).fill(0), new BN(0), true, new BN(now() + 3600))
    .accounts({ usdMint: mint, owner: carol.publicKey }).signers([carol]).rpc();
  await terrace.methods.joinLeague("").accounts({ league: sealedLg, leagueVault: usd(sealedLg), userUsd: usd(carol.publicKey), user: carol.publicKey }).signers([carol]).rpc();
  await terrace.methods.setGameweek(1, new BN(kickoff), [new BN(FIX), new BN(FIX2)], new BN(0))
    .accounts({ league: sealedLg, proposal: null, signer: carol.publicKey }).signers([carol]).rpc();
  const sealedPicks = { preds: [{ fixture: BigInt(FIX), home: 2, away: 1 }, { fixture: BigInt(FIX2), home: 1, away: 1 }], banker: BigInt(FIX2), salt: Uint8Array.from(randomBytes(32)) };
  await terrace.methods.submitSealedPicks(1, [...sha(Buffer.from(encodePicks(sealedPicks)))], Buffer.from("ct"))
    .accounts({ league: sealedLg, user: carol.publicKey }).signers([carol]).rpc();
  const carolSealed = pda(T, Buffer.from("picks"), sealedLg.toBuffer(), le16(1), carol.publicKey.toBuffer());

  console.log("kickoff passes; reveal + resolution");
  while ((await conn.getBlockTime(await conn.getSlot()))! < kickoff + 1) await sleep(1000);
  // Match by match: the second match hasn't started, so its pick is still free to change.
  await pick(alice, [2, 1], [1, 1], FIX);
  ok((await terrace.account.picks.fetch(picks(alice.publicKey))).preds[1].home === 1, "a pick changes freely until its own match kicks off");
  ok(await fails(pick(alice, [2, 1], [1, 1], FIX2)), "the banker can't move once its match has kicked off");
  // Late Switch: bob changes his first-match pick after kick-off, once.
  await pick(bob, [2, 1], [0, 0], 0);
  const bp = await terrace.account.picks.fetch(picks(bob.publicKey));
  ok(bp.switched && bp.preds[0].home === 2, "Late Switch: one started pick changes within 15 minutes");
  ok(await fails(pick(bob, [3, 1], [0, 0], 0)), "Late Switch is once a season");
  ok(await fails(terrace.methods.setJoker(1, false).accounts({ picks: picks(bob.publicKey), user: bob.publicKey }).signers([bob]).rpc()), "the joker is locked at the first kick-off");
  await terrace.methods.reveal(0, [...salt]).accounts({ market: takeMkt, position: pda(T, Buffer.from("pos"), takeMkt.toBuffer(), carol.publicKey.toBuffer()), signer: admin.publicKey }).rpc();
  ok((await terrace.account.market.fetch(takeMkt)).pools[0].toNumber() === 10e6, "reveal authority opens the sealed pick after kickoff");
  const revealSealed = (banker: bigint) =>
    terrace.methods.revealPicks(sealedPicks.preds.map((x) => ({ fixture: new BN(x.fixture.toString()), home: x.home, away: x.away })), new BN(banker.toString()), [...sealedPicks.salt])
      .accounts({ gameweek: pda(T, Buffer.from("gw"), sealedLg.toBuffer(), le16(1)), picks: carolSealed, signer: admin.publicKey }).rpc();
  ok(await fails(revealSealed(BigInt(FIX))), "a sealed banker can't be swapped at reveal");
  await revealSealed(BigInt(FIX2));
  ok((await terrace.account.picks.fetch(carolSealed)).banker.toNumber() === FIX2, "sealed picks reveal with their hidden banker");

  const treasury = (await resolver.account.resolverConfig.fetch(config)).treasury;
  const vote = (q: PublicKey, r: Keypair, outcome: anchor.BN) =>
    resolver.methods.vote(outcome).accounts({ question: q, reporter: r.publicKey, disputer: r.publicKey, treasury }).signers([r]).rpc();
  // Fixture: 2–1 home win, two reporters agree.
  await vote(fxQ, reporters[0], SCORE(2, 1));
  ok((await resolver.account.question.fetch(fxQ)).state === 0, "one vote is not a quorum");
  await vote(fxQ, reporters[1], SCORE(2, 1));
  ok((await resolver.account.question.fetch(fxQ)).state === 1, "quorum proposes 2–1");
  await vote(fxQ2, reporters[0], SCORE(1, 1));
  await vote(fxQ2, reporters[1], SCORE(1, 1));
  // Take: reporters wrongly propose NO, someone disputes, escalation says YES.
  await vote(takeQ, reporters[0], NO);
  await vote(takeQ, reporters[1], NO);
  const before = await conn.getBalance(disputer.publicKey);
  await resolver.methods.dispute().accounts({ question: takeQ, disputer: disputer.publicKey }).signers([disputer]).rpc();
  ok((await resolver.account.question.fetch(takeQ)).state === 2, "dispute moves the take to escalation");
  const voteEsc = (r: Keypair) =>
    resolver.methods.vote(YES).accounts({ question: takeQ, reporter: r.publicKey, disputer: disputer.publicKey, treasury }).signers([r]).rpc();
  await voteEsc(reporters[1]);
  await voteEsc(reporters[2]);
  const tq = await resolver.account.question.fetch(takeQ);
  ok(tq.state === 3 && tq.outcome.toNumber() === 1, "escalation finalizes YES");
  ok((await conn.getBalance(disputer.publicKey)) >= before - 10000, "disputer gets the bond back when right");

  console.log("any API as a reporter: signed attestations relayed by anyone");
  {
    const rule = "API attestation: Liverpool win the toss";
    const id = sha(Buffer.from("attest"), Buffer.from(rule));
    const q = pda(R, Buffer.from("question"), id);
    await resolver.methods.createQuestion([...id], 1, new BN(FIX), new BN(kickoff), rule).accounts({ payer: admin.publicKey }).rpc();
    const message = (round: number, outcome: bigint) =>
      Buffer.concat([Buffer.from("TERRACE_RESOLVER_V1"), R.toBuffer(), q.toBuffer(), Buffer.from([round]), le64(outcome)]);
    const relay = async (signer: Keypair, msg: Buffer, outcome: anchor.BN) => {
      const tx = new Transaction().add(
        Ed25519Program.createInstructionWithPrivateKey({ privateKey: signer.secretKey, message: msg }),
        await resolver.methods.submitAttestation(outcome)
          .accounts({ question: q, disputer: admin.publicKey, treasury, instructions: SYSVAR_INSTRUCTIONS_PUBKEY }).instruction(),
      );
      return provider.sendAndConfirm(tx); // the relayer (admin here) pays; the API never touches SOL
    };
    const fails = async (p: Promise<unknown>) => { try { await p; return false; } catch { return true; } };
    ok(await fails(relay(alice, message(0, 1n), YES)), "a non-reporter's attestation is rejected");
    ok(await fails(relay(api, message(0, 2n), YES)), "a signature over a different outcome is rejected");
    ok(await fails(relay(api, message(1, 1n), YES)), "a signature for another round is rejected");
    await relay(api, message(0, 1n), YES);
    let st = await resolver.account.question.fetch(q);
    ok(st.state === 0 && st.votes[0].reporter.equals(api.publicKey), "the API's signed YES counts as its vote");
    await vote(q, reporters[2], YES);
    st = await resolver.account.question.fetch(q);
    ok(st.state === 1 && st.outcome.toNumber() === 1, "API + node reporter reach quorum: YES proposed");
    ok(await fails(resolver.methods.voidStale().accounts({ question: takeQ, disputer: disputer.publicKey }).rpc()), "void_stale refuses a settled question");
    const fresh = sha(Buffer.from("stale"), Buffer.from(rule));
    const fq = pda(R, Buffer.from("question"), fresh);
    await resolver.methods.createQuestion([...fresh], 1, new BN(FIX), new BN(kickoff), "stale check").accounts({ payer: admin.publicKey }).rpc();
    ok(await fails(resolver.methods.voidStale().accounts({ question: fq, disputer: disputer.publicKey }).rpc()), "void_stale waits a week past the event");
  }

  let tooSoon = false;
  try { await resolver.methods.finalize().accounts({ question: fxQ }).rpc(); } catch { tooSoon = true; }
  ok(tooSoon, "cannot finalize inside the dispute window");
  { const p = (await resolver.account.question.fetch(fxQ)).proposedAt.toNumber(); while ((await conn.getBlockTime(await conn.getSlot()))! < p + 16) await sleep(1000); }
  await resolver.methods.finalize().accounts({ question: fxQ }).rpc();
  await resolver.methods.finalize().accounts({ question: fxQ2 }).rpc();
  ok((await resolver.account.question.fetch(fxQ)).state === 3, "fixture final after the window");

  console.log("payouts");
  const claim = (m: PublicKey, u: PublicKey, q: PublicKey) =>
    terrace.methods.claim().accounts({ market: m, question: q, position: pda(T, Buffer.from("pos"), m.toBuffer(), u.toBuffer()), vault: usd(m), userUsd: usd(u) }).rpc();
  let a0 = await bal(alice.publicKey);
  await claim(resultMkt, alice.publicKey, fxQ);
  ok((await bal(alice.publicKey)) - a0 === 40, "alice's $10 on the home win takes the $40 pool");
  let c0 = await bal(carol.publicKey);
  await claim(takeMkt, carol.publicKey, takeQ);
  ok((await bal(carol.publicKey)) - c0 === 30, "carol's sealed YES takes the $30 take pool");

  a0 = await bal(alice.publicKey);
  await terrace.methods.claimDuel().accounts({ duel, market: resultMkt, question: fxQ, escrow: usd(duel), challengerUsd: usd(alice.publicKey), opponentUsd: usd(bob.publicKey) }).rpc();
  ok((await bal(alice.publicKey)) - a0 === 10, "alice wins the 1v1");

  const parlay = pda(T, Buffer.from("parlay"), le64(0));
  await terrace.methods.gradeParlay().accounts({ parlay })
    .remainingAccounts([resultMkt, fxQ, takeMkt, takeQ].map((pubkey) => ({ pubkey, isSigner: false, isWritable: false }))).rpc();
  ok((await terrace.account.parlay.fetch(parlay)).status === 1, "carol's acca is graded a winner");
  const legQs = legsOf([resultMkt, fxQ, takeMkt, takeQ]);
  await terrace.methods.gradeParlay().accounts({ parlay: parlay1 }).remainingAccounts(legQs).rpc();
  ok((await terrace.account.parlay.fetch(parlay1)).status === 1, "the shielded acca survives one wrong leg");
  await terrace.methods.gradeParlay().accounts({ parlay: parlay2 }).remainingAccounts(legQs).rpc();
  ok((await terrace.account.parlay.fetch(parlay2)).status === 2, "an unshielded acca with a wrong leg loses");

  for (const u of [alice, bob]) {
    await terrace.methods.scorePicks().accounts({ picks: picks(u.publicKey), gameweek: gwPda, member: member(u.publicKey) })
      .remainingAccounts(legsOf([fxQ, fxQ2])).rpc();
  }
  // Alice: 2–1 exact (3) on her banker ×2 = 6, plus 1–1 exact 3 = 9.
  ok((await terrace.account.member.fetch(member(alice.publicKey))).points === 9, "banker doubles its pick: alice 9");
  // Bob: switched to 2–1 exact (3), 0–0 right result (1), joker ×2 = 8.
  ok((await terrace.account.member.fetch(member(bob.publicKey))).points === 8, "joker doubles the gameweek: bob 8");
  let a1 = await bal(alice.publicKey);
  ok(await fails(terrace.methods.payGameweek().accounts({ league, gameweek: gwPda, leagueVault: usd(league) })
    .remainingAccounts(legsOf([picks(alice.publicKey), picks(bob.publicKey), usd(bob.publicKey)])).rpc()), "the prize can't go to the wrong fan");
  await terrace.methods.payGameweek().accounts({ league, gameweek: gwPda, leagueVault: usd(league) })
    .remainingAccounts([...legsOf([picks(alice.publicKey), picks(bob.publicKey)]), { pubkey: usd(alice.publicKey), isSigner: false, isWritable: true }]).rpc();
  ok((await bal(alice.publicKey)) - a1 === 2, "the gameweek's top scorer takes its $2 prize");
  ok(await fails(terrace.methods.payGameweek().accounts({ league, gameweek: gwPda, leagueVault: usd(league) })
    .remainingAccounts([...legsOf([picks(alice.publicKey), picks(bob.publicKey)]), { pubkey: usd(alice.publicKey), isSigner: false, isWritable: true }]).rpc()), "a gameweek pays once");
  await sleep(Math.max(0, (now() + 1 - (now())) * 1000));
  const lg = await terrace.account.league.fetch(league);
  while ((await conn.getBlockTime(await conn.getSlot()))! < lg.seasonEnd.toNumber() + 1) await sleep(1000);
  a0 = await bal(alice.publicKey);
  await terrace.methods.crown().accounts({ league, leagueVault: usd(league), championUsd: usd(alice.publicKey) })
    .remainingAccounts([alice, bob].map((u) => ({ pubkey: member(u.publicKey), isSigner: false, isWritable: false }))).rpc();
  ok((await bal(alice.publicKey)) - a0 === 2, "champion takes what's left of the league pot");
  console.log("\nall green");
}

main().catch((e) => { console.error(e); process.exit(1); });
