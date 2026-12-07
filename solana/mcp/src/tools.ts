/**
 * Every Terrace tool as a plain async function returning { text, data }. index.ts registers them on
 * the MCP server; tests can call them directly.
 *
 * Human in the loop: every tool that stakes money (challenge, accept, back, dispute) and the one that
 * creates resolver questions returns a preview and sends nothing unless called with confirm: true.
 */
import {
  binaryQuestionId, createQuestionIx, decodeFixture, describeOutcome, disputeIx, finalizeIx, fixturePda, fixtureQuestionId,
  hexId, KIND as QKIND, questionPda, STATE, VOID, type Question,
} from "@terrace/resolver-sdk";
import {
  APP_URL, ASSOCIATED_TOKEN_PROGRAM_ID, ata, BN, chainNow, challengeId, challengeLink, CLUSTER, checkStake, compileTake, connection,
  createdKeypair, discFilter, dollars, ensureFunds, explorer, fixtureName, fixtureQuestion, gameConfig, KEYPAIR_PATH, MAX_STAKE, matchInfo, me,
  memcmp, OFFSETS, onboard, P, program, PublicKey, questionAt, questionsAt, resolverConfig, RESOLVER_ID, RPC_URL, send, sol, SystemProgram,
  toBig, toNum, TOKEN_PROGRAM_ID, usdBalance, when,
} from "./chain";

export type Result = { text: string; data?: unknown };

// ---------------------------------------------------------------- market kinds and sides

export const KIND = { TAKE: 0, RESULT: 1, OVER25: 2, BTTS: 3 } as const;
const KIND_NAME = ["take", "Full-time result", "Over 2.5 goals", "Both teams to score"];
const SIDES: string[][] = [["yes", "no"], ["home win", "draw", "away win"], ["over 2.5", "under 2.5"], ["yes", "no"]];
export type SideWord = "yes" | "no" | "home" | "draw" | "away" | "over" | "under";

export function sideIndex(kind: number, side: SideWord): number {
  const s = side.toLowerCase();
  if (kind === KIND.RESULT) {
    const i = ["home", "draw", "away"].indexOf(s);
    if (i < 0) throw new Error('A full-time result market takes side "home", "draw" or "away".');
    return i;
  }
  if (kind === KIND.OVER25) {
    if (s === "over" || s === "yes") return 0;
    if (s === "under" || s === "no") return 1;
    throw new Error('An over 2.5 goals market takes side "over" or "under".');
  }
  if (s === "yes") return 0;
  if (s === "no") return 1;
  throw new Error('This market takes side "yes" or "no".');
}
const sideName = (kind: number, i: number) => SIDES[kind]?.[i] ?? `side ${i}`;
const otherSide = (kind: number, i: number) => (kind === KIND.RESULT ? `not ${sideName(kind, i)}` : sideName(kind, 1 - i));

/** The winning side for a market kind and a resolver outcome, as the program's winning_side works it out (null = void/refund). */
export function winningSide(kind: number, outcome: bigint): number | null {
  if (outcome === VOID) return null;
  if (kind === KIND.TAKE) return outcome === 1n ? 0 : outcome === 2n ? 1 : null;
  if ((outcome & (1n << 32n)) === 0n) return null;
  const h = Number((outcome >> 8n) & 0xffn), a = Number(outcome & 0xffn);
  return scoreSide(kind, h, a);
}
function scoreSide(kind: number, h: number, a: number): number | null {
  if (kind === KIND.RESULT) return h > a ? 0 : h === a ? 1 : 2;
  if (kind === KIND.OVER25) return h + a > 2 ? 0 : 1;
  if (kind === KIND.BTTS) return h > 0 && a > 0 ? 0 : 1;
  return null;
}

// ---------------------------------------------------------------- account shapes (Anchor-decoded)

type Big = { toString(): string };
type Market = { id: Big; creator: PublicKey; question: PublicKey; fixtureId: Big; kind: number; outcomes: number; closesAt: Big; sealed: boolean; room: Big; pools: Big[]; sealedPool: Big; bettors: number; text: string };
type Position = { market: PublicKey; user: PublicKey; stakes: Big[]; sealedStake: Big; claimed: boolean };
type Duel = { id: Big; challenger: PublicKey; opponent: PublicKey; market: PublicKey; side: number; stake: Big; accepted: boolean; settled: boolean; createdAt: Big; message: string };
type Located<T> = { publicKey: PublicKey; account: T };

const ZERO = PublicKey.default;
const isMe = (k: PublicKey) => k.equals(me);
const who = (k: PublicKey) => (isMe(k) ? "you" : k.toBase58());

async function fetchMarket(id: number | bigint): Promise<Market> {
  const m = await program.account.market.fetchNullable(P.market(id));
  if (!m) throw new Error(`There's no Terrace market #${id}.`);
  return m as Market;
}
async function fetchDuel(id: bigint): Promise<Duel> {
  const d = await program.account.duel.fetchNullable(P.duel(id));
  if (!d) throw new Error(`There's no Terrace challenge #${id}.`);
  return d as Duel;
}

async function kickoffOf(fixtureId: number): Promise<number> {
  const info = await connection.getAccountInfo(fixturePda(fixtureId, RESOLVER_ID));
  if (info) return Number(decodeFixture(new Uint8Array(info.data)).kickoff);
  const q = await questionAt(fixtureQuestion(fixtureId));
  if (q) return Number(q.notBefore);
  throw new Error(`Match ${fixtureId} isn't on Terrace (the resolver hasn't scheduled it). Pick one from terrace_matches.`);
}

function settledBy(q: Question | null): string {
  if (!q) return "the Terrace resolver";
  if (q.kind === QKIND.FIXTURE) return "the Terrace resolver's reporters, from the official final score";
  return q.rule.trim().startsWith("{") ? "the Terrace resolver's reporters, from official match data" : "the Terrace resolver's AI judge, after full time";
}

function questionStatus(q: Question | null): string {
  if (!q) return "unknown";
  const ans = describeOutcome(q.kind, q.outcome);
  if (q.state === STATE.FINAL) return `final: ${ans}`;
  if (q.state === STATE.PROPOSED) return `proposed: ${ans} (dispute window open)`;
  if (q.state === STATE.DISPUTED) return `disputed (reporters re-voting; proposal was ${ans})`;
  return "awaiting result";
}

/** What a position pays once its question is final, exactly as the program's claim does. */
function positionPayout(m: Market, p: Position, outcome: bigint): bigint {
  const pools = m.pools.map(toBig);
  const stakes = p.stakes.map(toBig);
  const total = pools.reduce((s, x) => s + x, 0n);
  const staked = stakes.reduce((s, x) => s + x, 0n);
  const w = winningSide(m.kind, outcome);
  if (w !== null && pools[w] > 0n) return (stakes[w] * total) / pools[w] + toBig(p.sealedStake);
  return staked + toBig(p.sealedStake);
}

// ---------------------------------------------------------------- reads

export async function account(): Promise<Result> {
  const [lamports, usd] = await Promise.all([connection.getBalance(me), usdBalance()]);
  let funding: string | undefined;
  if (usd === 0n) {
    const status = await onboard();
    funding = status === "ok" ? "Asked Terrace onboarding for test dollars." : `Couldn't get test dollars: ${status}.`;
  }
  const after = funding ? await usdBalance() : usd;
  const lamportsNow = funding ? await connection.getBalance(me) : lamports;
  return {
    text: `Your Terrace agent account (Solana ${CLUSTER}, test money only).${createdKeypair ? " A new keypair was created for it just now." : ""}`,
    data: {
      address: me.toBase58(),
      keypairFile: KEYPAIR_PATH,
      testDollars: dollars(after),
      sol: sol(lamportsNow),
      capPerBet: `$${MAX_STAKE}`,
      funding,
      note: lamportsNow < 0.02e9 ? `Needs a little devnet SOL for fees: send some to ${me.toBase58()} (https://faucet.solana.com).` : undefined,
      rpc: RPC_URL,
      app: APP_URL,
      explorer: explorer("address", me.toBase58()),
    },
  };
}

const LIVE = new Set(["1H", "HT", "2H", "ET", "BT", "P", "LIVE"]);

export async function matches(): Promise<Result> {
  const now = await chainNow();
  const fixtures = (await connection.getProgramAccounts(RESOLVER_ID, { filters: [discFilter("Fixture")] })).map((a) => decodeFixture(new Uint8Array(a.account.data)));
  const soon = fixtures.filter((f) => Number(f.kickoff) > now - 3 * 3600).sort((a, b) => Number(a.kickoff - b.kickoff)).slice(0, 40);
  const markets = (await program.account.market.all()) as Located<Market>[];
  const info = await matchInfo(soon.map((f) => Number(f.fixtureId)));
  const rows = soon.map((f) => {
    const id = Number(f.fixtureId);
    const m = info.get(id);
    const mine = markets.filter((x) => toNum(x.account.fixtureId) === id && toNum(x.account.closesAt) > now);
    const live = m?.status && LIVE.has(m.status);
    return {
      match: id,
      fixture: m ? `${m.home} v ${m.away}` : `match ${id} (teams ${f.home} v ${f.away})`,
      when: live ? `LIVE ${m?.elapsed ?? ""}'` : Number(f.kickoff) <= now ? "kicked off" : when(f.kickoff),
      score: m?.goals && m.goals.home !== null ? `${m.goals.home}-${m.goals.away}` : undefined,
      markets: mine.filter((x) => x.account.kind !== KIND.TAKE).map((x) => ({ market: toNum(x.account.id), type: KIND_NAME[x.account.kind] })),
      openTakes: mine.filter((x) => x.account.kind === KIND.TAKE).length || undefined,
    };
  });
  return { text: rows.length ? `${rows.length} matches on Terrace.` : "No upcoming matches on Terrace right now.", data: rows };
}

export async function previewTake({ take, match }: { take: string; match: number }): Promise<Result> {
  const kickoff = await kickoffOf(match);
  const c = await compileTake(take, match, kickoff);
  return {
    text: `Rule: ${c.reading}`,
    data: {
      match: await fixtureName(match),
      settledBy: c.byData ? "the Terrace resolver's reporters, from official match data" : "the Terrace resolver's AI judge, after full time",
      bettingCloses: when(c.closeTime),
      rule: c.rule,
    },
  };
}

export async function challengeDetails({ challenge }: { challenge: string }): Promise<Result> {
  const id = challengeId(challenge);
  const d = await fetchDuel(id);
  const m = (await program.account.market.fetch(d.market)) as Market;
  const q = await questionAt(m.question);
  const now = await chainNow();
  const closed = toNum(m.closesAt) <= now;
  const status = d.settled ? (d.accepted ? "settled" : "called off") : d.accepted ? "on" : closed ? "expired (nobody took it): the challenger can call it off for a refund" : "waiting for a taker";
  let winner: string | undefined;
  if (q && q.state === STATE.FINAL && d.accepted) {
    const w = winningSide(m.kind, q.outcome);
    winner = w === null ? "void: both stakes refunded" : w === d.side ? who(d.challenger) : who(d.opponent);
  }
  return {
    text: `Challenge #${id}: "${m.kind === KIND.TAKE ? m.text : `${KIND_NAME[m.kind]}: ${sideName(m.kind, d.side)}`}"`,
    data: {
      link: challengeLink(id),
      match: toNum(m.fixtureId) ? await fixtureName(toNum(m.fixtureId)) : undefined,
      market: toNum(m.id),
      message: d.message || undefined,
      challenger: who(d.challenger),
      challengerBacks: sideName(m.kind, d.side),
      takerBacks: otherSide(m.kind, d.side),
      openTo: d.accepted ? who(d.opponent) : d.opponent.equals(ZERO) ? "anyone with the link" : who(d.opponent),
      stakeEach: dollars(d.stake),
      winnerGets: dollars(toBig(d.stake) * 2n),
      status,
      settledBy: settledBy(q),
      rule: q && q.kind === QKIND.BINARY ? q.rule : undefined,
      bettingCloses: when(toNum(m.closesAt)),
      result: questionStatus(q),
      winner,
    },
  };
}

export async function openTakes(): Promise<Result> {
  const now = await chainNow();
  const takes = ((await program.account.market.all([memcmp(OFFSETS.market.KIND, [KIND.TAKE])])) as Located<Market>[])
    .filter((t) => toNum(t.account.closesAt) > now)
    .sort((a, b) => Number(toBig(b.account.pools[0]) + toBig(b.account.pools[1]) - toBig(a.account.pools[0]) - toBig(a.account.pools[1])))
    .slice(0, 20);
  const info = await matchInfo(takes.map((t) => toNum(t.account.fixtureId)));
  const rows = takes.map((t) => {
    const f = info.get(toNum(t.account.fixtureId));
    return {
      market: toNum(t.account.id),
      take: t.account.text,
      match: f ? `${f.home} v ${f.away}` : `match ${toNum(t.account.fixtureId)}`,
      backing: dollars(t.account.pools[0]),
      fading: dollars(t.account.pools[1]),
      sealed: t.account.sealed ? dollars(t.account.sealedPool) : undefined,
      fans: t.account.bettors,
      closes: when(toNum(t.account.closesAt)),
    };
  });
  return { text: rows.length ? `${rows.length} open takes.` : "No open takes right now: post one with terrace_challenge or terrace_resolver_create_question.", data: rows };
}

type Mine = { positions: Located<Position>[]; duels: Located<Duel>[]; markets: Map<string, Market>; questions: Map<string, Question> };

async function loadMine(): Promise<Mine> {
  const [positions, sent, received] = await Promise.all([
    program.account.position.all([memcmp(OFFSETS.position.USER, me.toBytes())]) as Promise<Located<Position>[]>,
    program.account.duel.all([memcmp(OFFSETS.duel.CHALLENGER, me.toBytes())]) as Promise<Located<Duel>[]>,
    program.account.duel.all([memcmp(OFFSETS.duel.OPPONENT, me.toBytes())]) as Promise<Located<Duel>[]>,
  ]);
  const duels = [...sent, ...received].sort((a, b) => toNum(b.account.id) - toNum(a.account.id));
  const marketKeys = [...new Map([...positions.map((p) => p.account.market), ...duels.map((d) => d.account.market)].map((k) => [k.toBase58(), k])).values()];
  const fetched = marketKeys.length ? ((await program.account.market.fetchMultiple(marketKeys)) as (Market | null)[]) : [];
  const markets = new Map<string, Market>();
  fetched.forEach((m, i) => m && markets.set(marketKeys[i].toBase58(), m));
  const questions = await questionsAt([...markets.values()].map((m) => m.question));
  return { positions, duels, markets, questions };
}

function positionRow(p: Position, m: Market, q: Question | null) {
  const stakes = p.stakes.map(toBig);
  const sides = stakes.map((s, i) => (s > 0n ? `${sideName(m.kind, i)} ${dollars(s)}` : "")).filter(Boolean);
  if (toBig(p.sealedStake) > 0n) sides.push(`sealed ${dollars(p.sealedStake)}`);
  const final = q?.state === STATE.FINAL;
  const pays = final ? positionPayout(m, p, q!.outcome) : 0n;
  const status = p.claimed ? "collected" : final ? (pays > 0n ? `ready to collect ${dollars(pays)}` : "lost") : questionStatus(q);
  return { market: toNum(m.id), what: m.kind === KIND.TAKE ? m.text : KIND_NAME[m.kind], fixture: toNum(m.fixtureId), you: sides.join(", "), status, collectible: !p.claimed && final && pays > 0n };
}

function duelRow(d: Duel, m: Market, q: Question | null, now: number) {
  const mineSide = isMe(d.challenger) ? sideName(m.kind, d.side) : otherSide(m.kind, d.side);
  const final = q?.state === STATE.FINAL;
  let status: string;
  let collectible = false;
  if (d.settled) {
    if (!d.accepted) status = "called off (stake returned)";
    else {
      const w = winningSide(m.kind, q!.outcome);
      status = w === null ? "void, refunded" : (w === d.side) === isMe(d.challenger) ? `won ${dollars(toBig(d.stake) * 2n)}` : "lost";
    }
  } else if (!d.accepted) {
    status = toNum(m.closesAt) <= now ? "nobody took it: ready to refund" : "waiting for a taker";
    collectible = isMe(d.challenger) && toNum(m.closesAt) <= now;
  } else if (final) {
    const w = winningSide(m.kind, q!.outcome);
    status = w === null ? "void: ready to refund" : (w === d.side) === isMe(d.challenger) ? `won: ready to collect ${dollars(toBig(d.stake) * 2n)}` : "lost";
    collectible = w === null || (w === d.side) === isMe(d.challenger);
  } else status = `on (${questionStatus(q)})`;
  return { challenge: toNum(d.id), link: challengeLink(toNum(d.id)), take: m.kind === KIND.TAKE ? m.text : `${KIND_NAME[m.kind]}: ${sideName(m.kind, d.side)}`, fixture: toNum(m.fixtureId), youBack: mineSide, stakeEach: dollars(d.stake), status, collectible };
}

export async function myBets(): Promise<Result> {
  const now = await chainNow();
  const mine = await loadMine();
  const challenges = mine.duels.map((d) => {
    const m = mine.markets.get(d.account.market.toBase58())!;
    return duelRow(d.account, m, mine.questions.get(m.question.toBase58()) ?? null, now);
  });
  const bets = mine.positions.map((p) => {
    const m = mine.markets.get(p.account.market.toBase58())!;
    return positionRow(p.account, m, mine.questions.get(m.question.toBase58()) ?? null);
  });
  const ready = [...challenges, ...bets].filter((x) => x.collectible).length;
  return {
    text: `${challenges.length} challenges, ${bets.length} market bets${ready ? `, ${ready} ready to collect (terrace_collect)` : ""}.`,
    data: { challenges: challenges.map(({ collectible, ...r }) => r), bets: bets.map(({ collectible, ...r }) => r) },
  };
}

export async function gameDay(): Promise<Result> {
  const now = await chainNow();
  const mine = await loadMine();
  type Line = { text: string; standing: "winning" | "losing" | "open" | "won" | "lost" | "refund"; stake: bigint; ifEnds: bigint | null };
  const groups = new Map<number, Line[]>();
  const fixtureIds = new Set<number>();
  for (const m of mine.markets.values()) fixtureIds.add(toNum(m.fixtureId));
  const [info, fxQs] = await Promise.all([matchInfo([...fixtureIds]), questionsAt([...fixtureIds].filter(Boolean).map((id) => fixtureQuestion(id)))]);
  const scoreOf = (fx: number): { h: number; a: number; source: string } | null => {
    const fq = fxQs.get(fixtureQuestion(fx).toBase58());
    if (fq && fq.state !== STATE.OPEN && fq.outcome !== VOID && (fq.outcome & (1n << 32n)) !== 0n)
      return { h: Number((fq.outcome >> 8n) & 0xffn), a: Number(fq.outcome & 0xffn), source: fq.state === STATE.FINAL ? "final" : "proposed" };
    const live = info.get(fx);
    if (live?.goals && live.goals.home !== null && live.goals.away !== null) return { h: live.goals.home, a: live.goals.away, source: live.status ?? "live" };
    return null;
  };
  const add = (fx: number, l: Line) => groups.set(fx, [...(groups.get(fx) ?? []), l]);

  for (const { account: p } of mine.positions) {
    if (p.claimed) continue;
    const m = mine.markets.get(p.market.toBase58())!;
    const q = mine.questions.get(m.question.toBase58()) ?? null;
    const fx = toNum(m.fixtureId);
    const stake = p.stakes.map(toBig).reduce((s, x) => s + x, 0n) + toBig(p.sealedStake);
    const row = positionRow(p, m, q);
    let w: number | null | undefined;
    if (q && q.state !== STATE.OPEN) w = winningSide(m.kind, q.outcome);
    else if (m.kind !== KIND.TAKE && Number(m.closesAt) <= now) {
      const s = scoreOf(fx);
      if (s) w = scoreSide(m.kind, s.h, s.a);
    }
    let standing: Line["standing"] = "open";
    let ifEnds: bigint | null = null;
    if (w === null) (standing = "refund"), (ifEnds = 0n);
    else if (w !== undefined) {
      const outcome = m.kind === KIND.TAKE ? (w === 0 ? 1n : 2n) : 0n;
      const pays = m.kind === KIND.TAKE ? positionPayout(m, p, outcome) : (() => {
        const pools = m.pools.map(toBig), total = pools.reduce((s, x) => s + x, 0n);
        return pools[w] > 0n ? (toBig(p.stakes[w]) * total) / pools[w] + toBig(p.sealedStake) : stake;
      })();
      ifEnds = pays - stake;
      standing = q?.state === STATE.FINAL ? (pays > 0n ? "won" : "lost") : pays > stake ? "winning" : pays < stake ? "losing" : "refund";
    }
    add(fx, { text: `${row.what}: ${row.you}. ${standing === "open" ? row.status : standing}${ifEnds !== null && ifEnds !== 0n ? ` (${ifEnds > 0n ? "+" : "-"}${dollars(ifEnds < 0n ? -ifEnds : ifEnds)})` : ""}`, standing, stake, ifEnds });
  }
  for (const { account: d } of mine.duels) {
    if (d.settled) continue;
    const m = mine.markets.get(d.market.toBase58())!;
    const q = mine.questions.get(m.question.toBase58()) ?? null;
    const fx = toNum(m.fixtureId);
    const row = duelRow(d, m, q, now);
    const stake = toBig(d.stake);
    let standing: Line["standing"] = "open";
    let ifEnds: bigint | null = null;
    if (d.accepted) {
      let w: number | null | undefined;
      if (q && q.state !== STATE.OPEN) w = winningSide(m.kind, q.outcome);
      else if (m.kind !== KIND.TAKE && Number(m.closesAt) <= now) {
        const s = scoreOf(fx);
        if (s) w = scoreSide(m.kind, s.h, s.a);
      }
      if (w === null) (standing = "refund"), (ifEnds = 0n);
      else if (w !== undefined) {
        const won = (w === d.side) === isMe(d.challenger);
        standing = q?.state === STATE.FINAL ? (won ? "won" : "lost") : won ? "winning" : "losing";
        ifEnds = won ? stake : -stake;
      }
    }
    add(fx, { text: `1v1 #${row.challenge} "${row.take}": you back ${row.youBack}, ${row.stakeEach} each. ${standing === "open" ? row.status : standing}`, standing, stake, ifEnds });
  }
  if (!groups.size) return { text: "Nothing on the line right now. Find a match with terrace_matches or a take with terrace_open_takes." };

  const order = [...groups.keys()].sort((a, b) => Number(!!scoreOf(b)) - Number(!!scoreOf(a)) || a - b);
  const lines: string[] = [];
  let riding = 0n, net = 0n, read = 0;
  for (const fx of order) {
    const s = scoreOf(fx);
    const live = info.get(fx);
    const name = fx ? await fixtureName(fx) : "No match";
    lines.push(`${name}${s ? ` ${s.h}-${s.a} (${s.source}${live?.elapsed ? ` ${live.elapsed}'` : ""})` : ""}`);
    for (const l of groups.get(fx)!) {
      lines.push(`  - ${l.text}`);
      riding += l.stake;
      if (l.ifEnds !== null) (net += l.ifEnds), read++;
    }
    lines.push("");
  }
  lines.push(`On the line: ${dollars(riding)} across ${order.length} ${order.length === 1 ? "game" : "games"}.`);
  if (read) lines.push(`If it all ends now: ${net >= 0n ? "+" : "-"}${dollars(net < 0n ? -net : net)}.`);
  lines.push("Readings are as it stands, never a result: the Terrace resolver settles every bet after full time and its dispute window. terrace_collect pays out what's final.");
  return { text: lines.join("\n") };
}

// ---------------------------------------------------------------- confirm gate

const NEEDS_CONFIRM = "Nothing has been sent. Show this to the user; if they say yes, call this tool again with the same arguments and confirm: true.";
const preview = (text: string, data: Record<string, unknown>): Result => ({ text: `PREVIEW, not placed yet.\n${text}\n\n${NEEDS_CONFIRM}`, data: { ...data, confirmRequired: true } });

// ---------------------------------------------------------------- writes

async function createMarketIx(kind: number, closesAt: number, room: number, text: string, question: PublicKey, fixture: PublicKey | null) {
  const game = await gameConfig();
  const marketId = toBig(game.marketCount);
  const market = P.market(marketId);
  const ix = await program.methods
    .createMarket(kind, new BN(closesAt), false, new BN(room), text)
    .accountsPartial({
      game: P.game(), market, vault: ata(market, game.usdMint), usdMint: game.usdMint, question, fixture,
      creator: me, tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    })
    .instruction();
  return { ix, marketId, market };
}

/** A binary question + take market for a take on a match (two transactions: a 600-byte rule can't share one with the market). */
async function listTake(text: string, match: number, rule: string, closesAt: number) {
  const nonce = BigInt(Date.now());
  const id = binaryQuestionId(me, nonce, rule);
  const question = questionPda(id, RESOLVER_ID);
  await send([createQuestionIx(me, { id, kind: QKIND.BINARY, fixtureId: match, notBefore: closesAt, rule }, RESOLVER_ID)]);
  for (let attempt = 0; ; attempt++) {
    const { ix, marketId, market } = await createMarketIx(KIND.TAKE, closesAt, match, text.slice(0, 200), question, null);
    try {
      const sig = await send([ix]);
      return { question, questionId: id, marketId, market, sig };
    } catch (e) {
      if (attempt >= 2 || !/got there first/.test((e as Error).message)) throw e;
    }
  }
}

export async function challenge(a: { take?: string; match?: number; market?: number; stake: number; side?: SideWord; opponent?: string; confirm?: boolean }): Promise<Result> {
  const stake = checkStake(a.stake);
  const now = await chainNow();
  let opponent = ZERO;
  if (a.opponent) {
    try {
      opponent = new PublicKey(a.opponent);
    } catch {
      throw new Error(`"${a.opponent}" isn't a Solana address.`);
    }
    if (opponent.equals(me)) throw new Error("You can't challenge yourself.");
  }
  let kind: number, side: number, text: string, rule: string | undefined, reading: string | undefined, closesAt: number, fixture: number;
  let existing: Market | undefined;
  if (a.market !== undefined) {
    existing = await fetchMarket(a.market);
    kind = existing.kind;
    side = sideIndex(kind, a.side ?? (kind === KIND.RESULT ? "home" : "yes"));
    text = existing.kind === KIND.TAKE ? existing.text : `${KIND_NAME[kind]}`;
    closesAt = toNum(existing.closesAt);
    fixture = toNum(existing.fixtureId);
    const q = await questionAt(existing.question);
    if (q?.kind === QKIND.BINARY) rule = q.rule;
    reading = settledBy(q);
  } else {
    if (!a.take || a.match === undefined) throw new Error("Give either take and match, or market.");
    const kickoff = await kickoffOf(a.match);
    const c = await compileTake(a.take, a.match, kickoff);
    kind = KIND.TAKE;
    side = sideIndex(kind, a.side ?? "yes");
    text = a.take.trim();
    rule = c.rule;
    reading = c.reading;
    closesAt = c.closeTime;
    fixture = a.match;
  }
  if (closesAt <= now + 30) throw new Error("Betting on that closes in under 30 seconds: too late for a 1v1.");
  const summary = {
    take: text,
    match: fixture ? await fixtureName(fixture) : undefined,
    market: a.market,
    rule: reading,
    youBack: sideName(kind, side),
    theyBack: otherSide(kind, side),
    stakeEach: dollars(stake),
    winnerGets: dollars(stake * 2n),
    openTo: opponent.equals(ZERO) ? "anyone with the link" : opponent.toBase58(),
    bettingCloses: when(closesAt),
  };
  if (!a.confirm) {
    return preview(`1v1 challenge: you back ${summary.youBack} on "${text}" for ${summary.stakeEach}; whoever accepts backs ${summary.theyBack} with the same. Winner takes ${summary.winnerGets}.`, summary);
  }

  await ensureFunds(stake, existing ? 0.01e9 : 0.03e9);
  let marketKey: PublicKey;
  let listed: { marketId: bigint; question: PublicKey } | undefined;
  if (existing) marketKey = P.market(a.market!);
  else {
    const l = await listTake(text, fixture, rule!, closesAt);
    marketKey = l.market;
    listed = { marketId: l.marketId, question: l.question };
  }
  const game = await gameConfig();
  let duelId = toBig(game.duelCount);
  let sig = "";
  for (let attempt = 0; ; attempt++) {
    const duel = P.duel(duelId);
    const ix = await program.methods
      .createDuel(side, new BN(String(stake)), opponent, text.slice(0, 140))
      .accountsPartial({
        game: P.game(), market: marketKey, duel, escrow: ata(duel, game.usdMint), usdMint: game.usdMint, userUsd: ata(me, game.usdMint),
        challenger: me, tokenProgram: TOKEN_PROGRAM_ID, associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
      })
      .instruction();
    try {
      sig = await send([ix]);
      break;
    } catch (e) {
      if (attempt >= 2 || !/got there first/.test((e as Error).message)) throw e;
      duelId = toBig((await gameConfig()).duelCount);
    }
  }
  const link = challengeLink(duelId);
  const invite = `I bet you ${summary.stakeEach} that ${side === 0 || kind === KIND.RESULT ? "" : "NOT: "}${kind === KIND.TAKE ? text : `${KIND_NAME[kind]}: ${sideName(kind, side)}`}. You say ${summary.theyBack}? Open ${link}, or paste the link into your Claude (with Terrace) and say accept. Winner takes ${summary.winnerGets}, settled by the Terrace resolver on Solana.`;
  return {
    text: `Challenge #${duelId} is live: ${link}\n\nSend your friend this:\n"${invite}"`,
    data: { challenge: Number(duelId), link, ...summary, listedMarket: listed ? Number(listed.marketId) : undefined, question: listed?.question.toBase58(), tx: sig, explorer: explorer("tx", sig) },
  };
}

export async function acceptChallenge({ challenge, confirm }: { challenge: string; confirm?: boolean }): Promise<Result> {
  const id = challengeId(challenge);
  const d = await fetchDuel(id);
  const m = (await program.account.market.fetch(d.market)) as Market;
  if (d.settled || d.accepted) throw new Error(`Challenge #${id} is ${d.settled ? (d.accepted ? "already settled" : "called off") : "already accepted"}, so it can't be accepted.`);
  if (isMe(d.challenger)) throw new Error("That's your own challenge: send the link to someone else.");
  if (!d.opponent.equals(ZERO) && !isMe(d.opponent)) throw new Error("That challenge was sent to someone else.");
  if (toNum(m.closesAt) <= (await chainNow())) throw new Error("Too late: betting on that has closed.");
  const stake = toBig(d.stake);
  checkStake(Number(stake) / 1e6);
  const q = await questionAt(m.question);
  const summary = {
    link: challengeLink(id),
    take: m.kind === KIND.TAKE ? m.text : `${KIND_NAME[m.kind]}: ${sideName(m.kind, d.side)}`,
    match: toNum(m.fixtureId) ? await fixtureName(toNum(m.fixtureId)) : undefined,
    rule: q?.kind === QKIND.BINARY ? q.rule : undefined,
    settledBy: settledBy(q),
    challengerBacks: sideName(m.kind, d.side),
    youBack: otherSide(m.kind, d.side),
    stakeEach: dollars(stake),
    winnerGets: dollars(stake * 2n),
    bettingCloses: when(toNum(m.closesAt)),
  };
  if (!confirm) return preview(`Accept challenge #${id}: you back ${summary.youBack} on "${summary.take}" with ${summary.stakeEach}. Winner takes ${summary.winnerGets}.`, summary);
  await ensureFunds(stake);
  const duel = P.duel(id);
  const mint = P.usdMint();
  const ix = await program.methods.acceptDuel().accountsPartial({ duel, market: d.market, escrow: ata(duel, mint), userUsd: ata(me, mint), opponent: me, tokenProgram: TOKEN_PROGRAM_ID }).instruction();
  const sig = await send([ix]);
  return {
    text: `You're on: challenge #${id}, you back ${summary.youBack} with ${summary.stakeEach}. Winner takes ${summary.winnerGets} once the resolver settles it; then run terrace_collect.`,
    data: { ...summary, tx: sig, explorer: explorer("tx", sig) },
  };
}

export async function callOff({ challenge }: { challenge: string }): Promise<Result> {
  const id = challengeId(challenge);
  const d = await fetchDuel(id);
  if (!isMe(d.challenger)) throw new Error("Only the challenger can call a challenge off.");
  if (d.accepted || d.settled) throw new Error(d.settled ? "That challenge is already over." : "It's been accepted: it can't be called off now.");
  const duel = P.duel(id);
  const mint = P.usdMint();
  const sig = await send([await program.methods.cancelDuel().accountsPartial({ duel, escrow: ata(duel, mint), userUsd: ata(me, mint), challenger: me, tokenProgram: TOKEN_PROGRAM_ID }).instruction()]);
  return { text: `Challenge #${id} is called off and your ${dollars(d.stake)} is back.`, data: { tx: sig } };
}

export async function back({ market, side, stake, confirm }: { market: number; side: SideWord; stake: number; confirm?: boolean }): Promise<Result> {
  const amount = checkStake(stake);
  const m = await fetchMarket(market);
  if (toNum(m.closesAt) <= (await chainNow())) throw new Error("Too late: that market has closed.");
  const s = sideIndex(m.kind, side);
  const pools = m.pools.map(toBig);
  const total = pools.reduce((x, y) => x + y, 0n) + amount;
  const ifWins = (amount * total) / (pools[s] + amount);
  const summary = {
    market,
    what: m.kind === KIND.TAKE ? m.text : KIND_NAME[m.kind],
    match: toNum(m.fixtureId) ? await fixtureName(toNum(m.fixtureId)) : undefined,
    side: sideName(m.kind, s),
    stake: dollars(amount),
    pools: Object.fromEntries(pools.slice(0, m.outcomes).map((p, i) => [sideName(m.kind, i), dollars(p)])),
    ifItWinsNow: `${dollars(ifWins)} back (pari-mutuel: the final pools decide)`,
    closes: when(toNum(m.closesAt)),
  };
  if (!confirm) return preview(`Put ${summary.stake} on ${summary.side} in market #${market} ("${summary.what}").`, summary);
  await ensureFunds(amount, 0.005e9);
  const mk = P.market(market);
  const mint = P.usdMint();
  const ix = await program.methods
    .bet(s, new BN(String(amount)))
    .accountsPartial({ market: mk, position: P.position(mk, me), vault: ata(mk, mint), userUsd: ata(me, mint), user: me, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId })
    .instruction();
  const sig = await send([ix]);
  return { text: `${s === 0 && m.kind !== KIND.RESULT ? "Backed" : "Placed"} ${summary.side} on market #${market} with ${summary.stake}.`, data: { ...summary, tx: sig, explorer: explorer("tx", sig) } };
}

export async function collect(): Promise<Result> {
  const now = await chainNow();
  let mine = await loadMine();
  const cfg = await resolverConfig();
  const done: string[] = [];
  const skipped: string[] = [];
  const run = async (label: string, build: () => Promise<import("@solana/web3.js").TransactionInstruction>) => {
    try {
      await send([await build()]);
      done.push(label);
    } catch (e) {
      skipped.push(`${label}: ${(e as Error).message}`);
    }
  };
  // Finalizing is permissionless: push through any question whose dispute window has passed.
  const ripe = [...mine.questions.entries()].filter(([, q]) => q.state === STATE.PROPOSED && Number(q.proposedAt + cfg.disputeWindow) <= now);
  for (const [addr] of ripe) await run(`finalized question ${addr.slice(0, 6)}…`, async () => finalizeIx(new PublicKey(addr), RESOLVER_ID));
  if (ripe.length) mine = await loadMine();

  const mint = P.usdMint();
  for (const { publicKey, account: p } of mine.positions) {
    if (p.claimed) continue;
    const m = mine.markets.get(p.market.toBase58())!;
    const q = mine.questions.get(m.question.toBase58());
    if (q?.state !== STATE.FINAL) continue;
    const pays = positionPayout(m, p, q.outcome);
    if (pays === 0n) continue; // a losing position pays nothing: no need to spend a fee closing it
    await run(`market #${toNum(m.id)} "${m.kind === KIND.TAKE ? m.text : KIND_NAME[m.kind]}" (${dollars(pays)})`, () =>
      program.methods.claim().accountsPartial({ market: p.market, question: m.question, position: publicKey, vault: ata(p.market, mint), userUsd: ata(me, mint), tokenProgram: TOKEN_PROGRAM_ID }).instruction(),
    );
  }
  for (const { publicKey, account: d } of mine.duels) {
    if (d.settled) continue;
    const m = mine.markets.get(d.market.toBase58())!;
    const q = mine.questions.get(m.question.toBase58());
    if (d.accepted && q?.state === STATE.FINAL) {
      const w = winningSide(m.kind, q.outcome);
      const result = w === null ? "void: both stakes refunded" : (w === d.side) === isMe(d.challenger) ? `you won ${dollars(toBig(d.stake) * 2n)}` : "you lost: paid out to the winner";
      await run(`1v1 #${toNum(d.id)} (${result})`, () =>
        program.methods
          .claimDuel()
          .accountsPartial({ duel: publicKey, market: d.market, question: m.question, escrow: ata(publicKey, mint), challengerUsd: ata(d.challenger, mint), opponentUsd: ata(d.opponent, mint), tokenProgram: TOKEN_PROGRAM_ID })
          .instruction(),
      );
    } else if (!d.accepted && isMe(d.challenger) && toNum(m.closesAt) <= now) {
      await run(`refund for untaken 1v1 #${toNum(d.id)}`, () =>
        program.methods.cancelDuel().accountsPartial({ duel: publicKey, escrow: ata(publicKey, mint), userUsd: ata(me, mint), challenger: me, tokenProgram: TOKEN_PROGRAM_ID }).instruction(),
      );
    }
  }
  const usd = await usdBalance();
  if (!done.length && !skipped.length) return { text: `Nothing to collect yet. Balance: ${dollars(usd)}.` };
  return { text: `Collected ${done.length}${skipped.length ? `, ${skipped.length} not ready` : ""}. Balance: ${dollars(usd)}.`, data: { collected: done, notReady: skipped.length ? skipped : undefined } };
}

// ---------------------------------------------------------------- the open resolver

export type QuestionRef = { question?: string; market?: number; match?: number; challenge?: string };

async function resolveQuestion(r: QuestionRef): Promise<PublicKey> {
  if (r.question) {
    try {
      return new PublicKey(r.question);
    } catch {
      if (/^[0-9a-f]{64}$/i.test(r.question)) return questionPda(Uint8Array.from(Buffer.from(r.question, "hex")), RESOLVER_ID);
      throw new Error(`"${r.question}" isn't a question address (base58) or id (64 hex).`);
    }
  }
  if (r.market !== undefined) return (await fetchMarket(r.market)).question;
  if (r.challenge) return ((await program.account.market.fetch((await fetchDuel(challengeId(r.challenge))).market)) as Market).question;
  if (r.match !== undefined) return fixtureQuestion(r.match);
  throw new Error("Say which question: question (address or id), market, challenge, or match (its final-score question).");
}

const KIND_Q = ["fixture (final score)", "binary (yes/no)", "numeric"];
const ago = (s: number) => (s < 90 ? `${s}s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`);

export async function resolverQuestion(r: QuestionRef): Promise<Result> {
  const address = await resolveQuestion(r);
  const [q, cfg, now] = await Promise.all([questionAt(address), resolverConfig(), chainNow()]);
  if (!q) throw new Error(`No resolver question at ${address.toBase58()}.`);
  const tally = new Map<string, number>();
  for (const v of q.votes) tally.set(describeOutcome(q.kind, v.outcome), (tally.get(describeOutcome(q.kind, v.outcome)) ?? 0) + 1);
  let dispute: Record<string, unknown> | undefined;
  let next: string;
  if (q.state === STATE.OPEN) next = Number(q.notBefore) > now ? `Reporters can answer from ${when(q.notBefore)} (in ${ago(Number(q.notBefore) - now)}).` : `Waiting for ${cfg.quorum} of ${cfg.reporters.length} reporters to agree.`;
  else if (q.state === STATE.PROPOSED) {
    const closes = Number(q.proposedAt + cfg.disputeWindow);
    const left = closes - now;
    dispute = { windowClosesAt: when(closes), secondsLeft: Math.max(0, left), bond: sol(cfg.disputeBond) };
    next = left > 0 ? `Anyone can dispute for the next ${ago(left)} by posting a ${sol(cfg.disputeBond)} bond (terrace_resolver_dispute). Otherwise it becomes final.` : "The dispute window has passed: anyone can finalize it (terrace_collect does).";
  } else if (q.state === STATE.DISPUTED) {
    dispute = { disputer: who(q.disputer), bond: sol(q.bond), disputedAnswer: describeOutcome(q.kind, q.outcome), round: q.round };
    next = `Escalation round: the next ${cfg.quorum} agreeing reporter votes are final. If they differ from ${describeOutcome(q.kind, q.outcome)}, the disputer gets the bond back; if not, it goes to the treasury.`;
  } else next = `Final${q.finalizedAt ? ` since ${when(q.finalizedAt)}` : ""}. Markets on it can pay out (terrace_collect).`;
  return {
    text: `Question ${address.toBase58()}: ${q.stateName}${q.state !== STATE.OPEN ? `, ${describeOutcome(q.kind, q.outcome)}` : ""}. ${next}`,
    data: {
      address: address.toBase58(),
      id: hexId(q.id),
      kind: KIND_Q[q.kind] ?? q.kind,
      match: q.fixtureId ? await fixtureName(q.fixtureId) : undefined,
      fixtureId: q.fixtureId ? Number(q.fixtureId) : undefined,
      rule: q.rule,
      creator: who(q.creator),
      answerableFrom: when(q.notBefore),
      state: q.stateName,
      answer: q.state === STATE.OPEN ? undefined : describeOutcome(q.kind, q.outcome),
      round: q.round,
      votes: q.votes.map((v) => ({ reporter: v.reporter.toBase58(), outcome: describeOutcome(q.kind, v.outcome) })),
      tally: Object.fromEntries(tally),
      quorum: `${cfg.quorum} of ${cfg.reporters.length} reporters`,
      dispute,
      next,
      explorer: explorer("address", address.toBase58()),
    },
  };
}

export async function resolverDispute(r: QuestionRef & { confirm?: boolean }): Promise<Result> {
  const address = await resolveQuestion(r);
  const [q, cfg, now] = await Promise.all([questionAt(address), resolverConfig(), chainNow()]);
  if (!q) throw new Error(`No resolver question at ${address.toBase58()}.`);
  if (q.state !== STATE.PROPOSED) throw new Error(`That question is ${q.stateName}: only a proposed answer can be disputed.`);
  const closes = Number(q.proposedAt + cfg.disputeWindow);
  if (closes <= now) throw new Error("Too late: the dispute window has closed.");
  const summary = {
    question: address.toBase58(),
    rule: q.rule,
    match: q.fixtureId ? await fixtureName(q.fixtureId) : undefined,
    proposedAnswer: describeOutcome(q.kind, q.outcome),
    bond: sol(cfg.disputeBond),
    windowClosesIn: ago(closes - now),
    howItWorks: `The proposal is set aside and reporters vote again; ${cfg.quorum} agreeing votes are final. If the final answer differs from ${describeOutcome(q.kind, q.outcome)}, your bond comes back; if it matches, the bond goes to the resolver treasury.`,
  };
  if (!r.confirm) return preview(`Dispute the proposed answer "${summary.proposedAnswer}" with a ${summary.bond} bond.`, summary);
  await ensureFunds(0n, Number(cfg.disputeBond));
  const sig = await send([disputeIx(me, address, RESOLVER_ID)]);
  return { text: `Disputed. Reporters will vote again on ${address.toBase58()}; your ${summary.bond} bond comes back if they overturn "${summary.proposedAnswer}".`, data: { ...summary, tx: sig, explorer: explorer("tx", sig) } };
}

export async function resolverCreateQuestion(a: { match: number; kind?: "binary" | "numeric" | "fixture"; take?: string; rule?: string; listMarket?: boolean; confirm?: boolean }): Promise<Result> {
  const kind = a.kind ?? "binary";
  const kickoff = await kickoffOf(a.match);
  const now = await chainNow();
  let id: Uint8Array, rule: string, notBefore: number, reading: string;
  if (kind === "fixture") {
    id = fixtureQuestionId(a.match);
    rule = "FT score";
    notBefore = kickoff;
    reading = "The full-time score (extra time and penalties excluded), reported by the resolver's reporters.";
    if (await questionAt(questionPda(id, RESOLVER_ID))) throw new Error(`Match ${a.match} already has its final-score question.`);
  } else {
    if (a.take) {
      const c = await compileTake(a.take, a.match, kickoff);
      rule = c.rule;
      notBefore = c.closeTime;
      reading = c.reading;
    } else if (a.rule) {
      rule = a.rule.trim();
      notBefore = kickoff;
      reading = rule.startsWith("{") ? "A data rule the reporters evaluate from match data." : "Plain text, answered by the resolver's AI judge after full time.";
    } else throw new Error("Give a take (plain words, compiled for you) or a rule.");
    if (Buffer.byteLength(rule) > 600) throw new Error("Rules are 600 bytes at most.");
    id = binaryQuestionId(me, BigInt(Date.now()), rule);
  }
  const listMarket = kind === "binary" && a.listMarket !== false;
  if (listMarket && notBefore <= now + 30) throw new Error("That take's betting would close in under 30 seconds: too late to list it.");
  const address = questionPda(id, RESOLVER_ID);
  const summary = {
    match: await fixtureName(a.match),
    kind: kind === "fixture" ? KIND_Q[0] : kind === "binary" ? KIND_Q[1] : KIND_Q[2],
    rule,
    reading,
    answerableFrom: when(notBefore),
    listsTakeMarket: listMarket ? `yes: fans can back or fade "${a.take ?? rule}" until ${when(notBefore)}` : "no",
    cost: "rent for the new accounts (about 0.01–0.02 SOL); no stake",
  };
  if (!a.confirm) return preview(`Create a ${summary.kind} resolver question on ${summary.match}.`, summary);
  await ensureFunds(0n, 0.02e9);
  let sig: string;
  let marketId: bigint | undefined;
  if (listMarket) {
    const l = await listTake((a.take ?? rule).slice(0, 200), a.match, rule, notBefore);
    // listTake derives its own id (fresh nonce), so report the one it made
    sig = l.sig;
    marketId = l.marketId;
    const q = await questionAt(l.question);
    return {
      text: `Question ${l.question.toBase58()} is on the resolver, listed as take market #${marketId}.`,
      data: { ...summary, question: l.question.toBase58(), id: q ? hexId(q.id) : undefined, market: Number(marketId), tx: sig, explorer: explorer("address", l.question.toBase58()) },
    };
  }
  sig = await send([createQuestionIx(me, { id, kind: kind === "fixture" ? QKIND.FIXTURE : kind === "binary" ? QKIND.BINARY : QKIND.NUMERIC, fixtureId: a.match, notBefore, rule }, RESOLVER_ID)]);
  return { text: `Question ${address.toBase58()} is on the resolver.`, data: { ...summary, question: address.toBase58(), id: hexId(id), tx: sig, explorer: explorer("address", address.toBase58()) } };
}
