import "server-only";
import { standardAnswer } from "@/lib/outcome";
import { decodeScore, M_KIND, Q_STATE, VOID } from "@/lib/solana/pda";
import { contestId, proposalId, stdKind, uiOf, vid } from "@/lib/solana/vid";
import { ZERO_KEY, type Chain, type MarketAcc, type QuestionAcc } from "@/lib/solana/accounts";
import { usdMint } from "@/lib/solana/ix";
import { AGENTS } from "@/lib/agentList";
import type { ChainEvent } from "./chainIndex";
import type { BackRow, ChatRow, FollowRow } from "./social";

/*
 * Builds the tables the UI queries (the same entity names and fields the Monad build's Envio
 * indexer served: Market, Bet, Question, Matchup, Parlay, League, Player, FeedItem, ...) from
 * Solana accounts, the decoded instruction log and the off-chain chat. engine.ts runs the UI's
 * GraphQL over these rows, so every screen reads exactly what it read before.
 */

export type Row = Record<string, unknown> & { id: string };
export type Db = Record<string, Row[]>;

const s = (v: unknown) => String(v);
const now = () => Math.floor(Date.now() / 1000);

// ---- Terrace Points (same rules as the Monad indexer, see monad/indexer/src/points.ts) ----
const SEASON0_END = 1796083200;
const POINTS = {
  WELCOME: 100, DAILY: 10, STREAK_3: 30, STREAK_7: 100, TAKE: 5, TAKE_BACKED: 5, BACKED_A_TAKE: 2, TAKE_LISTED: 25, BET: 10,
  BET_ON_YOUR_TAKE: 5, WIN: 20, CHALLENGE: 15, CHALLENGE_ACCEPTED: 15, CHALLENGE_TAKEN: 25, PARLAY: 5, LEAGUE_CREATED: 50,
  LEAGUE_JOINED: 25, LEAGUE_MEMBER: 10, PICKS: 15, VOTE: 5, PROPOSAL: 10, INVITE: 100,
} as const;
type Reason = keyof typeof POINTS;

function newPlayer(id: string): Row {
  const agent = AGENTS.get(id);
  return {
    id, isAgent: !!agent, operator: null, metadataURI: agent ? `data:application/json,${encodeURIComponent(JSON.stringify({ name: agent }))}` : null,
    points: "0", results: 0, wins: 0, winRateBps: 0, streak: 0, badge: 0, predictions: 0, correctResults: 0, exactScores: 0, titles: 0,
    messages: 0, takesListed: 0, takesWon: 0, takesSettled: 0, backersReceived: 0, terracePoints: "0", firstSeen: null,
    lastActiveDay: 0, dayStreak: 0, dayMessages: 0, invitesLanded: 0, followers: 0, following: 0,
  };
}

type Action = { ts: number; key: string; run: () => void };

export function buildDb(chain: Chain, events: ChainEvent[], social: { messages: ChatRow[]; backs: BackRow[]; follows: FollowRow[] }): Db {
  const t = now();
  const mint = usdMint().toBase58();
  const questions = new Map(chain.questions.map((q) => [q.address, q]));
  const fxQuestion = new Map<number, QuestionAcc>();
  for (const q of chain.questions) if (q.kind === 0) fxQuestion.set(Number(q.fixtureId), q);
  const marketByAddr = new Map(chain.markets.map((m) => [m.address, m]));

  // ---- fixtures ----
  const Fixture: Row[] = [];
  const fixtureIds = new Set<number>([...chain.fixtures.map((f) => f.fixtureId), ...chain.markets.filter((m) => m.fixtureId).map((m) => m.fixtureId)]);
  const kickoffOf = new Map(chain.fixtures.map((f) => [f.fixtureId, f.kickoff]));
  const fixtureState = (id: number) => {
    const q = fxQuestion.get(id);
    if (!q || q.state !== Q_STATE.FINAL) return { state: 0, homeGoals: 0, awayGoals: 0 };
    const sc = decodeScore(q.outcome);
    return q.outcome === VOID || !sc ? { state: 2, homeGoals: 0, awayGoals: 0 } : { state: 1, homeGoals: sc.home, awayGoals: sc.away };
  };
  for (const id of fixtureIds) Fixture.push({ id: s(id), kickoff: s(kickoffOf.get(id) ?? marketKickoff(chain.markets, id)), ...fixtureState(id) });
  const fixtureRow = new Map(Fixture.map((f) => [Number(f.id), f]));

  // ---- messages / rooms (chat) ----
  const takeOf = new Map<string, MarketAcc>(); // message id -> market made from it
  for (const m of chain.markets) if (m.kind === M_KIND.TAKE && m.room) takeOf.set(s(m.room), m);

  // ---- questions & markets (virtual: see lib/solana/vid.ts) ----
  const Question: Row[] = [];
  const Market: Row[] = [];
  const answerOf = (m: MarketAcc, sub: number): number => {
    const q = questions.get(m.question);
    if (m.kind === M_KIND.TAKE) {
      if (!q || q.state !== Q_STATE.FINAL) return 0;
      return q.outcome === 1n ? 1 : q.outcome === 2n ? 2 : 3;
    }
    const f = fixtureState(m.fixtureId);
    return standardAnswer(stdKind(m.kind, sub), 2, f);
  };
  const sealedPool = new Map<string, bigint>();
  for (const p of chain.positions) sealedPool.set(p.market, (sealedPool.get(p.market) ?? 0n) + p.sealedStake);
  const virtualMarkets = (m: MarketAcc) => (m.kind === M_KIND.RESULT ? [1, 2, 3] : [0]);
  for (const m of chain.markets) {
    const q = questions.get(m.question);
    const fx = fixtureRow.get(m.fixtureId);
    const total = m.pools.reduce((a, b) => a + b, 0n);
    for (const sub of virtualMarkets(m)) {
      const id = s(vid(m.id, sub));
      const yes = m.kind === M_KIND.RESULT ? m.pools[sub - 1] : m.pools[0];
      const no = m.kind === M_KIND.RESULT ? total - yes : m.pools[1];
      const rule = q?.rule ?? "";
      const inPlay = m.kind === M_KIND.TAKE && fx && m.closesAt > Number(fx.kickoff);
      Question.push({
        id, fixture_id: m.fixtureId ? s(m.fixtureId) : null, kind: stdKind(m.kind, sub), line: m.kind === M_KIND.OVER25 ? 2 : 0,
        closeTime: s(m.closesAt), creator: m.creator, text: m.kind === M_KIND.TAKE ? m.text : "", spec: rule.trim().startsWith("{") ? rule : null,
        answer: answerOf(m, sub), address: m.question, state: q?.state ?? 0, rule, market: m.address,
      });
      Market.push({
        id, question_id: id, token: mint, creator: m.creator, feeBps: 0, isSealed: m.sealed, isFlash: !!inPlay,
        yesPool: s(yes), noPool: s(no), sealedPool: s(sealedPool.get(m.address) ?? 0n), volume: s(total), bettors: m.bettors,
        take_id: m.kind === M_KIND.TAKE && m.room ? s(m.room) : null, createdAt: s(m.createdAt), address: m.address, chainId: m.id, chainKind: m.kind,
      });
    }
  }

  // ---- bets (positions) ----
  const Bet: Row[] = [];
  const claimedAt = new Map<string, number>(); // position market+user -> claim ts (from events)
  for (const e of events) if (e.ix === "claim" && e.accounts.position) claimedAt.set(e.accounts.position, e.ts);
  for (const p of chain.positions) {
    const m = marketByAddr.get(p.market);
    if (!m) continue;
    const total = m.pools.reduce((a, b) => a + b, 0n);
    const q = questions.get(m.question);
    const final = q?.state === Q_STATE.FINAL;
    const win = final ? winningSide(m, q!) : undefined;
    p.stakes.forEach((stake, side) => {
      if (stake === 0n) return;
      const ui = uiOf(m.id, m.kind, side);
      let result: number | null = null, payout: string | null = null;
      if (p.claimed && final) {
        if (win === null || m.pools[win!] === 0n) (result = 0), (payout = s(stake));
        else if (win === side) (result = 1), (payout = s((stake * total) / m.pools[side]));
        else (result = 2), (payout = "0");
      }
      Bet.push({ id: `${ui.v}-${p.user}${p.stakes.filter((x) => x > 0n).length > 1 && m.kind !== M_KIND.RESULT ? `-${side}` : ""}`, market_id: s(ui.v), bettor: p.user, side: ui.side, stake: s(stake), isSealed: false, result, payout, position: p.address });
    });
    if (p.sealedStake > 0n) {
      Bet.push({ id: `${vid(m.id, m.kind === M_KIND.RESULT ? 1 : 0)}-${p.user}-sealed`, market_id: s(vid(m.id, m.kind === M_KIND.RESULT ? 1 : 0)), bettor: p.user, side: 0, stake: s(p.sealedStake), isSealed: true, result: p.claimed ? 0 : null, payout: p.claimed ? s(p.sealedStake) : null, position: p.address });
    }
  }

  // ---- 1v1 challenges ----
  const Matchup: Row[] = [];
  for (const d of chain.duels) {
    const m = marketByAddr.get(d.market);
    if (!m) continue;
    const ui = uiOf(m.id, m.kind, d.side);
    const q = questions.get(m.question);
    const win = q?.state === Q_STATE.FINAL ? winningSide(m, q) : undefined;
    const opponent = d.opponent && d.opponent !== ZERO_KEY ? d.opponent : null;
    let status = d.accepted ? 1 : 0;
    let winner: string | null = null;
    if (d.settled) {
      if (win === null || win === undefined) status = 5;
      else (status = 4), (winner = win === d.side ? d.challenger : opponent);
    }
    Matchup.push({ id: s(d.id), challenger: d.challenger, opponent, question_id: s(ui.v), challengerSide: ui.side, token: mint, stake: s(d.stake), status, winner, createdAt: s(d.createdAt), message: d.message, market: d.market });
  }

  // ---- parlays ----
  const Parlay: Row[] = [];
  const pots = new Map(chain.pots.map((p) => [p.week, p]));
  for (const p of chain.parlays) {
    const pot = pots.get(p.week);
    const live = p.legs.filter((l) => {
      const m = marketByAddr.get(l.market);
      const q = m && questions.get(m.question);
      return !q || q.state !== Q_STATE.FINAL;
    }).length;
    let status = p.status === 1 ? 1 : p.status === 2 ? 2 : 0;
    let payout: string | null = null;
    if (p.claimed && pot) {
      if (pot.winningStake === 0n) (status = 3), (payout = s(p.stake));
      else if (p.status === 1) (status = 4), (payout = s((p.stake * pot.totalStake) / pot.winningStake));
    }
    Parlay.push({ id: s(p.id), player: p.owner, token: mint, stake: s(p.stake), legs: p.legs.length, potId: s(p.week), status, liveLegs: live, payout, legList: p.legs.map((l) => {
      const m = marketByAddr.get(l.market);
      return m ? { ...uiOf(m.id, m.kind, l.side), market: l.market } : null;
    }) });
  }

  // ---- leagues ----
  const League: Row[] = [];
  const LeagueMember: Row[] = [];
  const Contest: Row[] = [];
  const Entry: Row[] = [];
  const Proposal: Row[] = [];
  const leagueByAddr = new Map(chain.leagues.map((l) => [l.address, l]));
  for (const l of chain.leagues) {
    League.push({
      id: s(l.id), creator: l.owner, name: l.name, season: 2026, gameweeks: Math.max(l.gameweek, 1), entryFee: s(l.entryFee), isPrivate: l.private,
      memberCount: l.members, ended: l.ended, exactPoints: 3, resultPoints: 1, featuredPoints: 2, sealedPicks: l.sealed, jokers: false,
      votingPeriod: 86_400, quorumPct: 0, address: l.address, pot: s(l.pot), seasonEnd: s(l.seasonEnd), champion: l.ended ? l.champion : null,
    });
  }
  for (const mb of chain.members) {
    const l = leagueByAddr.get(mb.league);
    if (l) LeagueMember.push({ id: `${l.id}-${mb.user}`, league_id: s(l.id), member: mb.user, seasonScore: mb.points, joinedAt: s(mb.joinedAt), jokerContest_id: null, exact: mb.exact, results: mb.results });
  }
  const picksBy = new Map<string, typeof chain.picks>();
  for (const pk of chain.picks) picksBy.set(`${pk.league}-${pk.gw}`, [...(picksBy.get(`${pk.league}-${pk.gw}`) ?? []), pk]);
  for (const g of chain.gameweeks) {
    const l = leagueByAddr.get(g.league);
    if (!l) continue;
    const entries = picksBy.get(`${g.league}-${g.gw}`) ?? [];
    const allFinal = g.fixtures.every((f) => fixtureState(f).state !== 0);
    const top = entries.length ? Math.max(...entries.map((e) => e.points)) : null;
    const cid = s(contestId(l.id, g.gw));
    Contest.push({
      id: cid, league_id: s(l.id), gameweek: g.gw, creator: l.owner, token: mint, prizePool: "0", entryFee: "0", lockTime: s(g.locksAt), isSealed: l.sealed,
      entrants: entries.length, finalized: allFinal && entries.every((e) => e.scored), topScore: top, winners: top !== null && allFinal ? entries.filter((e) => e.points === top).map((e) => e.user) : null,
      fixtureIds: g.fixtures.map(s),
    });
    for (const e of entries) Entry.push({ id: `${cid}-${e.user}`, contest_id: cid, player: e.user, isSealed: l.sealed, revealed: !e.sealed, enteredAt: "0", points: e.points, scored: e.scored });
  }
  for (const p of chain.proposals) {
    const l = leagueByAddr.get(p.league);
    if (!l) continue;
    const status = p.executed ? 1 : p.endsAt > t ? 0 : p.yes > p.no ? 0 : 2; // 0 open or ready to close, 1 done, 2 rejected
    Proposal.push({ id: s(proposalId(l.id, p.n)), league_id: s(l.id), proposer: p.proposer, kind: p.kind, payload: "0x" + Buffer.from(p.payload).toString("hex"), deadline: s(p.endsAt), yes: p.yes, no: p.no, status, passed: p.passed, executed: p.executed, n: p.n });
  }

  // ---- chat ----
  const backers = new Map<string, number>();
  for (const b of social.backs) backers.set(b.message, (backers.get(b.message) ?? 0) + 1);
  const Message: Row[] = [];
  const Room = new Map<string, Row>();
  for (const msg of social.messages) {
    const mk = takeOf.get(msg.id);
    const vMarket = mk ? s(vid(mk.id, 0)) : null;
    const volume = mk ? mk.pools.reduce((a, b) => a + b, 0n) : 0n;
    Message.push({ id: msg.id, room_id: msg.room, author: msg.author, text: msg.text, replyTo: msg.replyTo, postedAt: s(msg.postedAt), backers: backers.get(msg.id) ?? 0, market_id: vMarket, bettors: mk?.bettors ?? 0, volume: s(volume), heat: "0" });
    const [kind, roomId] = msg.room.split("-");
    const r = Room.get(msg.room) ?? { id: msg.room, kind: kind === "league" ? 1 : 0, roomId: roomId ?? "0", messageCount: 0, lastMessageAt: "0" };
    r.messageCount = (r.messageCount as number) + 1;
    r.lastMessageAt = s(Math.max(Number(r.lastMessageAt), msg.postedAt));
    Room.set(msg.room, r);
  }

  // ---- follows ----
  const Follow: Row[] = social.follows.map((f) => ({ id: `${f.follower}-${f.followee}`, follower: f.follower, followee: f.followee, active: f.active, since: s(f.since) }));

  // ---- players, points ledger, feed: replay every action in time order ----
  const players = new Map<string, Row>();
  const P = (a: string) => {
    let p = players.get(a);
    if (!p) players.set(a, (p = newPlayer(a)));
    return p;
  };
  const PointsEvent: Row[] = [];
  const FeedItem: Row[] = [];
  const invitedBy = new Map<string, string>();

  const award = (ts: number, key: string, who: string, reason: Reason, extra = 0) => {
    const p = P(who);
    if (p.isAgent) return false;
    const day = Math.floor(ts / 86_400);
    const isNew = p.firstSeen === null;
    const lines: [Reason, number][] = [];
    if (isNew) lines.push(["WELCOME", POINTS.WELCOME]);
    if (day !== p.lastActiveDay) {
      p.dayStreak = day === (p.lastActiveDay as number) + 1 ? (p.dayStreak as number) + 1 : 1;
      p.lastActiveDay = day;
      p.dayMessages = 0;
      lines.push(["DAILY", POINTS.DAILY]);
      if (p.dayStreak === 3) lines.push(["STREAK_3", POINTS.STREAK_3]);
      if (p.dayStreak === 7) lines.push(["STREAK_7", POINTS.STREAK_7]);
    }
    if (reason === "TAKE") {
      if ((p.dayMessages as number) < 10) lines.push(["TAKE", POINTS.TAKE]);
      p.dayMessages = (p.dayMessages as number) + 1;
    } else lines.push([reason, POINTS[reason] + extra]);
    const mult = ts < SEASON0_END ? 2 : 1;
    let total = 0;
    for (const [why, base] of lines) {
      total += base * mult;
      PointsEvent.push({ id: `${key}-${why}-${who}`, player: who, reason: why, base: s(base), multiplier: mult, amount: s(base * mult), timestamp: s(ts) });
    }
    p.terracePoints = s(Number(p.terracePoints) + total);
    p.firstSeen ??= s(ts);
    if (isNew && invitedBy.has(who)) {
      const inviter = invitedBy.get(who)!;
      award(ts, `${key}-inv`, inviter, "INVITE");
      P(inviter).invitesLanded = (P(inviter).invitesLanded as number) + 1;
    }
    return isNew;
  };
  const feed = (ts: number, key: string, item: Record<string, unknown>) => FeedItem.push({ id: key, room_id: null, message_id: null, market_id: null, league_id: null, amount: null, text: null, timestamp: s(ts), ...item });

  const actions: Action[] = [];
  for (const msg of social.messages) {
    actions.push({
      ts: msg.postedAt, key: `m${msg.id}`,
      run: () => {
        P(msg.author).messages = (P(msg.author).messages as number) + 1;
        award(msg.postedAt, `m${msg.id}`, msg.author, "TAKE");
        if (!msg.replyTo) feed(msg.postedAt, `m${msg.id}`, { kind: "TAKE", actor: msg.author, room_id: msg.room, message_id: msg.id, text: msg.text });
      },
    });
  }
  const authorOf = new Map(social.messages.map((m) => [m.id, m.author]));
  for (const b of social.backs) {
    actions.push({
      ts: b.at, key: `b${b.message}${b.fan}`,
      run: () => {
        award(b.at, `b${b.message}${b.fan}`, b.fan, "BACKED_A_TAKE");
        const a = authorOf.get(b.message);
        if (a && a !== b.fan) {
          award(b.at, `bb${b.message}${b.fan}`, a, "TAKE_BACKED");
          P(a).backersReceived = (P(a).backersReceived as number) + 1;
        }
      },
    });
  }
  for (const f of social.follows) if (f.active) (P(f.follower).following = (P(f.follower).following as number) + 1), (P(f.followee).followers = (P(f.followee).followers as number) + 1);

  const marketOfEvent = (e: ChainEvent) => marketByAddr.get(e.accounts.market ?? "");
  const duelByAddr = new Map(chain.duels.map((d) => [d.address, d]));
  for (const e of events) {
    if (e.program !== "terrace") continue;
    const k = e.sig;
    const amount = (x: unknown) => Number(x ?? 0);
    actions.push({
      ts: e.ts, key: k,
      run: () => {
        switch (e.ix) {
          case "bet":
          case "betSealed": {
            const m = marketOfEvent(e);
            const stake = amount(e.args.amount);
            award(e.ts, k, e.actor, "BET", Math.min(25, Math.floor(stake / 1e6)));
            if (m && m.kind === M_KIND.TAKE && m.creator !== e.actor) award(e.ts, `${k}-t`, m.creator, "BET_ON_YOUR_TAKE");
            if (m) {
              const ui = e.ix === "bet" ? uiOf(m.id, m.kind, amount(e.args.side)) : { v: vid(m.id, m.kind === M_KIND.RESULT ? 1 : 0) };
              feed(e.ts, k, { kind: "BET", actor: e.actor, market_id: s(ui.v), message_id: m.kind === M_KIND.TAKE && m.room ? s(m.room) : null, amount: s(stake) });
            }
            break;
          }
          case "createMarket": {
            const m = marketByAddr.get(e.accounts.market ?? "");
            if (m && m.kind === M_KIND.TAKE) {
              P(e.actor).takesListed = (P(e.actor).takesListed as number) + 1;
              award(e.ts, k, e.actor, "TAKE_LISTED");
              const msg = social.messages.find((x) => x.id === s(m.room));
              feed(e.ts, k, { kind: "TAKE_LISTED", actor: e.actor, room_id: msg?.room ?? null, message_id: msg ? msg.id : null, market_id: s(vid(m.id, 0)), text: m.text });
            }
            break;
          }
          case "claim": {
            const m = marketOfEvent(e);
            const pos = chain.positions.find((p) => p.address === e.accounts.position);
            const q = m && questions.get(m.question);
            if (!m || !pos || !q) break;
            const w = winningSide(m, q);
            const user = pos.user;
            if (w === null || m.pools[w] === 0n) break;
            const won = pos.stakes[w] > 0n;
            const pl = P(user);
            pl.results = (pl.results as number) + 1;
            if (won) {
              pl.wins = (pl.wins as number) + 1;
              pl.streak = (pl.streak as number) >= 0 ? (pl.streak as number) + 1 : 1;
              const total = m.pools.reduce((a, b) => a + b, 0n);
              award(e.ts, k, user, "WIN");
              feed(e.ts, k, { kind: "WIN", actor: user, market_id: s(uiOf(m.id, m.kind, w).v), message_id: m.kind === M_KIND.TAKE && m.room ? s(m.room) : null, amount: s((pos.stakes[w] * total) / m.pools[w]) });
            } else pl.streak = (pl.streak as number) <= 0 ? (pl.streak as number) - 1 : -1;
            if (m.kind === M_KIND.TAKE && m.creator === user) {
              P(user).takesSettled = (P(user).takesSettled as number) + 1;
              if (w === 0) P(user).takesWon = (P(user).takesWon as number) + 1;
            }
            break;
          }
          case "createDuel": {
            award(e.ts, k, e.actor, "CHALLENGE");
            const opp = s(e.args.opponent ?? ZERO_KEY);
            if (opp !== ZERO_KEY) invitedBy.set(opp, e.actor);
            feed(e.ts, k, { kind: "CHALLENGE", actor: e.actor, amount: s(e.args.stake ?? 0), text: opp === ZERO_KEY ? "open" : opp });
            break;
          }
          case "acceptDuel": {
            const d = duelByAddr.get(e.accounts.duel ?? "");
            if (d && !players.has(e.actor)) invitedBy.set(e.actor, d.challenger);
            award(e.ts, k, e.actor, "CHALLENGE_ACCEPTED");
            if (d) award(e.ts, `${k}-c`, d.challenger, "CHALLENGE_TAKEN");
            break;
          }
          case "claimDuel": {
            const d = duelByAddr.get(e.accounts.duel ?? "");
            const m = d && marketByAddr.get(d.market);
            const q = m && questions.get(m.question);
            if (!d || !m || !q) break;
            const w = winningSide(m, q);
            if (w === null) break;
            const winner = w === d.side ? d.challenger : d.opponent;
            const loser = w === d.side ? d.opponent : d.challenger;
            for (const [who, won] of [[winner, true], [loser, false]] as const) {
              const pl = P(who);
              pl.results = (pl.results as number) + 1;
              if (won) pl.wins = (pl.wins as number) + 1;
              pl.streak = won ? ((pl.streak as number) >= 0 ? (pl.streak as number) + 1 : 1) : (pl.streak as number) <= 0 ? (pl.streak as number) - 1 : -1;
            }
            feed(e.ts, k, { kind: "CHALLENGE_WON", actor: winner, amount: s(d.stake * 2n) });
            break;
          }
          case "placeParlay": {
            const legs = (e.args.legs as unknown[] | undefined)?.length ?? 2;
            award(e.ts, k, e.actor, "PARLAY", (legs - 1) * POINTS.PARLAY);
            feed(e.ts, k, { kind: "ACCA", actor: e.actor, amount: s(e.args.stake ?? 0), text: `${legs}-fold` });
            break;
          }
          case "claimParlay": {
            const p = chain.parlays.find((x) => x.address === e.accounts.parlay);
            if (p && p.status === 1) {
              const pot = pots.get(p.week);
              feed(e.ts, k, { kind: "ACCA_WON", actor: p.owner, amount: pot && pot.winningStake > 0n ? s((p.stake * pot.totalStake) / pot.winningStake) : s(p.stake), text: `${p.legs.length}-fold` });
            }
            break;
          }
          case "createLeague":
            award(e.ts, k, e.actor, "LEAGUE_CREATED");
            break;
          case "joinLeague": {
            const l = leagueByAddr.get(e.accounts.league ?? "");
            if (l && l.owner !== e.actor) {
              if (!players.has(e.actor)) invitedBy.set(e.actor, l.owner);
              award(e.ts, k, e.actor, "LEAGUE_JOINED");
              award(e.ts, `${k}-o`, l.owner, "LEAGUE_MEMBER");
            }
            if (l) feed(e.ts, k, { kind: "LEAGUE_JOIN", actor: e.actor, league_id: s(l.id), text: l.name });
            break;
          }
          case "submitPicks":
          case "submitSealedPicks":
            award(e.ts, k, e.actor, "PICKS");
            break;
          case "voteProposal":
            award(e.ts, k, e.actor, "VOTE");
            break;
          case "propose": {
            const l = leagueByAddr.get(e.accounts.league ?? "");
            award(e.ts, k, e.actor, "PROPOSAL");
            if (l) feed(e.ts, k, { kind: "PROPOSAL", actor: e.actor, league_id: s(l.id), text: ["gameweek", "feature take", "house rules"][amount(e.args.kind)] ?? "proposal" });
            break;
          }
          case "crown": {
            const l = leagueByAddr.get(e.accounts.league ?? "");
            if (l && l.ended) {
              P(l.champion).titles = (P(l.champion).titles as number) + 1;
              feed(e.ts, k, { kind: "TITLE", actor: l.champion, amount: "0", text: "league" });
            }
            break;
          }
        }
      },
    });
  }
  actions.sort((a, b) => a.ts - b.ts || a.key.localeCompare(b.key));
  for (const a of actions) a.run();

  // Predictions from league picks (scored on chain).
  for (const pk of chain.picks) {
    if (!pk.scored) continue;
    const p = P(pk.user);
    p.predictions = (p.predictions as number) + pk.preds.length;
  }
  for (const mb of chain.members) {
    const p = P(mb.user);
    p.exactScores = (p.exactScores as number) + mb.exact;
    p.correctResults = (p.correctResults as number) + mb.results + mb.exact;
  }
  for (const p of players.values()) {
    const results = p.results as number, wins = p.wins as number;
    p.winRateBps = results ? Math.floor((wins * 10_000) / results) : 0;
    p.badge = results >= 50 && (p.winRateBps as number) >= 6500 ? 2 : results >= 10 && (p.winRateBps as number) >= 5500 ? 1 : 0;
    p.points = s(wins * 10 + (p.exactScores as number) * 3 + ((p.correctResults as number) - (p.exactScores as number)) + (p.titles as number) * 50);
  }
  for (const [a] of AGENTS) P(a);
  // Heat for the ranked feed (the app applies time decay).
  for (const m of Message) {
    const author = players.get(m.author as string);
    const record = author && (author.takesSettled as number) > 0 ? (3 * (author.takesWon as number)) / (author.takesSettled as number) : 0;
    m.heat = ((m.backers as number) * 2 + (m.bettors as number) * 3 + Math.log10(Number(m.volume) / 1e6 + 1) * 4 + record).toFixed(4);
  }

  const Signup: Row[] = chain.claims.map((c) => ({ id: c.user, at: players.get(c.user)?.firstSeen ?? "0", refills: 0, minted: s(c.total) }));

  return {
    Fixture, Question, Market, Bet, Matchup, Parlay, League, LeagueMember, Contest, Entry, Proposal, Message, Room: [...Room.values()], Follow,
    Player: [...players.values()], PointsEvent, FeedItem, Signup,
  };
}

/** Which on-chain side won (null: void, refund everyone). Mirrors the program's winning_side. */
export function winningSide(m: MarketAcc, q: QuestionAcc): number | null {
  if (q.outcome === VOID) return null;
  if (m.kind === M_KIND.TAKE) return q.outcome === 1n ? 0 : q.outcome === 2n ? 1 : null;
  const sc = decodeScore(q.outcome);
  if (!sc) return null;
  if (m.kind === M_KIND.RESULT) return sc.home > sc.away ? 0 : sc.home === sc.away ? 1 : 2;
  if (m.kind === M_KIND.OVER25) return sc.home + sc.away > 2 ? 0 : 1;
  return sc.home > 0 && sc.away > 0 ? 0 : 1;
}

function marketKickoff(markets: MarketAcc[], fixtureId: number) {
  const std = markets.find((m) => m.fixtureId === fixtureId && m.kind !== M_KIND.TAKE);
  return std?.closesAt ?? 0;
}

/** Relations between tables, for nested selections and filters (Envio/Hasura style). */
export const RELATIONS: Record<string, Record<string, { table: string; fk?: string; many?: string }>> = {
  Question: { fixture: { table: "Fixture", fk: "fixture_id" } },
  Market: { question: { table: "Question", fk: "question_id" }, take: { table: "Message", fk: "take_id" }, bets: { table: "Bet", many: "market_id" } },
  Bet: { market: { table: "Market", fk: "market_id" } },
  Matchup: { question: { table: "Question", fk: "question_id" } },
  Message: { room: { table: "Room", fk: "room_id" }, market: { table: "Market", fk: "market_id" } },
  Room: { messages: { table: "Message", many: "room_id" } },
  League: { members: { table: "LeagueMember", many: "league_id" }, contests: { table: "Contest", many: "league_id" }, proposals: { table: "Proposal", many: "league_id" } },
  LeagueMember: { league: { table: "League", fk: "league_id" }, jokerContest: { table: "Contest", fk: "jokerContest_id" } },
  Contest: { league: { table: "League", fk: "league_id" }, entries: { table: "Entry", many: "contest_id" } },
  Entry: { contest: { table: "Contest", fk: "contest_id" } },
  Proposal: { league: { table: "League", fk: "league_id" } },
  FeedItem: { room: { table: "Room", fk: "room_id" }, message: { table: "Message", fk: "message_id" }, market: { table: "Market", fk: "market_id" }, league: { table: "League", fk: "league_id" } },
};
