"use client";
import { PublicKey } from "@solana/web3.js";
import { sha256 } from "@noble/hashes/sha256";
import bs58 from "bs58";
import { envelope, fromHex, picksCommitment, sealPicks, openPicks } from "@shared/sealed";
import type { Keys, Send } from "./account";
import { query } from "./indexer";
import { toUnits, type Money } from "./play";
import { FanError } from "./errors";
import * as ix from "./solana/ix";
import { connection, TERRACE_PROGRAM_ID } from "./solana/config";
import { decodeAny, terraceProgram } from "./solana/program";
import { emptyChain, readOne, toFixture, toLeague, type FixtureAcc, type GameweekAcc, type LeagueAcc, type MemberAcc, type PicksAcc } from "./solana/accounts";
import { chipsPda, fixturePda, fixtureQuestionPda, leaguePda, marketPda, memberPda, picksPda, proposalPda, Q_STATE } from "./solana/pda";
import { resolverProgram } from "./solana/program";
import { BN } from "@coral-xyz/anchor";
import { contestId as toContestId, uncontest, unproposal, unvid } from "./solana/vid";

/*
 * Leagues on Solana: League, Member, Gameweek and Picks accounts of the terrace program, read with
 * getProgramAccounts + memcmp on the league key. The screens were written for the Monad contracts'
 * shape (a league with numbered "contests"), so readLeague builds that shape: contest id =
 * league id × 1000 + gameweek. Scoring is fixed on chain (exact score 3, right result 1).
 */

export type Rules = { exactPoints: number; resultPoints: number; featuredPoints: number; sealedPicks: boolean; jokers: boolean; votingPeriod: number; quorumPct: number };
export const DEFAULT_RULES: Rules = { exactPoints: 3, resultPoints: 1, featuredPoints: 2, sealedPicks: false, jokers: false, votingPeriod: 86_400, quorumPct: 0 };
const WEEK = 7 * 86_400;
const MAX_GAMEWEEKS = 38;

const disc = (name: string) => {
  const a = terraceProgram().idl.accounts?.find((x) => x.name === name);
  return a ? bs58.encode(Uint8Array.from(a.discriminator)) : "";
};
async function byLeague<T>(name: "member" | "gameweek" | "picks", league: PublicKey): Promise<T[]> {
  const list = await connection().getProgramAccounts(TERRACE_PROGRAM_ID, {
    filters: [{ memcmp: { offset: 0, bytes: disc(name) } }, { memcmp: { offset: 8, bytes: league.toBase58() } }],
  });
  const out = emptyChain();
  const program = terraceProgram();
  for (const a of list) {
    const d = decodeAny(program, a.account.data);
    if (!d) continue;
    const r = d.data as Record<string, unknown>;
    const s = (k: string) => String(r[k]?.toString?.() ?? "");
    const n = (k: string) => Number(r[k]?.toString?.() ?? 0);
    if (name === "member") out.members.push({ address: a.pubkey.toBase58(), league: s("league"), user: s("user"), points: n("points"), exact: n("exact"), results: n("results"), joinedAt: n("joinedAt") });
    if (name === "gameweek")
      out.gameweeks.push({
        address: a.pubkey.toBase58(), league: s("league"), gw: n("gw"), fixtures: ((r.fixtures as { toString(): string }[]) ?? []).map((x) => Number(x.toString())), locksAt: n("locksAt"),
        prize: BigInt(s("prize") || "0"), entries: n("entries"), scored: n("scored"), paid: !!r.paid,
      });
    if (name === "picks")
      out.picks.push({
        address: a.pubkey.toBase58(), league: s("league"), gw: n("gw"), user: s("user"),
        preds: ((r.preds as Record<string, { toString(): string }>[]) ?? []).map((p) => ({ fixture: Number(p.fixture.toString()), home: Number(p.home.toString()), away: Number(p.away.toString()) })),
        sealed: ((r.commitment as number[]) ?? []).some((b) => b !== 0), scored: !!r.scored, points: n("points"),
        banker: n("banker"), joker: !!r.joker, switched: !!r.switched,
      });
  }
  return (name === "member" ? out.members : name === "gameweek" ? out.gameweeks : out.picks) as T[];
}

/** Which fixtures have a final result (resolver fixture questions). */
async function finalFixtures(ids: number[]): Promise<Set<number>> {
  const keys = ids.map((f) => fixtureQuestionPda(f));
  const infos = keys.length ? await connection().getMultipleAccountsInfo(keys) : [];
  const out = new Set<number>();
  infos.forEach((info, i) => {
    // Question layout: state u8 at offset 97 (see the resolver SDK).
    if (info && info.data[97] === Q_STATE.FINAL) out.add(ids[i]);
  });
  return out;
}

export type Contest = {
  id: bigint; creator: string; token: string; leagueId: bigint; prizePool: bigint; entryFee: bigint; lockTime: bigint; sealed_: boolean;
  finalized: boolean; unrevealed: number; fixtureIds: bigint[]; entrants: string[]; picks: PicksAcc[]; allFinal: boolean;
  /** Gameweek prize (raw tUSD) for the top scorer(s), and whether it has been paid. */
  prize: bigint; paid: boolean;
};

export async function readLeague(id: bigint | number) {
  const key = leaguePda(Number(id));
  const info = await connection().getAccountInfo(key);
  if (!info) throw new FanError("No league here.");
  const d = decodeAny(terraceProgram(), info.data);
  if (!d) throw new FanError("No league here.");
  const norm = (v: unknown): unknown =>
    v instanceof BN ? BigInt(String(v)) : v instanceof PublicKey ? v.toBase58() : Array.isArray(v) ? v.map(norm) : v && typeof v === "object" && !(v instanceof Uint8Array) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)])) : v;
  const l: LeagueAcc = toLeague(key.toBase58(), norm(d.data) as Record<string, unknown>);
  const [members, gws, picks] = await Promise.all([byLeague<MemberAcc>("member", key), byLeague<GameweekAcc>("gameweek", key), byLeague<PicksAcc>("picks", key)]);
  gws.sort((a, b) => a.gw - b.gw);
  members.sort((a, b) => a.joinedAt - b.joinedAt);
  const finals = await finalFixtures([...new Set(gws.flatMap((g) => g.fixtures))]);
  const mint = ix.usdMint().toBase58();
  const contests: Contest[] = gws.map((g) => {
    const entries = picks.filter((p) => p.gw === g.gw);
    const allFinal = g.fixtures.every((f) => finals.has(f));
    return {
      id: BigInt(toContestId(l.id, g.gw)), creator: l.owner, token: mint, leagueId: BigInt(l.id), prizePool: g.prize, prize: g.prize, paid: g.paid, entryFee: 0n, lockTime: BigInt(g.locksAt),
      sealed_: l.sealed, finalized: allFinal && entries.every((e) => e.scored), unrevealed: entries.filter((e) => e.sealed).length,
      fixtureIds: g.fixtures.map(BigInt), entrants: entries.map((e) => e.user), picks: entries, allFinal,
    };
  });
  const seasonOver = l.seasonEnd <= Date.now() / 1000;
  return {
    creator: l.owner, token: mint, governed: true, name: l.name, season: 2026, gameweeks: seasonOver ? contests.length : Math.max(contests.length + 1, MAX_GAMEWEEKS),
    maxMembers: 10_000, isPrivate: l.private, ended: l.ended, entryFee: l.entryFee, prizePool: l.pot,
    inviteCodeHash: l.private ? "0x" + Buffer.from(l.codeHash).toString("hex") : `0x${"0".repeat(64)}`,
    contestIds: contests.map((c) => c.id), members: members.map((m) => m.user), memberRows: members, contests, seasonEnd: l.seasonEnd, proposals: l.proposals, champion: l.champion, raw: l,
  };
}
export type LeagueData = Awaited<ReturnType<typeof readLeague>>;

export async function leagueRules(leagueId: bigint | number): Promise<Rules> {
  const l = await ix.league(Number(leagueId));
  return { ...DEFAULT_RULES, sealedPicks: !!l?.sealed, jokers: true };
}
export async function gameweekScoring(_contestId: bigint | number) {
  return { exact: 3, result: 1 };
}
export const setRules = async (_send: Send, _leagueId: bigint, _rules: Rules) => {
  throw new FanError("Scoring is fixed this season: exact score 3, right result 1.");
};
/** Chips a member has played this season in a league: the gameweek of each (0 = still to play). */
export async function chipsOf(leagueId: bigint | number, member: string): Promise<{ jokerGw: number; switchGw: number }> {
  const c = await readOne<{ jokerGw: number; switchGw: number }>(chipsPda(leaguePda(Number(leagueId)), new PublicKey(member)));
  return { jokerGw: c?.value.jokerGw ?? 0, switchGw: c?.value.switchGw ?? 0 };
}
/** The gameweek (contest id) the member's joker is on, or null. */
export async function jokerOf(leagueId: bigint, member: string): Promise<bigint | null> {
  const { jokerGw } = await chipsOf(leagueId, member);
  return jokerGw ? BigInt(toContestId(Number(leagueId), jokerGw)) : null;
}
/**
 * Play the Joker on a gameweek (picks must be in, before its first kickoff). If it's on a later
 * gameweek that hasn't started, it moves here in the same transaction.
 */
export async function playJoker(send: Send, contestId: bigint, me: string) {
  const { leagueId, gw } = uncontest(contestId);
  const { jokerGw } = await chipsOf(leagueId, me);
  if (jokerGw === gw) return;
  if (!(await hasEntered(contestId, me))) throw new FanError("Put your picks in first, then play the joker on them.");
  return send({
    label: "setJoker",
    ixs: async (user) => [...(jokerGw ? [await ix.setJoker(user, leagueId, jokerGw, false)] : []), await ix.setJoker(user, leagueId, gw, true)],
  });
}
/** Take the joker back off a gameweek before its first kickoff. */
export const unplayJoker = (send: Send, contestId: bigint) => {
  const { leagueId, gw } = uncontest(contestId);
  return send({ label: "setJoker", ixs: async (user) => [await ix.setJoker(user, leagueId, gw, false)] });
};

export const randomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("");
const codeHash = (code: string) => sha256(new TextEncoder().encode(code));

/** Make a league and join it (the owner is a member like anyone else). Returns its id. */
export async function createLeague(
  send: Send,
  o: { name: string; gameweeks: number; maxMembers?: number; money?: Money; entry: number; isPrivate: boolean; governed?: boolean; code: string; rules: Rules },
): Promise<bigint> {
  let id = 0;
  await send({
    label: "createLeague",
    dollars: o.entry,
    ixs: async (me) => {
      id = (await ix.game(true)).leagueCount;
      const seasonEnd = Math.floor(Date.now() / 1000) + Math.max(1, o.gameweeks) * WEEK;
      return [
        ...(await ix.ensureAta(me, me)),
        await ix.createLeague(me, { id, name: o.name.slice(0, 40), private: o.isPrivate, codeHash: o.isPrivate ? codeHash(o.code) : new Uint8Array(32), entryFee: toUnits(o.entry), sealed: o.rules.sealedPicks || o.isPrivate, seasonEnd }),
        await ix.joinLeague(me, id, o.code),
      ];
    },
  });
  return BigInt(id);
}

export async function joinLeague(send: Send, owner: string, leagueId: bigint | number, code: string) {
  const l = await ix.league(Number(leagueId));
  if (!l) throw new FanError("No league here.");
  if (await readOne(ix_member(Number(leagueId), owner))) throw new FanError("You're already in this league.");
  if (l.ended) throw new FanError("This season is over.");
  if (l.private && Buffer.from(codeHash(code)).toString("hex") !== Buffer.from(l.codeHash).toString("hex"))
    throw new FanError(code ? "That invite code doesn't match. Check it with whoever invited you." : "This league is invite only: enter the code you were sent.");
  return send({ label: "joinLeague", dollars: Number(l.entryFee) / 1e6, ixs: async (me) => [...(await ix.ensureAta(me, me)), await ix.joinLeague(me, Number(leagueId), code)] });
}
const ix_member = (leagueId: number, user: string) => memberPda(leaguePda(leagueId), new PublicKey(user));

// ---- picks ----

const SALT_NOTE = (league: number, gw: number) => `picks:${league}:${gw}`;
async function saltFor(keys: Keys, league: number, gw: number) {
  const secret = await keys.secret();
  return sha256(new Uint8Array([...secret, ...new TextEncoder().encode(SALT_NOTE(league, gw))]));
}
async function selfBoxKey(keys: Keys) {
  const { x25519 } = await import("@noble/curves/ed25519");
  const sk = sha256(new Uint8Array([...(await keys.secret()), ...new TextEncoder().encode("self-box")]));
  return { sk, pk: x25519.getPublicKey(sk) };
}
const OWN = "terrace.sealedPicks";

/**
 * Gameweek picks. Sealed leagues put only a commitment on chain; the picks travel encrypted to the
 * resolver's reveal key (opened after kickoff) and to the fan's own key (read back on any device).
 */
export async function submitPicks(send: Send, keys: Keys, contestId: bigint | number, sealed: boolean, home: number[], away: number[], banker = 0) {
  const { leagueId, gw } = uncontest(contestId);
  const l = await readLeague(leagueId);
  const c = l.contests.find((x) => Number(x.id) === Number(contestId));
  if (!c) throw new FanError("That gameweek isn't set yet.");
  const preds = c.fixtureIds.map((f, i) => ({ fixture: f, home: home[i] ?? 0, away: away[i] ?? 0 }));
  const fixtures = c.fixtureIds.map(Number);
  if (banker && !fixtures.includes(banker)) banker = 0;
  if (!sealed) return send({ label: "submitPicks", ixs: async (me) => [await ix.submitPicks(me, leagueId, gw, preds.map((p) => ({ ...p, fixture: Number(p.fixture) })), banker, fixtures)] });
  const revealHex = process.env.NEXT_PUBLIC_REVEAL_PUBLIC_KEY;
  if (!revealHex) throw new FanError("Sealed picks aren't open yet. Try again soon.");
  const salt = await saltFor(keys, leagueId, gw);
  const picks = { preds, banker: BigInt(banker), salt };
  const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));
  const self = await selfBoxKey(keys);
  const ciphertext = envelope(sealPicks(fromHex(revealHex), picks, rand), sealPicks(self.pk, picks, rand));
  try {
    const all = JSON.parse(localStorage.getItem(OWN) || "{}");
    all[`${leagueId}-${gw}`] = { home, away, banker };
    localStorage.setItem(OWN, JSON.stringify(all));
  } catch {}
  return send({ label: "submitSealedPicks", ixs: async (me) => [await ix.submitSealedPicks(me, leagueId, gw, picksCommitment(picks), ciphertext)] });
}

/** Your sealed picks: from this device, or opened from the indexed submission with your own key. */
export async function ownSealedPicks(keys: Keys, contestId: bigint | number): Promise<{ home: number[]; away: number[]; banker?: number } | null> {
  const { leagueId, gw } = uncontest(contestId);
  try {
    const own = JSON.parse(localStorage.getItem(OWN) || "{}")[`${leagueId}-${gw}`];
    if (own) return own;
  } catch {}
  try {
    const res = await fetch(`/api/sealed?league=${leagueId}&gw=${gw}&user=${keys.address}`);
    const { ciphertext } = (await res.json()) as { ciphertext?: string };
    if (!ciphertext) return null;
    const { unwrap } = await import("@shared/sealed");
    const self = unwrap(fromHex(ciphertext)).self;
    if (!self) return null;
    const opened = openPicks((await selfBoxKey(keys)).sk, self);
    return opened ? { home: opened.preds.map((p) => p.home), away: opened.preds.map((p) => p.away), banker: Number(opened.banker ?? 0n) } : null;
  } catch {
    return null;
  }
}

// ---- gameweeks ----

async function kickoffs(fixtureIds: number[]) {
  const infos = await connection().getMultipleAccountsInfo(fixtureIds.map((f) => fixturePda(f)));
  return infos.map((info, i) => {
    if (!info) throw new FanError("One of those matches isn't open for picks yet.");
    const d = decodeAny(resolverProgram(), info.data);
    const r = d?.data as Record<string, { toString(): string }>;
    const f: FixtureAcc = toFixture(fixturePda(fixtureIds[i]).toBase58(), Object.fromEntries(Object.entries(r).map(([k, v]) => [k, BigInt(v.toString())])));
    return f.kickoff;
  });
}
const gwPayload = (gw: number, locksAt: number, fixtures: number[], prize: bigint) => {
  // borsh (u16, i64, Vec<u64>, u64): what set_gameweek checks a passed proposal against.
  const out = new Uint8Array(2 + 8 + 4 + 8 * fixtures.length + 8);
  const v = new DataView(out.buffer);
  v.setUint16(0, gw, true);
  v.setBigInt64(2, BigInt(locksAt), true);
  v.setUint32(10, fixtures.length, true);
  fixtures.forEach((f, i) => v.setBigUint64(14 + 8 * i, BigInt(f), true));
  v.setBigUint64(14 + 8 * fixtures.length, prize, true);
  return out;
};
const readGwPayload = (hex: string) => {
  const b = fromHex(hex);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const n = v.getUint32(10, true);
  const prize = b.byteLength >= 14 + 8 * n + 8 ? v.getBigUint64(14 + 8 * n, true) : 0n;
  return { gw: v.getUint16(0, true), locksAt: Number(v.getBigInt64(2, true)), fixtures: Array.from({ length: n }, (_, i) => Number(v.getBigUint64(14 + 8 * i, true))), prize };
};

/**
 * Each gameweek's prize: half the pot is shared out week by week, the other half waits for the
 * champion. So this week gets (pot left) / (2 × weeks left in the season).
 */
export function weeklyPrize(pot: bigint, seasonEnd: number, now = Math.floor(Date.now() / 1000)): bigint {
  if (pot <= 0n) return 0n;
  const weeksLeft = BigInt(Math.max(1, Math.ceil((seasonEnd - now) / WEEK)));
  return pot / (2n * weeksLeft);
}

/** The owner sets the next gameweek: up to 10 matches, each locking at its own kickoff, and its prize. */
export async function addGameweek(send: Send, leagueId: bigint | number, fixtureIds: (bigint | number)[]) {
  const l = await ix.league(Number(leagueId));
  if (!l) throw new FanError("No league here.");
  const fx = fixtureIds.map(Number).slice(0, 10);
  const locksAt = Math.min(...(await kickoffs(fx)));
  const prize = weeklyPrize(l.pot, l.seasonEnd);
  return send({ label: "setGameweek", ixs: async (me) => [await ix.setGameweek(me, Number(leagueId), l.gameweek + 1, locksAt, fx, prize)] });
}

/** Add up a gameweek: score every revealed entry whose matches are final (anyone can). */
export async function finalizeGameweek(send: Send, contestId: bigint | number) {
  const { leagueId, gw } = uncontest(contestId);
  const l = await readLeague(leagueId);
  const c = l.contests.find((x) => Number(x.id) === Number(contestId));
  if (!c) throw new FanError("That gameweek isn't set yet.");
  if (!c.allFinal) throw new FanError("Not every result is in yet. Check back after the final whistle.");
  const todo = c.picks.filter((p) => !p.scored && !p.sealed);
  if (!todo.length) throw new FanError(c.picks.some((p) => p.sealed) ? "Sealed picks are still being opened. Check back in a few minutes." : "Already added up.");
  for (let i = 0; i < todo.length; i += 4) {
    const batch = todo.slice(i, i + 4);
    await send({ label: "scorePicks", ixs: async () => Promise.all(batch.map((p) => ix.scorePicks(leagueId, gw, new PublicKey(p.user), p.preds.map((x) => x.fixture)))) });
  }
  await payGameweek(send, contestId).catch(() => {}); // the prize follows once everyone's added up
}

/** Pay a gameweek's prize to its top scorer(s), once every entry is scored (anyone can). */
export async function payGameweek(send: Send, contestId: bigint | number) {
  const { leagueId, gw } = uncontest(contestId);
  const l = await readLeague(leagueId);
  const c = l.contests.find((x) => Number(x.id) === Number(contestId));
  if (!c || c.paid || !c.picks.length || c.picks.some((p) => !p.scored)) return;
  const top = Math.max(...c.picks.map((p) => p.points));
  const winners = top > 0 ? c.picks.filter((p) => p.points === top).map((p) => new PublicKey(p.user)) : [];
  return send({
    label: "payGameweek",
    ixs: async (me) => [
      ...(await Promise.all(winners.map((w) => ix.ensureAta(me, w)))).flat(),
      await ix.payGameweek(leagueId, gw, c.picks.map((p) => new PublicKey(p.user)), winners),
    ],
  });
}

/** Crown the champion after the season (most points, then exact scores, then who joined first). Pays the pot. */
export async function endSeason(send: Send, leagueId: bigint | number) {
  const l = await readLeague(leagueId);
  if (l.seasonEnd > Date.now() / 1000) throw new FanError(`The season ends ${new Date(l.seasonEnd * 1000).toLocaleDateString()}.`);
  const best = [...l.memberRows].sort((a, b) => b.points - a.points || b.exact - a.exact || a.joinedAt - b.joinedAt)[0];
  if (!best) throw new FanError("Nobody's in this league yet.");
  return send({
    label: "crown",
    ixs: async (me) => [...(await ix.ensureAta(me, new PublicKey(best.user))), await ix.crown(Number(leagueId), new PublicKey(best.user), l.memberRows.map((m) => new PublicKey(m.user)))],
  });
}

// ---- governance ----

const VOTE_FOR = 86_400;
export async function proposeGameweek(send: Send, leagueId: bigint | number, fixtureIds: (bigint | number)[]) {
  const l = await ix.league(Number(leagueId));
  if (!l) throw new FanError("No league here.");
  const fx = fixtureIds.map(Number).slice(0, 10);
  const locksAt = Math.min(...(await kickoffs(fx)));
  const endsAt = Math.min(Math.floor(Date.now() / 1000) + VOTE_FOR, locksAt - 600);
  if (endsAt <= Date.now() / 1000) throw new FanError("Too close to kickoff for a vote. Pick later matches.");
  const prize = weeklyPrize(l.pot, l.seasonEnd);
  return send({ label: "propose", ixs: async (me) => [await ix.propose(me, Number(leagueId), l.proposals, 0, gwPayload(l.gameweek + 1, locksAt, fx, prize), endsAt)] });
}
export async function proposeFeature(send: Send, leagueId: bigint | number, marketId: bigint | number | string) {
  const l = await ix.league(Number(leagueId));
  if (!l) throw new FanError("No league here.");
  const payload = marketPda(unvid(marketId).marketId).toBytes();
  return send({ label: "propose", ixs: async (me) => [await ix.propose(me, Number(leagueId), l.proposals, 1, payload, Math.floor(Date.now() / 1000) + VOTE_FOR)] });
}
export const proposeRules = async (_send: Send, _leagueId: bigint, _rules: Rules) => {
  throw new FanError("Scoring is fixed this season: exact score 3, right result 1.");
};
export const vote = (send: Send, proposalId: bigint | number, support: boolean) => {
  const { leagueId, n } = unproposal(proposalId);
  return send({ label: "voteProposal", ixs: async (me) => [await ix.voteProposal(me, leagueId, n, support)] });
};
/** Close a vote; a passed "next gameweek" vote also sets the gameweek it carried. */
export async function executeProposal(send: Send, proposalId: bigint | number) {
  const { leagueId, n } = unproposal(proposalId);
  const p = await query<{ Proposal_by_pk: { kind: number; payload: string; passed: boolean; yes: number; no: number } | null }>(
    `query P($id: String!) { Proposal_by_pk(id: $id) { kind payload passed yes no } }`,
    { id: String(proposalId) },
  );
  const prop = p.Proposal_by_pk;
  if (!prop) throw new FanError("That vote has gone.");
  return send({
    label: "executeProposal",
    ixs: async (me) => {
      const out = [];
      if (!prop.passed) out.push(await ix.closeProposal(leagueId, n));
      if (prop.kind === 0 && (prop.passed || prop.yes > prop.no)) {
        const g = readGwPayload(prop.payload);
        out.push(await ix.setGameweek(me, leagueId, g.gw, g.locksAt, g.fixtures, g.prize, proposalPda(leaguePda(leagueId), n)));
      }
      return out;
    },
  });
}
export function proposedRules(_payload: string): Rules | null {
  return null;
}

// ---- tables ----

export async function table(leagueId: bigint | number, _members?: readonly string[]) {
  const rows = await byLeague<MemberAcc>("member", leaguePda(Number(leagueId)));
  return rows.map((m) => ({ member: m.user, points: m.points })).sort((a, b) => b.points - a.points);
}
/** Gameweek points for every member (scored entries; unscored count 0 until added up). */
export async function gameweekTable(contestId: bigint | number, members: readonly string[], _finalized?: boolean) {
  const { leagueId, gw } = uncontest(contestId);
  const picks = (await byLeague<PicksAcc>("picks", leaguePda(leagueId))).filter((p) => p.gw === gw);
  return members.map((m) => ({ member: m, points: picks.find((p) => p.user === m)?.points ?? 0 })).sort((a, b) => b.points - a.points);
}
export const contestScore = async (contestId: bigint | number, member: string) => (await gameweekTable(contestId, [member]))[0]?.points ?? 0;

/** Market wins don't count toward league tables on Solana (tables are picks only). Kept for the screens. */
export type MarketWin = { gameweek: number; marketId: bigint; member: string; featured: boolean; points: number };
export async function pendingMarketWins(..._args: unknown[]): Promise<MarketWin[]> {
  return [];
}
export async function countMarketWins(_send: Send, _leagueId: bigint, _wins: MarketWin[]) {}

/** Markets the league voted to feature (passed "feature a take" votes). */
export async function featuredMarkets(leagueId: number) {
  const d = await query<{ Proposal: { payload: string; executed: boolean }[] }>(
    `query F($l: String!) { Proposal(where: { kind: { _eq: 1 }, league_id: { _eq: $l }, executed: { _eq: true } }) { payload executed } }`,
    { l: String(leagueId) },
  );
  const keys = d.Proposal.map((p) => new PublicKey(fromHex(p.payload)).toBase58());
  if (!keys.length) return new Set<string>();
  const m = await query<{ Market: { id: string; address: string }[] }>(`query M($a: [String!]) { Market(where: { address: { _in: $a } }) { id address } }`, { a: keys });
  return new Set(m.Market.map((x) => x.id));
}
/** The market (app id) a "feature a take" vote is about. */
export async function featuredIdOf(payloadHex: string) {
  try {
    const key = new PublicKey(fromHex(payloadHex)).toBase58();
    const m = await query<{ Market: { id: string }[] }>(`query M($a: String!) { Market(where: { address: { _eq: $a } }, limit: 1) { id } }`, { a: key });
    return m.Market[0]?.id ?? "";
  } catch {
    return "";
  }
}

export async function hasEntered(contestId: bigint | number, player: string) {
  const { leagueId, gw } = uncontest(contestId);
  return !!(await connection().getAccountInfo(picksPda(leaguePda(leagueId), gw, new PublicKey(player))));
}
export async function getPick(contestId: bigint | number, player: string, fixtureId: bigint | number) {
  const { leagueId, gw } = uncontest(contestId);
  const p = await readOne<PicksAcc>(picksPda(leaguePda(leagueId), gw, new PublicKey(player)));
  const pred = p?.value.preds.find((x) => x.fixture === Number(fixtureId));
  return { set: !!pred, home: pred?.home ?? 0, away: pred?.away ?? 0 };
}

/*
 * Only a hash of a league's invite code lives on chain, so each device keeps the codes it has seen
 * (made the league, opened an invite link, joined with a code) to put back into every share.
 */
const CODES = "terrace.leagueCodes";
export function rememberCode(leagueId: number | bigint, code: string) {
  if (!code) return;
  try {
    const all = JSON.parse(localStorage.getItem(CODES) || "{}");
    all[String(leagueId)] = code.toUpperCase();
    localStorage.setItem(CODES, JSON.stringify(all));
  } catch {}
}
export function rememberedCode(leagueId: number | bigint): string {
  try {
    return JSON.parse(localStorage.getItem(CODES) || "{}")[String(leagueId)] ?? "";
  } catch {
    return "";
  }
}

/** The short code fans share: "L12-ABCD" (league 12, invite code ABCD). */
export const leagueCode = (leagueId: number | bigint, code: string) => `L${leagueId}${code ? `-${code}` : ""}`;

/** Reads "L12-ABCD", "12 ABCD" or a pasted invite link back into a league id and code. */
export function parseInvite(input: string): { leagueId: number; code: string } | null {
  const s = input.trim();
  const link = s.match(/\/l\/(\d+)(?:\?code=([A-Za-z0-9]+))?/);
  if (link) return { leagueId: Number(link[1]), code: (link[2] ?? "").toUpperCase() };
  const short = s.match(/^L?(\d+)(?:[\s-]+([A-Za-z0-9]{3,12}))?$/i);
  if (short) return { leagueId: Number(short[1]), code: (short[2] ?? "").toUpperCase() };
  return null;
}

/** "1st", "2nd", "3rd", "11th". */
export function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
}

