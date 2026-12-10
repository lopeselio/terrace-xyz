/**
 * Game jobs on the terrace program: standard markets for new fixtures, sealed reveals, and
 * permissionless grading (parlays, league picks).
 */
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { BN } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import { accountDiscriminator, decodeQuestion, fixturePda, fixtureQuestionPda, STATE } from "@terrace/resolver-sdk";
import { betCommitment, encodePicks as encodeForCommit, openBet, openPicks } from "@terrace/resolver-sdk/sealed";
import { connection, CREATE_STANDARD_MARKETS, log, reporters, RESOLVER_ID, REVEAL_SECRET_KEY, revealAuthority, short } from "../config";
import { nowS, send, shortErr } from "../chain";
import { ata, eventsFor, gameConfig, MARKET_OFFSETS, memcmp, P, terrace, toBig, toNum, u64Bytes } from "../terrace";

const STANDARD = [
  { kind: 1, text: "Full-time result" },
  { kind: 2, text: "Over 2.5 goals" },
  { kind: 3, text: "Both teams to score" },
];

// ---------------------------------------------------------------------------
// Standard markets (1X2, over 2.5, BTTS) for each scheduled fixture
// ---------------------------------------------------------------------------

export async function afterNewFixtures(fixtureIds: number[]): Promise<string> {
  if (!CREATE_STANDARD_MARKETS) return "";
  const program = terrace(reporters[0]);
  const creator = reporters[0];
  if (!program || !creator) return "";
  const game = await gameConfig();
  if (!game) return "game not initialised: no standard markets yet";
  const now = nowS();
  let made = 0;
  for (const id of fixtureIds) {
    const [fixtureInfo, questionInfo] = await connection.getMultipleAccountsInfo([fixturePda(id, RESOLVER_ID), fixtureQuestionPda(id, RESOLVER_ID)]);
    if (!fixtureInfo || !questionInfo) continue;
    const q = decodeQuestion(new Uint8Array(questionInfo.data));
    const kickoff = Number(q.notBefore);
    if (kickoff <= now + 60) continue;
    const have = await connection.getProgramAccounts(program.programId, {
      filters: [memcmp(0, accountDiscriminator("Market")), memcmp(MARKET_OFFSETS.FIXTURE_ID, u64Bytes(id))],
      dataSlice: { offset: MARKET_OFFSETS.KIND, length: 1 },
    });
    const kinds = new Set(have.map((a) => a.account.data[0]));
    for (const s of STANDARD) {
      if (kinds.has(s.kind)) continue;
      for (let attempt = 0; attempt < 2; attempt++) {
        const count = toBig((await gameConfig())!.marketCount);
        const market = P.market(count);
        try {
          const instruction = await program.methods
            .createMarket(s.kind, new BN(kickoff), false, new BN(0), s.text)
            .accountsPartial({
              game: P.game(), market, vault: ata(market, game.usdMint), usdMint: game.usdMint,
              question: fixtureQuestionPda(id, RESOLVER_ID), fixture: fixturePda(id, RESOLVER_ID), creator: creator.publicKey,
              tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
            })
            .instruction();
          await send([instruction], [creator]);
          made++;
          log("fixtures", `match ${id}: market #${count} "${s.text}"`);
          break;
        } catch (e) {
          if (attempt === 1) log("fixtures", `match ${id}: "${s.text}" failed: ${shortErr(e)}`);
        }
      }
    }
  }
  return made ? `${made} standard market(s) opened` : "";
}


// ---------------------------------------------------------------------------
// Reveal sealed bets and sealed league picks
// ---------------------------------------------------------------------------

const unopenable = new Set<string>(); // positions / picks whose ciphertext we can't open: they refund / score zero

export async function revealJob(): Promise<string> {
  const program = terrace(revealAuthority);
  if (!program) return "terrace IDL not found";
  if (!REVEAL_SECRET_KEY) return "REVEAL_SECRET_KEY not set";
  if (!revealAuthority) return "no reveal authority key";
  const game = await gameConfig();
  if (!game) return "game not initialised";
  if (!game.revealAuthority.equals(revealAuthority.publicKey)) {
    return `reveal authority on chain is ${short(game.revealAuthority)}, not ours (${short(revealAuthority.publicKey)})`;
  }
  const now = nowS();
  let bets = 0, picks = 0;

  // Sealed markets that have closed, and their positions still holding a sealed stake.
  const markets = (await program.account.market.all([memcmp(MARKET_OFFSETS.SEALED, [1])])).filter((m) => toNum(m.account.closesAt) <= now);
  for (const m of markets) {
    if (toBig(m.account.sealedPool) === 0n) continue;
    const positions = (await program.account.position.all([memcmp(8, m.publicKey.toBytes())])).filter(
      (p) => toBig(p.account.sealedStake) > 0n && !unopenable.has(p.publicKey.toBase58()),
    );
    if (!positions.length) continue;
    const events = await eventsFor(m.publicKey, ["SealedBet"]);
    for (const p of positions) {
      const user = p.account.user as PublicKey;
      const commitment = Uint8Array.from(p.account.commitment as number[]);
      // Newest ciphertext from this user on this market whose contents match the commitment.
      let opened: { side: number; salt: Uint8Array } | null = null;
      for (const e of events) {
        if (!(e.data.user as PublicKey).equals(user)) continue;
        const bet = openBet(REVEAL_SECRET_KEY, Uint8Array.from(e.data.ciphertext as Buffer));
        if (bet && Buffer.from(betCommitment(bet.side, bet.salt)).equals(Buffer.from(commitment))) {
          opened = bet;
          break;
        }
      }
      if (!opened || opened.side >= toNum(m.account.outcomes)) {
        unopenable.add(p.publicKey.toBase58());
        log("reveal", `market #${m.account.id} ${short(user)}: can't open the sealed bet; it refunds on claim`);
        continue;
      }
      try {
        const instruction = await program.methods
          .reveal(opened.side, Array.from(opened.salt))
          .accountsPartial({ game: P.game(), market: m.publicKey, position: p.publicKey, signer: revealAuthority.publicKey })
          .instruction();
        await send([instruction], [revealAuthority]);
        bets++;
        log("reveal", `market #${m.account.id} ${short(user)}: side ${opened.side} revealed`);
      } catch (e) {
        log("reveal", `market #${m.account.id} ${short(user)}: ${shortErr(e)}`);
      }
    }
  }

  // Sealed league picks whose gameweek has locked.
  const sealedPicks = (await program.account.picks.all()).filter(
    (p) => (p.account.commitment as number[]).some((b) => b !== 0) && !unopenable.has(p.publicKey.toBase58()),
  );
  const gwCache = new Map<string, { locksAt: number; fixtures: bigint[] } | null>();
  for (const p of sealedPicks) {
    const league = p.account.league as PublicKey;
    const gw = toNum(p.account.gw);
    const gwKey = P.gameweek(league, gw);
    if (!gwCache.has(gwKey.toBase58())) {
      const w = await program.account.gameweek.fetchNullable(gwKey);
      gwCache.set(gwKey.toBase58(), w ? { locksAt: toNum(w.locksAt), fixtures: (w.fixtures as { toString(): string }[]).map(toBig) } : null);
    }
    const w = gwCache.get(gwKey.toBase58());
    if (!w || w.locksAt > now) continue;
    const user = p.account.user as PublicKey;
    const commitment = Buffer.from(p.account.commitment as number[]);
    const events = (await eventsFor(p.publicKey, ["PicksSubmitted"])).filter((e) => e.data.sealed && (e.data.user as PublicKey).equals(user));
    let opened = null as ReturnType<typeof openPicks>;
    for (const e of events) {
      const ct = Uint8Array.from(e.data.ciphertext as Buffer);
      const picksOpen = openPicks(REVEAL_SECRET_KEY, ct);
      if (!picksOpen) continue;
      const pt = encodeForCommit(picksOpen);
      if (Buffer.from(sha256(pt)).equals(commitment)) {
        opened = picksOpen;
        break;
      }
    }
    if (!opened || !opened.preds.every((x) => w.fixtures.includes(x.fixture))) {
      unopenable.add(p.publicKey.toBase58());
      log("reveal", `league ${short(league)} gw ${gw} ${short(user)}: can't open sealed picks; they score zero`);
      continue;
    }
    try {
      const instruction = await program.methods
        .revealPicks(opened.preds.map((x) => ({ fixture: new BN(x.fixture.toString()), home: x.home, away: x.away })), new BN((opened.banker ?? 0n).toString()), Array.from(opened.salt))
        .accountsPartial({ game: P.game(), gameweek: gwKey, picks: p.publicKey, signer: revealAuthority.publicKey })
        .instruction();
      await send([instruction], [revealAuthority]);
      picks++;
      log("reveal", `league ${short(league)} gw ${gw} ${short(user)}: ${opened.preds.length} pick(s) revealed`);
    } catch (e) {
      log("reveal", `league ${short(league)} gw ${gw} ${short(user)}: ${shortErr(e)}`);
    }
  }
  return `${bets} sealed bet(s), ${picks} sealed pick set(s) revealed`;
}


// ---------------------------------------------------------------------------
// Grade parlays and score league picks
// ---------------------------------------------------------------------------

export async function gradeJob(): Promise<string> {
  const payer = reporters[0];
  const program = terrace(payer);
  if (!program || !payer) return "terrace IDL not found";
  if (!(await gameConfig())) return "game not initialised";

  const questionCache = new Map<string, { state: number; kind: number; fixtureId: bigint } | null>();
  async function questionsOf(keys: PublicKey[]) {
    const need = keys.filter((k) => !questionCache.has(k.toBase58()));
    for (let i = 0; i < need.length; i += 100) {
      const infos = await connection.getMultipleAccountsInfo(need.slice(i, i + 100));
      infos.forEach((info, j) => {
        const q = info ? decodeQuestion(new Uint8Array(info.data)) : null;
        questionCache.set(need[i + j].toBase58(), q ? { state: q.state, kind: q.kind, fixtureId: q.fixtureId } : null);
      });
    }
    return keys.map((k) => questionCache.get(k.toBase58()) ?? null);
  }

  // Parlays: pending slips whose every leg's question is Final.
  let graded = 0;
  const parlays = (await program.account.parlay.all()).filter((p) => p.account.status === 0);
  const potClosed = new Map<number, boolean>();
  const marketQuestion = new Map<string, PublicKey>();
  for (const p of parlays) {
    const week = toNum(p.account.week);
    if (!potClosed.has(week)) potClosed.set(week, !!(await program.account.pot.fetchNullable(P.pot(week)))?.closed);
    if (potClosed.get(week)) continue;
    const legs = p.account.legs as { market: PublicKey; side: number }[];
    const missing = legs.filter((l) => !marketQuestion.has(l.market.toBase58())).map((l) => l.market);
    if (missing.length) {
      const ms = await program.account.market.fetchMultiple(missing);
      ms.forEach((m, i) => m && marketQuestion.set(missing[i].toBase58(), m.question as PublicKey));
    }
    const qs = legs.map((l) => marketQuestion.get(l.market.toBase58()));
    if (qs.some((q) => !q)) continue;
    const states = await questionsOf(qs as PublicKey[]);
    if (!states.every((s) => s?.state === STATE.FINAL)) continue;
    try {
      const instruction = await program.methods
        .gradeParlay()
        .accountsPartial({ parlay: p.publicKey, pot: P.pot(week), shield: P.shield(p.publicKey) })
        .remainingAccounts(legs.flatMap((l, i) => [
          { pubkey: l.market, isWritable: false, isSigner: false },
          { pubkey: qs[i]!, isWritable: false, isSigner: false },
        ]))
        .instruction();
      await send([instruction], [payer]);
      graded++;
      log("grade", `parlay #${p.account.id} (${legs.length} legs) graded`);
    } catch (e) {
      log("grade", `parlay #${p.account.id}: ${shortErr(e)}`);
    }
  }

  // League picks: revealed (or open) picks, not yet scored, whose fixtures are all Final.
  // A sealed entry nobody could open scores zero a week after its gameweek locked, so the prize can pay.
  let scored = 0;
  const allPicks = await program.account.picks.all();
  const now = nowS();
  const SEALED_FALLBACK = 7 * 86_400;
  const locks = new Map<string, number | null>();
  for (const p of allPicks.filter((x) => !x.account.scored && (x.account.commitment as number[]).some((b) => b !== 0))) {
    const league = p.account.league as PublicKey;
    const gwKey = P.gameweek(league, toNum(p.account.gw));
    if (!locks.has(gwKey.toBase58())) locks.set(gwKey.toBase58(), toNum((await program.account.gameweek.fetchNullable(gwKey))?.locksAt ?? 0) || null);
    const at = locks.get(gwKey.toBase58());
    if (!at || now < at + SEALED_FALLBACK) continue;
    try {
      const instruction = await program.methods.scorePicks().accountsPartial({ picks: p.publicKey, gameweek: gwKey, member: P.member(league, p.account.user as PublicKey) }).instruction();
      await send([instruction], [payer]);
      scored++;
      log("grade", `league ${short(league)} gw ${p.account.gw} ${short(p.account.user as PublicKey)}: unopened sealed picks scored zero`);
    } catch (e) {
      log("grade", `picks ${short(p.publicKey)}: ${shortErr(e)}`);
    }
  }
  const picks = allPicks.filter(
    (p) => !p.account.scored && (p.account.commitment as number[]).every((b) => b === 0) && (p.account.preds as unknown[]).length > 0,
  );
  for (const p of picks) {
    const preds = p.account.preds as { fixture: { toString(): string } }[];
    const qKeys = preds.map((x) => fixtureQuestionPda(toBig(x.fixture), RESOLVER_ID));
    const states = await questionsOf(qKeys);
    if (!states.every((s) => s?.state === STATE.FINAL)) continue;
    const league = p.account.league as PublicKey;
    const user = p.account.user as PublicKey;
    try {
      const instruction = await program.methods
        .scorePicks()
        .accountsPartial({ picks: p.publicKey, gameweek: P.gameweek(league, toNum(p.account.gw)), member: P.member(league, user) })
        .remainingAccounts(qKeys.map((pubkey) => ({ pubkey, isWritable: false, isSigner: false })))
        .instruction();
      await send([instruction], [payer]);
      scored++;
      log("grade", `league ${short(league)} gw ${p.account.gw} ${short(user)}: picks scored`);
    } catch (e) {
      log("grade", `picks ${short(p.publicKey)}: ${shortErr(e)}`);
    }
  }
  // Gameweek prizes: once every entry is scored, the top scorer(s) take it.
  let paid = 0;
  const weeks = (await program.account.gameweek.all()).filter((w) => !w.account.paid && toNum(w.account.entries) > 0 && toNum(w.account.scored) === toNum(w.account.entries));
  for (const w of weeks) {
    const league = w.account.league as PublicKey;
    const gw = toNum(w.account.gw);
    const entries = (await program.account.picks.all([memcmp(8, league.toBytes())])).filter((p) => toNum(p.account.gw) === gw);
    if (entries.length !== toNum(w.account.entries)) continue;
    const top = Math.max(...entries.map((p) => toNum(p.account.points)));
    const winners = top > 0 ? entries.filter((p) => toNum(p.account.points) === top) : [];
    try {
      const lg = await program.account.league.fetch(league);
      const mint = P.usdMint();
      const ensure = winners.map((p) =>
        createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, ata(p.account.user as PublicKey, mint), p.account.user as PublicKey, mint, TOKEN_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID),
      );
      const instruction = await program.methods
        .payGameweek()
        .accountsPartial({ league, gameweek: w.publicKey, leagueVault: ata(league, mint), tokenProgram: TOKEN_PROGRAM_ID })
        .remainingAccounts([
          ...entries.map((p) => ({ pubkey: p.publicKey, isWritable: false, isSigner: false })),
          ...winners.map((p) => ({ pubkey: ata(p.account.user as PublicKey, mint), isWritable: true, isSigner: false })),
        ])
        .instruction();
      await send([...ensure, instruction], [payer]);
      paid++;
      log("grade", `league ${lg.name} gw ${gw}: prize to ${winners.length || "nobody (back to the pot)"}`);
    } catch (e) {
      log("grade", `gameweek ${short(w.publicKey)}: ${shortErr(e)}`);
    }
  }
  return `${graded} parlay(s) graded, ${scored} pick set(s) scored, ${paid} gameweek prize(s) paid`;
}
