import { BN } from "@coral-xyz/anchor";
import { PublicKey, type GetProgramAccountsFilter } from "@solana/web3.js";
import { connection, RESOLVER_PROGRAM_ID, TERRACE_PROGRAM_ID } from "./config";
import { decodeAny, resolverProgram, terraceProgram } from "./program";

/*
 * Plain-JS views of the on-chain accounts. Anchor's decoded objects (BN, PublicKey) are normalised
 * to bigint and base58 strings. Every field is read through `n`/`s`/`b` helpers with fallbacks, so
 * when the real IDL lands with a slightly different field name only this file needs a tweak.
 */

type Raw = Record<string, unknown>;
const norm = (v: unknown): unknown => {
  if (v instanceof BN) return BigInt(String(v));
  if (v instanceof PublicKey) return v.toBase58();
  if (v instanceof Uint8Array) return v;
  if (Array.isArray(v)) return v.map(norm);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, norm(x)]));
  return v;
};
const pick = (r: Raw, keys: string[]) => {
  for (const k of keys) if (r[k] !== undefined) return r[k];
  return undefined;
};
const big = (r: Raw, ...keys: string[]) => {
  const v = pick(r, keys);
  return typeof v === "bigint" ? v : typeof v === "number" ? BigInt(v) : 0n;
};
const num = (r: Raw, ...keys: string[]) => Number(big(r, ...keys));
const str = (r: Raw, ...keys: string[]) => {
  const v = pick(r, keys);
  return typeof v === "string" ? v : "";
};
const bool = (r: Raw, ...keys: string[]) => !!pick(r, keys);
const bytes = (r: Raw, ...keys: string[]) => {
  const v = pick(r, keys);
  return v instanceof Uint8Array ? v : Array.isArray(v) ? Uint8Array.from(v as number[]) : new Uint8Array();
};
const bigs = (r: Raw, ...keys: string[]) => ((pick(r, keys) as unknown[]) ?? []).map((x) => (typeof x === "bigint" ? x : BigInt((x as number) ?? 0)));
export const ZERO_KEY = PublicKey.default.toBase58();

export type QuestionAcc = { address: string; id: Uint8Array; creator: string; kind: number; fixtureId: bigint; notBefore: number; createdAt: number; state: number; round: number; outcome: bigint; proposedAt: number; finalizedAt: number; disputer: string; bond: bigint; votes: { reporter: string; outcome: bigint }[]; rule: string };
export type FixtureAcc = { address: string; fixtureId: number; league: number; season: number; home: number; away: number; kickoff: number; updatedAt: number };
export type ResolverConfigAcc = { address: string; admin: string; reporters: string[]; quorum: number; disputeWindow: number; disputeBond: bigint; treasury: string; questionCount: number };

export type GameAcc = { address: string; admin: string; minter: string; usdMint: string; revealAuthority: string; marketCount: number; duelCount: number; leagueCount: number; parlayCount: number };
export type MarketAcc = { address: string; id: number; creator: string; question: string; fixtureId: number; kind: number; outcomes: number; closesAt: number; text: string; sealed: boolean; pools: bigint[]; bettors: number; room: number; createdAt: number };
export type PositionAcc = { address: string; market: string; user: string; stakes: bigint[]; sealedStake: bigint; claimed: boolean };
export type DuelAcc = { address: string; id: number; challenger: string; opponent: string; market: string; side: number; stake: bigint; accepted: boolean; settled: boolean; message: string; createdAt: number };
export type ParlayAcc = { address: string; id: number; owner: string; week: number; legs: { market: string; side: number }[]; stake: bigint; status: number; claimed: boolean };
export type PotAcc = { address: string; week: number; totalStake: bigint; winningStake: bigint; graded: number; parlayCount: number; closed: boolean };
export type LeagueAcc = { address: string; id: number; owner: string; name: string; private: boolean; codeHash: Uint8Array; entryFee: bigint; gameweek: number; members: number; pot: bigint; sealed: boolean; seasonEnd: number; proposals: number; ended: boolean; champion: string };
export type MemberAcc = { address: string; league: string; user: string; points: number; exact: number; results: number; joinedAt: number };
export type GameweekAcc = { address: string; league: string; gw: number; fixtures: number[]; locksAt: number; prize: bigint; entries: number; scored: number; paid: boolean };
export type PicksAcc = { address: string; league: string; gw: number; user: string; preds: { fixture: number; home: number; away: number }[]; sealed: boolean; scored: boolean; points: number; banker: number; joker: boolean; switched: boolean };
/** A member's once-a-season chips in a league: the gameweek each was played on (0 = unused). */
export type ChipsAcc = { address: string; league: string; user: string; jokerGw: number; switchGw: number };
export type ShieldPassAcc = { address: string; user: string; used: boolean; lastWeek: number };
export type ProposalAcc = { address: string; league: string; n: number; proposer: string; kind: number; payload: Uint8Array; yes: number; no: number; endsAt: number; passed: boolean; executed: boolean };
export type ClaimAcc = { address: string; user: string; total: bigint };

export type Chain = {
  at: number;
  game: GameAcc | null;
  resolverConfig: ResolverConfigAcc | null;
  questions: QuestionAcc[];
  fixtures: FixtureAcc[];
  markets: MarketAcc[];
  positions: PositionAcc[];
  duels: DuelAcc[];
  parlays: ParlayAcc[];
  pots: PotAcc[];
  leagues: LeagueAcc[];
  members: MemberAcc[];
  gameweeks: GameweekAcc[];
  picks: PicksAcc[];
  proposals: ProposalAcc[];
  claims: ClaimAcc[];
  chips: ChipsAcc[];
  /** Parlay addresses that are shielded. */
  shields: string[];
  shieldPasses: ShieldPassAcc[];
};

export const toQuestion = (address: string, r: Raw): QuestionAcc => ({
  address,
  id: bytes(r, "id"),
  creator: str(r, "creator"),
  kind: num(r, "kind"),
  fixtureId: big(r, "fixtureId"),
  notBefore: num(r, "notBefore"),
  createdAt: num(r, "createdAt"),
  state: num(r, "state"),
  round: num(r, "round"),
  outcome: big(r, "outcome"),
  proposedAt: num(r, "proposedAt"),
  finalizedAt: num(r, "finalizedAt"),
  disputer: str(r, "disputer"),
  bond: big(r, "bond"),
  votes: ((r.votes as Raw[]) ?? []).map((v) => ({ reporter: str(v, "reporter"), outcome: big(v, "outcome") })),
  rule: str(r, "rule"),
});
export const toFixture = (address: string, r: Raw): FixtureAcc => ({
  address,
  fixtureId: num(r, "fixtureId"),
  league: num(r, "league"),
  season: num(r, "season"),
  home: num(r, "home"),
  away: num(r, "away"),
  kickoff: num(r, "kickoff"),
  updatedAt: num(r, "updatedAt"),
});
export const toMarket = (address: string, r: Raw): MarketAcc => ({
  address,
  id: num(r, "id"),
  creator: str(r, "creator"),
  question: str(r, "question"),
  fixtureId: num(r, "fixtureId"),
  kind: num(r, "kind"),
  outcomes: num(r, "outcomes") || (num(r, "kind") === 1 ? 3 : 2),
  closesAt: num(r, "closesAt"),
  text: str(r, "text"),
  sealed: bool(r, "sealed"),
  pools: [...bigs(r, "pools"), 0n, 0n, 0n].slice(0, 3),
  bettors: num(r, "bettors"),
  room: num(r, "room"),
  createdAt: num(r, "createdAt"),
});
export const toPosition = (address: string, r: Raw): PositionAcc => ({
  address,
  market: str(r, "market"),
  user: str(r, "user", "owner"),
  stakes: [...bigs(r, "stakes"), 0n, 0n, 0n].slice(0, 3),
  sealedStake: big(r, "sealedStake"),
  claimed: bool(r, "claimed"),
});
export const toDuel = (address: string, r: Raw): DuelAcc => ({
  address,
  id: num(r, "id"),
  challenger: str(r, "challenger"),
  opponent: str(r, "opponent"),
  market: str(r, "market"),
  side: num(r, "side"),
  stake: big(r, "stake"),
  accepted: bool(r, "accepted"),
  settled: bool(r, "settled", "claimed"),
  message: str(r, "message"),
  createdAt: num(r, "createdAt"),
});
export const toLeague = (address: string, r: Raw): LeagueAcc => ({
  address,
  id: num(r, "id"),
  owner: str(r, "owner", "creator"),
  name: str(r, "name"),
  private: bool(r, "private", "isPrivate"),
  codeHash: bytes(r, "codeHash"),
  entryFee: big(r, "entryFee"),
  gameweek: num(r, "gameweek"),
  members: num(r, "members", "memberCount"),
  pot: big(r, "pot"),
  sealed: bool(r, "sealed"),
  seasonEnd: num(r, "seasonEnd"),
  proposals: num(r, "proposals"),
  champion: str(r, "champion"),
  ended: str(r, "champion") !== "" && str(r, "champion") !== ZERO_KEY,
});

function convert(name: string, address: string, raw: Raw, out: Chain) {
  const r = norm(raw) as Raw;
  switch (name) {
    case "question":
      return out.questions.push(toQuestion(address, r));
    case "fixture":
      return out.fixtures.push(toFixture(address, r));
    case "resolverConfig":
      out.resolverConfig = {
        address,
        admin: str(r, "admin"),
        reporters: ((r.reporters as string[]) ?? []).map(String),
        quorum: num(r, "quorum"),
        disputeWindow: num(r, "disputeWindow"),
        disputeBond: big(r, "disputeBond"),
        treasury: str(r, "treasury"),
        questionCount: num(r, "questionCount"),
      };
      return;
    case "gameConfig":
      out.game = {
        address,
        admin: str(r, "admin"),
        minter: str(r, "minter"),
        usdMint: str(r, "usdMint", "mint"),
        revealAuthority: str(r, "revealAuthority"),
        marketCount: num(r, "marketCount"),
        duelCount: num(r, "duelCount"),
        leagueCount: num(r, "leagueCount"),
        parlayCount: num(r, "parlayCount"),
      };
      return;
    case "market":
      return out.markets.push(toMarket(address, r));
    case "position":
      return out.positions.push(toPosition(address, r));
    case "duel":
      return out.duels.push(toDuel(address, r));
    case "parlay":
      return out.parlays.push({
        address,
        id: num(r, "id"),
        owner: str(r, "owner", "player"),
        week: num(r, "week"),
        legs: ((r.legs as Raw[]) ?? []).map((l) => ({ market: str(l, "market"), side: num(l, "side") })),
        stake: big(r, "stake"),
        status: num(r, "status"), // 0 open, 1 won, 2 lost
        claimed: bool(r, "claimed"),
      });
    case "pot":
      return out.pots.push({ address, week: num(r, "week"), totalStake: big(r, "totalStake"), winningStake: big(r, "winningStake"), graded: num(r, "graded"), parlayCount: num(r, "parlayCount"), closed: bool(r, "closed") });
    case "league":
      return out.leagues.push(toLeague(address, r));
    case "member":
      return out.members.push({ address, league: str(r, "league"), user: str(r, "user", "member"), points: num(r, "points"), exact: num(r, "exact"), results: num(r, "results"), joinedAt: num(r, "joinedAt") });
    case "gameweek":
      return out.gameweeks.push({
        address, league: str(r, "league"), gw: num(r, "gw", "gameweek"), fixtures: bigs(r, "fixtures").map(Number), locksAt: num(r, "locksAt"),
        prize: big(r, "prize"), entries: num(r, "entries"), scored: num(r, "scored"), paid: bool(r, "paid"),
      });
    case "picks":
      return out.picks.push({
        address,
        league: str(r, "league"),
        gw: num(r, "gw", "gameweek"),
        user: str(r, "user"),
        preds: ((r.preds as Raw[]) ?? []).map((p) => ({ fixture: num(p, "fixture", "fixtureId"), home: num(p, "home"), away: num(p, "away") })),
        sealed: bytes(r, "commitment").some((x) => x !== 0),
        scored: bool(r, "scored"),
        points: num(r, "points"),
        banker: num(r, "banker"),
        joker: bool(r, "joker"),
        switched: bool(r, "switched"),
      });
    case "chips":
      return out.chips.push({ address, league: str(r, "league"), user: str(r, "user"), jokerGw: num(r, "jokerGw"), switchGw: num(r, "switchGw") });
    case "shield":
      return out.shields.push(str(r, "parlay"));
    case "shieldPass":
      return out.shieldPasses.push({ address, user: str(r, "user"), used: bool(r, "used"), lastWeek: num(r, "lastWeek") });
    case "proposal":
      return out.proposals.push({ address, league: str(r, "league"), n: num(r, "n", "index"), proposer: str(r, "proposer"), kind: num(r, "kind"), payload: bytes(r, "payload"), yes: num(r, "yes"), no: num(r, "no"), endsAt: num(r, "endsAt"), passed: bool(r, "passed"), executed: bool(r, "executed") });
    case "faucetClaim":
      return out.claims.push({ address, user: str(r, "user"), total: big(r, "total") });
  }
}

export const emptyChain = (): Chain => ({
  at: Date.now(), game: null, resolverConfig: null, questions: [], fixtures: [], markets: [], positions: [], duels: [], parlays: [], pots: [],
  leagues: [], members: [], gameweeks: [], picks: [], proposals: [], claims: [], chips: [], shields: [], shieldPasses: [],
});

/** Every account of both programs (devnet scale: a few thousand at most), decoded. */
export async function readChain(): Promise<Chain> {
  const out = emptyChain();
  const conn = connection();
  const [t, r] = await Promise.all([
    conn.getProgramAccounts(TERRACE_PROGRAM_ID).catch(() => []),
    conn.getProgramAccounts(RESOLVER_PROGRAM_ID).catch(() => []),
  ]);
  const tp = terraceProgram(), rp = resolverProgram();
  for (const a of t) {
    const d = decodeAny(tp, a.account.data);
    if (d) convert(d.name, a.pubkey.toBase58(), d.data, out);
  }
  for (const a of r) {
    const d = decodeAny(rp, a.account.data);
    if (d) convert(d.name, a.pubkey.toBase58(), d.data, out);
  }
  return out;
}

/** One account of either program, decoded (client side, for fresh reads right after a write). */
export async function readOne<T>(address: PublicKey, which: "terrace" | "resolver" = "terrace"): Promise<{ name: string; value: T } | null> {
  const info = await connection().getAccountInfo(address);
  if (!info) return null;
  const d = decodeAny(which === "terrace" ? terraceProgram() : resolverProgram(), info.data);
  if (!d) return null;
  const out = emptyChain();
  convert(d.name, address.toBase58(), d.data, out);
  const list = Object.values(out).find((v) => Array.isArray(v) && v.length) as unknown[] | undefined;
  const value = list?.[0] ?? out.game ?? out.resolverConfig;
  return value ? { name: d.name, value: value as T } : null;
}

export type { GetProgramAccountsFilter };
