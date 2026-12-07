import { BN } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, type AccountMeta, type TransactionInstruction } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, createAssociatedTokenAccountIdempotentInstruction, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { connection, USD_MINT_ENV } from "./config";
import { readOne, ZERO_KEY, type DuelAcc, type GameAcc, type LeagueAcc, type MarketAcc, type ParlayAcc } from "./accounts";
import {
  ata, ballotPda, claimPda, duelPda, fixturePda, fixtureQuestionPda, gamePda, gameweekPda, leaguePda, marketPda, memberPda, mintAuthPda,
  parlayPda, picksPda, positionPda, potPda, proposalPda, questionPda, resolverConfigPda, usdMintPda,
} from "./pda";
import { resolverProgram, terraceProgram } from "./program";

/*
 * Instruction builders for both programs, against solana/target/idl (copied into ./idl). All
 * accounts are passed explicitly (accountsPartial), so Anchor never has to fetch an account just
 * to derive a PDA seed.
 */

const bn = (v: bigint | number) => new BN(v.toString());
const programs = { tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const t = () => terraceProgram().methods as any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const r = () => resolverProgram().methods as any;
const ro = (pubkey: PublicKey): AccountMeta => ({ pubkey, isSigner: false, isWritable: false });

// ---- reads the builders need ----

let gameCache: { at: number; game: GameAcc } | null = null;
export async function game(fresh = false): Promise<GameAcc> {
  if (!fresh && gameCache && Date.now() - gameCache.at < 2_000) return gameCache.game;
  const g = await readOne<GameAcc>(gamePda());
  if (!g) throw new Error("game_not_ready");
  gameCache = { at: Date.now(), game: g.value };
  return g.value;
}
export const usdMint = (): PublicKey => (USD_MINT_ENV ? new PublicKey(USD_MINT_ENV) : usdMintPda());
export const usdAta = (owner: PublicKey) => ata(usdMint(), owner);
export const market = async (id: number) => (await readOne<MarketAcc>(marketPda(id)))?.value ?? null;
export const duel = async (id: number) => (await readOne<DuelAcc>(duelPda(id)))?.value ?? null;
export const parlay = async (id: number) => (await readOne<ParlayAcc>(parlayPda(id)))?.value ?? null;
export const league = async (id: number) => (await readOne<LeagueAcc>(leaguePda(id)))?.value ?? null;

/** Creates an owner's tUSD account if missing (idempotent). */
export async function ensureAta(payer: PublicKey, owner: PublicKey): Promise<TransactionInstruction[]> {
  const a = usdAta(owner);
  if (await connection().getAccountInfo(a)) return [];
  return [createAssociatedTokenAccountIdempotentInstruction(payer, a, owner, usdMint())];
}

// ---- resolver ----

export async function createQuestion(payer: PublicKey, id: Uint8Array, kind: number, fixtureId: number, notBefore: number, rule: string) {
  const question = questionPda(id);
  const ix: TransactionInstruction = await r()
    .createQuestion(Array.from(id), kind, bn(fixtureId), bn(notBefore), rule)
    .accountsPartial({ config: resolverConfigPda(), question, payer, systemProgram: SystemProgram.programId })
    .instruction();
  return { ix, question };
}
export const disputeQuestion = (disputer: PublicKey, question: PublicKey): Promise<TransactionInstruction> =>
  r().dispute().accountsPartial({ config: resolverConfigPda(), question, disputer, systemProgram: SystemProgram.programId }).instruction();
export const finalizeQuestion = (question: PublicKey): Promise<TransactionInstruction> =>
  r().finalize().accountsPartial({ config: resolverConfigPda(), question }).instruction();

// ---- tUSD ----

/** Server only (signer = minter): mints test dollars to a fan, creating their account if needed. */
export const faucet = (minter: PublicKey, user: PublicKey, amount: bigint): Promise<TransactionInstruction> =>
  t()
    .faucet(bn(amount))
    .accountsPartial({ ...programs, game: gamePda(), mintAuth: mintAuthPda(), usdMint: usdMint(), claim: claimPda(user), user, userUsd: usdAta(user), minter })
    .instruction();

// ---- markets ----

/** Opens market #id. TAKE: `question` is a binary question. RESULT/OVER25/BTTS: the fixture question, closing at kickoff. */
export function createMarket(creator: PublicKey, o: { id: number; kind: number; fixtureId: number; closesAt: number; sealed: boolean; room: number; text: string; question: PublicKey }): Promise<TransactionInstruction> {
  const mk = marketPda(o.id);
  return t()
    .createMarket(o.kind, bn(o.closesAt), o.sealed, bn(o.room), o.text)
    .accountsPartial({
      ...programs, game: gamePda(), market: mk, vault: ata(usdMint(), mk), usdMint: usdMint(), question: o.question,
      fixture: o.kind === 0 ? null : fixturePda(o.fixtureId), creator,
    })
    .instruction();
}
export const fixtureQuestion = (fixtureId: number) => fixtureQuestionPda(fixtureId);

const betAccs = (user: PublicKey, marketId: number) => {
  const mk = marketPda(marketId);
  return { ...programs, market: mk, position: positionPda(mk, user), vault: ata(usdMint(), mk), userUsd: usdAta(user), user };
};
export const bet = (user: PublicKey, marketId: number, side: number, amount: bigint): Promise<TransactionInstruction> =>
  t().bet(side, bn(amount)).accountsPartial(betAccs(user, marketId)).instruction();
export const betSealed = (user: PublicKey, marketId: number, amount: bigint, commitment: Uint8Array, ciphertext: Uint8Array): Promise<TransactionInstruction> =>
  t().betSealed(bn(amount), Array.from(commitment), Buffer.from(ciphertext)).accountsPartial(betAccs(user, marketId)).instruction();
export function reveal(signer: PublicKey, user: PublicKey, marketId: number, side: number, salt: Uint8Array): Promise<TransactionInstruction> {
  const mk = marketPda(marketId);
  return t().reveal(side, Array.from(salt)).accountsPartial({ game: gamePda(), market: mk, position: positionPda(mk, user), signer }).instruction();
}
/** Permissionless: pays the position's owner. */
export function claim(user: PublicKey, marketId: number, question: PublicKey): Promise<TransactionInstruction> {
  const mk = marketPda(marketId);
  return t()
    .claim()
    .accountsPartial({ market: mk, question, position: positionPda(mk, user), vault: ata(usdMint(), mk), userUsd: usdAta(user), tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();
}

// ---- 1v1 ----

export function createDuel(challenger: PublicKey, o: { id: number; marketId: number; side: number; stake: bigint; opponent: PublicKey; message: string }): Promise<TransactionInstruction> {
  const d = duelPda(o.id);
  return t()
    .createDuel(o.side, bn(o.stake), o.opponent, o.message)
    .accountsPartial({ ...programs, game: gamePda(), market: marketPda(o.marketId), duel: d, escrow: ata(usdMint(), d), usdMint: usdMint(), userUsd: usdAta(challenger), challenger })
    .instruction();
}
export function acceptDuel(user: PublicKey, d: DuelAcc): Promise<TransactionInstruction> {
  const key = new PublicKey(d.address);
  return t()
    .acceptDuel()
    .accountsPartial({ duel: key, market: new PublicKey(d.market), escrow: ata(usdMint(), key), userUsd: usdAta(user), opponent: user, tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();
}
export function cancelDuel(user: PublicKey, d: DuelAcc): Promise<TransactionInstruction> {
  const key = new PublicKey(d.address);
  return t().cancelDuel().accountsPartial({ duel: key, escrow: ata(usdMint(), key), userUsd: usdAta(user), challenger: user, tokenProgram: TOKEN_PROGRAM_ID }).instruction();
}
/** Permissionless once the market's question is final. */
export async function claimDuel(d: DuelAcc): Promise<TransactionInstruction> {
  const key = new PublicKey(d.address);
  const mk = await readOne<MarketAcc>(new PublicKey(d.market));
  if (!mk) throw new Error("market_missing");
  const opponent = d.opponent && d.opponent !== ZERO_KEY ? new PublicKey(d.opponent) : new PublicKey(d.challenger);
  return t()
    .claimDuel()
    .accountsPartial({
      duel: key, market: new PublicKey(d.market), question: new PublicKey(mk.value.question), escrow: ata(usdMint(), key),
      challengerUsd: usdAta(new PublicKey(d.challenger)), opponentUsd: usdAta(opponent), tokenProgram: TOKEN_PROGRAM_ID,
    })
    .instruction();
}

// ---- parlays ----

export async function placeParlay(owner: PublicKey, o: { week: number; legs: { market: PublicKey; side: number }[]; stake: bigint }): Promise<TransactionInstruction> {
  const g = await game(true);
  const pot = potPda(o.week);
  return t()
    .placeParlay(o.week, o.legs, bn(o.stake))
    .accountsPartial({ ...programs, game: gamePda(), parlay: parlayPda(g.parlayCount), pot, potVault: ata(usdMint(), pot), usdMint: usdMint(), userUsd: usdAta(owner), owner })
    .remainingAccounts(o.legs.map((l) => ro(l.market)))
    .instruction();
}
/** Permissionless: (market, question) per leg as remaining accounts. */
export function gradeParlay(p: ParlayAcc, legQuestions: PublicKey[]): Promise<TransactionInstruction> {
  return t()
    .gradeParlay()
    .accountsPartial({ parlay: new PublicKey(p.address), pot: potPda(p.week) })
    .remainingAccounts(p.legs.flatMap((l, i) => [ro(new PublicKey(l.market)), ro(legQuestions[i])]))
    .instruction();
}
export function claimParlay(p: ParlayAcc): Promise<TransactionInstruction> {
  const pot = potPda(p.week);
  return t()
    .claimParlay()
    .accountsPartial({ parlay: new PublicKey(p.address), pot, potVault: ata(usdMint(), pot), userUsd: usdAta(new PublicKey(p.owner)), tokenProgram: TOKEN_PROGRAM_ID })
    .instruction();
}

// ---- leagues ----

export function createLeague(owner: PublicKey, o: { id: number; name: string; private: boolean; codeHash: Uint8Array; entryFee: bigint; sealed: boolean; seasonEnd: number }): Promise<TransactionInstruction> {
  const l = leaguePda(o.id);
  return t()
    .createLeague(o.name, o.private, Array.from(o.codeHash), bn(o.entryFee), o.sealed, bn(o.seasonEnd))
    .accountsPartial({ ...programs, game: gamePda(), league: l, leagueVault: ata(usdMint(), l), usdMint: usdMint(), owner })
    .instruction();
}
export function joinLeague(user: PublicKey, leagueId: number, code: string): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  return t()
    .joinLeague(code)
    .accountsPartial({ league: l, member: memberPda(l, user), leagueVault: ata(usdMint(), l), userUsd: usdAta(user), user, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
    .instruction();
}
/** Owner, or anyone carrying a passed "next gameweek" proposal whose payload matches. */
export function setGameweek(signer: PublicKey, leagueId: number, gw: number, locksAt: number, fixtures: number[], proposal: PublicKey | null = null): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  return t()
    .setGameweek(gw, bn(locksAt), fixtures.map(bn))
    .accountsPartial({ league: l, gameweek: gameweekPda(l, gw), proposal, signer, systemProgram: SystemProgram.programId })
    .instruction();
}
const picksAccs = (user: PublicKey, leagueId: number, gw: number) => {
  const l = leaguePda(leagueId);
  return { league: l, member: memberPda(l, user), gameweek: gameweekPda(l, gw), picks: picksPda(l, gw, user), user, systemProgram: SystemProgram.programId };
};
export type Pred = { fixture: number; home: number; away: number };
export const submitPicks = (user: PublicKey, leagueId: number, gw: number, preds: Pred[]): Promise<TransactionInstruction> =>
  t().submitPicks(gw, preds.map((p) => ({ fixture: bn(p.fixture), home: p.home, away: p.away }))).accountsPartial(picksAccs(user, leagueId, gw)).instruction();
export const submitSealedPicks = (user: PublicKey, leagueId: number, gw: number, commitment: Uint8Array, ciphertext: Uint8Array): Promise<TransactionInstruction> =>
  t().submitSealedPicks(gw, Array.from(commitment), Buffer.from(ciphertext)).accountsPartial(picksAccs(user, leagueId, gw)).instruction();
export function revealPicks(signer: PublicKey, user: PublicKey, leagueId: number, gw: number, preds: Pred[], salt: Uint8Array): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  return t()
    .revealPicks(preds.map((p) => ({ fixture: bn(p.fixture), home: p.home, away: p.away })), Array.from(salt))
    .accountsPartial({ game: gamePda(), gameweek: gameweekPda(l, gw), picks: picksPda(l, gw, user), signer })
    .instruction();
}
/** Permissionless: the fixture question for each pred, in order, as remaining accounts. */
export function scorePicks(leagueId: number, gw: number, member: PublicKey, predFixtures: number[]): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  return t()
    .scorePicks()
    .accountsPartial({ picks: picksPda(l, gw, member), member: memberPda(l, member) })
    .remainingAccounts(predFixtures.map((f) => ro(fixtureQuestionPda(f))))
    .instruction();
}
/** Permissionless after season_end: every member account as remaining accounts. */
export function crown(leagueId: number, champion: PublicKey, members: PublicKey[]): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  return t()
    .crown()
    .accountsPartial({ league: l, leagueVault: ata(usdMint(), l), championUsd: usdAta(champion), tokenProgram: TOKEN_PROGRAM_ID })
    .remainingAccounts(members.map((m) => ro(memberPda(l, m))))
    .instruction();
}
export function propose(user: PublicKey, leagueId: number, n: number, kind: number, payload: Uint8Array, endsAt: number): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  return t()
    .propose(kind, Buffer.from(payload), bn(endsAt))
    .accountsPartial({ league: l, member: memberPda(l, user), proposal: proposalPda(l, n), user, systemProgram: SystemProgram.programId })
    .instruction();
}
export function voteProposal(user: PublicKey, leagueId: number, n: number, yes: boolean): Promise<TransactionInstruction> {
  const l = leaguePda(leagueId);
  const p = proposalPda(l, n);
  return t().voteProposal(yes).accountsPartial({ proposal: p, member: memberPda(l, user), ballot: ballotPda(p, user), user, systemProgram: SystemProgram.programId }).instruction();
}
export const closeProposal = (leagueId: number, n: number): Promise<TransactionInstruction> =>
  t().closeProposal().accountsPartial({ proposal: proposalPda(leaguePda(leagueId), n) }).instruction();

export const NO_OPPONENT = new PublicKey(ZERO_KEY);
