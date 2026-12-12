"use client";
import { useCallback, useEffect, useState } from "react";
type Address = string;
import { Header, shareLink } from "./Header";
import { gameweekLive, liveGameweek, liveSeason } from "@/lib/liveTable";
import { h2hTable, opponentOf } from "@/lib/h2h";
import { RulesEditor, RulesSummary, rulesDiff, rulesLines } from "./HouseRules";
import { Icon } from "./Icon";
import { Countdown } from "./Countdown";
import { LeagueInvite } from "./LeagueInvite";
import { Room } from "./Room";
import { ScorePicker } from "./ScorePicker";
import { SignIn } from "./SignIn";
import { Avatar, Badge, Crest, Empty, Seg, SkeletonCards, fanName, money } from "./ui";
import { useAccount } from "@/lib/account";
import { useAgents } from "@/lib/agents";
import { query } from "@/lib/indexer";
import {
  addGameweek, countMarketWins, DEFAULT_RULES, endSeason, executeProposal, featuredMarkets, finalizeGameweek, gameweekScoring, gameweekTable, getPick, hasEntered,
  chipsOf, joinLeague, leagueCode, leagueRules, ordinal, ownSealedPicks, parseInvite, pendingMarketWins, playJoker, proposedRules, proposeRules, rememberCode,
  rememberedCode, readLeague, featuredIdOf, proposeFeature, proposeGameweek, setRules, submitPicks, table, vote, type MarketWin, type Rules,
} from "@/lib/leagues";
import "@/styles/leagues.css";
import { noteScores, showError } from "@/lib/errors";

type Match = { id: number; kickoff: number; status: string; home: { name: string; logo: string }; away: { name: string; logo: string }; goals: { home: number | null; away: number | null } };
type League = Awaited<ReturnType<typeof readLeague>>;
type Row = { member: Address; points: number };
type Proposal = { id: string; proposer: string; kind: number; yes: number; no: number; status: number; deadline: string; payload: string };
type Tab = "table" | "picks" | "run" | "chat";
type Take = { id: string; question: { text: string; answer: number; closeTime: string; fixture: { id: string } | null } };

/** The market a "feature a take" vote is about (filled in by load(), from the market's address). */
const featuredIds = new Map<string, string>();
const featuredId = (p: Proposal) => featuredIds.get(p.payload) ?? "";

const FINISHED = new Set(["FT", "AET", "PEN"]);
const ZERO_HASH = `0x${"0".repeat(64)}`;


/** League detail (screen-league-detail.html): table and gameweeks, sealed picks, votes, chat. */
export function LeagueView({ leagueId, code: codeFromLink, fresh }: { leagueId: number; code: string; fresh?: boolean }) {
  const { status, address, keys, send } = useAccount();
  const agents = useAgents();
  const id = BigInt(leagueId);
  const [league, setLeague] = useState<League | null>(null);
  const [season, setSeason] = useState<Row[]>([]);
  const [gwRows, setGwRows] = useState<Row[] | null>(null);
  const [prevRows, setPrevRows] = useState<Row[] | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [entered, setEntered] = useState(false);
  const [picks, setPicks] = useState<Record<string, [number, number]>>({});
  const [nextGw, setNextGw] = useState<number[]>([]);
  const [code, setCode] = useState(codeFromLink);
  const [showInvite, setShowInvite] = useState(!!codeFromLink); // came from an invite link: show what the league is first
  // Keep the invite code this device has seen, so shares from /l/1 (no code in the link) still carry it.
  useEffect(() => {
    if (codeFromLink) rememberCode(leagueId, codeFromLink);
    else setCode((c) => c || rememberedCode(leagueId));
  }, [leagueId, codeFromLink]);
  const [tab, setTab] = useState<Tab>("table");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [takes, setTakes] = useState<Take[]>([]);
  const [featured, setFeatured] = useState<Set<string>>(new Set());
  const [wins, setWins] = useState<MarketWin[]>([]);
  const [rules, setRulesState] = useState<Rules>(DEFAULT_RULES);
  const [scoring, setScoring] = useState({ exact: 3, result: 1 });
  const [joker, setJoker] = useState<bigint | null>(null);
  const [switchGw, setSwitchGw] = useState(0); // the gameweek Late Switch was used on (0 = still have it)
  const [banker, setBanker] = useState(0); // the fixture whose pick scores double
  const [draft, setDraft] = useState<Rules | null>(null); // house rules being edited

  const load = useCallback(async () => {
    try {
      const l = await readLeague(id);
      setLeague(l);
      setSeason(await table(id, l.members));
      const n = l.contests.length;
      const cur = l.contests[n - 1];
      // A sealed gameweek's points stay hidden until it's revealed and added up.
      setGwRows(cur && (!cur.sealed_ || cur.finalized) ? await gameweekTable(l.contestIds[n - 1], l.members, cur.finalized) : null);
      const prev = l.contests[n - 2];
      setPrevRows(prev?.finalized ? await gameweekTable(l.contestIds[n - 2], l.members, true) : null);
      if (cur && address) setEntered(await hasEntered(l.contestIds[n - 1], address));
      setRulesState(await leagueRules(id));
      if (cur) setScoring(await gameweekScoring(l.contestIds[n - 1]));
      if (address) {
        const ch = await chipsOf(id, address);
        setJoker(ch.jokerGw ? l.contestIds[ch.jokerGw - 1] ?? null : null);
        setSwitchGw(ch.switchGw);
      }
      pendingMarketWins(id, l.members, l.contests).then(setWins).catch(() => {});
      // Chat takes on this gameweek's matches, plus any take a vote is about, for "Feature a take".
      const props = await query<{ Proposal: Proposal[] }>(`query P($l: String!) { Proposal(where: { league_id: { _eq: $l } }, order_by: { deadline: desc }) { id proposer kind yes no status deadline payload } }`, { l: String(leagueId) });
      await Promise.all(props.Proposal.filter((p) => p.kind === 1 && !featuredIds.has(p.payload)).map(async (p) => featuredIds.set(p.payload, await featuredIdOf(p.payload))));
      setProposals(props.Proposal);
      const voted = props.Proposal.filter((p) => p.kind === 1).map(featuredId).filter(Boolean);
      const fixtures = (cur?.fixtureIds ?? []).map(String);
      if (l.governed && (fixtures.length || voted.length)) try {
        const t = await query<{ Market: Take[] }>(
          `query T($f: [String!], $ids: [String!]) { Market(where: { _or: [{ take_id: { _is_null: false }, question: { fixture_id: { _in: $f } } }, { id: { _in: $ids } }] }, order_by: { createdAt: desc }, limit: 60) { id question { text answer closeTime fixture { id } } } }`,
          { f: fixtures, ids: voted },
        );
        setTakes(t.Market);
        setFeatured(await featuredMarkets(leagueId));
      } catch {} // the table still works without the takes list
    } catch {
      setNotFound(true);
    }
    fetch("/api/matches").then((r) => (noteScores(r), r.json())).then(setMatches).catch(() => {});
  }, [id, leagueId, address]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 8000);
    return () => clearInterval(t);
  }, [load]);

  // Show the fan's saved picks so they can change them. Sealed ones come back from the chain,
  // opened with the passkey (Mera self-box key): readable on any device, by nobody else.
  const contestKey = league ? `${league.contestIds.length}` : "";
  const [sealedOwn, setSealedOwn] = useState(false);
  useEffect(() => {
    if (!league || !address || !entered) return;
    const n = league.contests.length;
    const cur = league.contests[n - 1];
    if (!cur) return;
    if (cur.sealed_) {
      if (!keys) return;
      ownSealedPicks(keys, league.contestIds[n - 1])
        .then((own) => {
          if (!own) return;
          setSealedOwn(true);
          if (own.banker) setBanker((b) => b || own.banker!);
          setPicks((old) => (Object.keys(old).length ? old : Object.fromEntries(cur.fixtureIds.map((f, i) => [f.toString(), [own.home[i] ?? 0, own.away[i] ?? 0] as [number, number]]))));
        })
        .catch(() => {});
      return;
    }
    const mine = cur.picks.find((p) => p.user === address);
    if (mine?.banker) setBanker((b) => b || mine.banker);
    Promise.all(cur.fixtureIds.map((f) => getPick(league.contestIds[n - 1], address, f)))
      .then((ps) => setPicks((old) => (Object.keys(old).length ? old : Object.fromEntries(ps.map((p, i) => [cur.fixtureIds[i].toString(), [p.home, p.away] as [number, number]])))))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contestKey, address, entered, keys]);

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(showError(e));
    } finally {
      setBusy(null);
    }
  }

  if (notFound)
    return (
      <>
        <Header title="League" back="/leagues" />
        <Empty title="No league here">Check the invite link with whoever sent it.</Empty>
      </>
    );
  if (!league)
    return (
      <>
        <Header title="League" back="/leagues" />
        <div className="sec"><SkeletonCards n={2} /></div>
      </>
    );

  const me = address;
  const isMe = (a: string) => a === me;
  const member = !!me && league.members.some(isMe);
  const creator = !!me && isMe(league.creator);
  const byId = new Map(matches.map((m) => [m.id, m]));
  const gw = league.contests.length;
  const current = league.contests[gw - 1];
  const now = Date.now() / 1000;
  const open = !!current && Number(current.lockTime) > now; // before the first kick-off
  // Open leagues lock match by match; one started pick can change in its first 15 minutes (Late Switch).
  const LATE_SWITCH = 15 * 60;
  const kickoffOf = (f: number) => byId.get(f)?.kickoff ?? Number(current?.lockTime ?? 0);
  const mine = current?.picks.find((p) => p.user === me);
  const switchLeft = !switchGw && !mine?.switched;
  const editable = (f: number) =>
    !!current && !current.finalized && (current.sealed_ ? open : kickoffOf(f) > now || (!!mine && switchLeft && now < kickoffOf(f) + LATE_SWITCH));
  const pickOpen = !!current && current.fixtureIds.some((f) => editable(Number(f)));
  const bankerLocked = !!banker && kickoffOf(banker) <= now;
  const hidden = !!current && current.sealed_ && !current.finalized;
  // While the gameweek is being played: points as they stand, and where that moves everyone.
  const liveGw = current && !hidden && !current.finalized && gameweekLive(current.fixtureIds, current.picks, byId) ? liveGameweek(league.members, current.picks, byId) : null;
  const live = liveGw ? liveSeason(season, liveGw) : null;
  // Head-to-head: each gameweek pairs the members who'd joined before it locked.
  const membersAt = (g: number) => league.memberRows.filter((m) => m.joinedAt <= Number(league.contests[g - 1]?.lockTime ?? 0)).map((m) => m.user);
  const gwScores = (g: number) => new Map(league.contests[g - 1].picks.map((p) => [p.user, p.points]));
  const finishedGws = league.contests.map((c, i) => (c.finalized ? i + 1 : 0)).filter(Boolean);
  const h2h = league.members.length >= 2 ? h2hTable(league.members, finishedGws, membersAt, gwScores) : null;
  const myOpp = current && me && !hidden ? opponentOf(membersAt(gw), gw - 1, me) : undefined;
  const weekPts = (a: string) => (liveGw ?? gwRows)?.find((r) => r.member === a)?.points ?? 0;
  const allPlayed = !!current && current.fixtureIds.every((f) => FINISHED.has(byId.get(Number(f))?.status ?? ""));
  const upcoming = matches.filter((m) => m.kickoff > now + 600);
  const canSetGameweek = league.contests.length < league.gameweeks && (!league.contests.length || current.finalized);
  const seasonDone = league.contests.length === league.gameweeks && league.contests.every((c) => c.finalized);
  const needsCode = league.inviteCodeHash !== ZERO_HASH;
  // Fans paste what they were sent: "L2-Z4N3", a link, or just "Z4N3". The contract wants the last part.
  const inviteCode = (typed: string) => {
    const p = parseInvite(typed);
    return p && p.leagueId === leagueId && p.code ? p.code : typed.trim().toUpperCase();
  };
  const invite = typeof window !== "undefined" ? `${window.location.origin}/l/${leagueId}${code ? `?code=${code}` : ""}` : "";

  const myRank = season.findIndex((r) => isMe(r.member)) + 1;
  const myPts = season.find((r) => isMe(r.member))?.points ?? 0;
  const gwRank = gwRows ? gwRows.findIndex((r) => isMe(r.member)) + 1 : 0;
  const gwPts = gwRows?.find((r) => isMe(r.member))?.points ?? 0;
  const lastKickoff = current ? Math.max(0, ...current.fixtureIds.map((f) => byId.get(Number(f))?.kickoff ?? 0)) : 0;
  const revealDay = lastKickoff ? new Date(lastKickoff * 1000).toLocaleDateString(undefined, { weekday: "long" }) : "full time";
  const name = (a: string) => (isMe(a) ? "You" : agents.get(a) || fanName(a));
  const takeById = new Map(takes.map((t) => [t.id, t]));
  const inVote = new Set(proposals.filter((p) => p.kind === 1 && p.status <= 1).map(featuredId));
  const gwFixtures = new Set((current?.fixtureIds ?? []).map(String));
  const onGw = (t: Take) => gwFixtures.has(t.question.fixture?.id ?? "");
  const featuredTakes = takes.filter((t) => featured.has(t.id) && onGw(t));
  const featurable = takes.filter((t) => onGw(t) && !featured.has(t.id) && !inVote.has(t.id) && t.question.answer === 0 && Number(t.question.closeTime) > now);
  const matchName = (t: Take) => {
    const m = byId.get(Number(t.question.fixture?.id));
    return m ? `${m.home.name} v ${m.away.name}` : "";
  };
  // What's due next, for the countdown strip: sealing picks, the final whistle, or a vote closing.
  const FULL_TIME = 115 * 60; // kick-off to final whistle, roughly
  const nextVote = proposals.filter((p) => p.status === 0 && Number(p.deadline) > now).sort((a, b) => Number(a.deadline) - Number(b.deadline))[0];
  const clocks: { key: string; label: string; to: number; note: string; go: Tab }[] = [];
  if (current && !current.finalized) {
    if (open) clocks.push({ key: "lock", label: entered ? (current.sealed_ ? "Picks lock" : "First match locks") : `Seal your gameweek ${gw} picks`, to: Number(current.lockTime), note: entered ? "You're in. You can still change them." : "Locks at the first kick-off", go: "picks" });
    else if (lastKickoff + FULL_TIME > now) clocks.push({ key: "end", label: `Gameweek ${gw} ends`, to: lastKickoff + FULL_TIME, note: "Around the last final whistle", go: "table" });
  }
  if (nextVote) clocks.push({ key: "vote", label: ["Vote on the next gameweek", "Vote on a featured take", "Vote on the house rules"][nextVote.kind] ?? "Vote", to: Number(nextVote.deadline), note: "Voting closes", go: "run" });
  const joinNow = () =>
    run("join", async () => {
      await joinLeague(send, address!, id, inviteCode(code));
      rememberCode(leagueId, inviteCode(code));
      setCode(inviteCode(code));
      setShowInvite(false);
    });
  const winPts = wins.reduce((n, w) => n + w.points, 0);
  const houseRules = false; // scoring is fixed on chain this season (exact 3, result 1)
  const jokerGw = joker === null ? 0 : league.contestIds.findIndex((c) => c === joker) + 1;
  const jokerHere = !!current && joker === league.contestIds[gw - 1];
  const jokerSpent = joker !== null && !jokerHere && jokerGw > 0 && Number(league.contests[jokerGw - 1].lockTime) <= now;
  const ruleShape = { governed: league.governed, isPrivate: league.isPrivate };

  async function share() {
    const c = await shareLink(league!.name, `Join my league "${league!.name}" on Terrace${code ? ` (code ${leagueCode(leagueId, code)})` : ""}.`, invite);
    if (c) flashCopied();
  }
  async function shareGameweek() {
    const mine = (liveGw ?? gwRows)?.find((r) => isMe(r.member))?.points ?? 0;
    const url = `${window.location.origin}/l/${leagueId}?gw=${gw}&fan=${me}`;
    const c = await shareLink(`My gameweek ${gw}`, `${mine} pts in gameweek ${gw} of ${league!.name}${liveGw ? " so far" : ""}. Beat that.`, url);
    if (c) flashCopied();
  }
  function flashCopied() {
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const board = (rows: Row[] | null, hide: boolean, unit: string, move?: Map<string, number>) => (
    <ul className="board">
      {(rows ?? league.members.map((m) => ({ member: m, points: 0 }))).map((r, i) => (
        <li key={r.member} className={isMe(r.member) ? "me" : undefined}>
          <span className={`pos${!hide && i < 3 ? ` p${i + 1}` : ""}`}>{hide ? "–" : i + 1}</span>
          {move && <Move n={move.get(r.member) ?? 0} />}
          <Avatar seed={r.member} size={32} name={agents.get(r.member) || undefined} />
          <span className="name">
            {name(r.member)}
            {agents.has(r.member) && <span className="badge b-private" style={{ marginLeft: 6 }}>AI</span>}
            <div className="umeta">{season.find((s) => s.member === r.member)?.points ?? 0} pts this season</div>
          </span>
          {hide ? (
            <Badge tone="private" icon="lock">Hidden</Badge>
          ) : (
            <span className="pts">{r.points}<small>{unit}</small></span>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <>
      <Header title={league.name} sub={gw ? `Gameweek ${gw} of ${league.gameweeks} · Season ${league.season}` : `Pre-season · ${league.gameweeks} gameweeks · ${league.season}`} back="/leagues" share={share} />

      {fresh && member && (
        <div className="sec">
          <div className="card greenish">
            <div className="eyebrow green">League created</div>
            <div className="uname" style={{ marginTop: 4 }}>Now bring your mates in.</div>
            {code && <div className="lg-code" style={{ marginTop: 6 }}>{leagueCode(leagueId, code)}</div>}
            <div className="umeta">{code ? "Share the link, or give them this code to type into Leagues → Join." : "Share the link; it's open to anyone."}</div>
          </div>
        </div>
      )}

      {showInvite && !member && (
        <LeagueInvite
          name={league.name}
          organiser={name(league.creator)}
          governed={league.governed}
          isPrivate={league.isPrivate}
          members={league.members.length}
          maxMembers={league.maxMembers}
          gameweeks={league.gameweeks}
          gw={gw}
          entryFee={league.entryFee}
          rules={rulesLines(rules, ruleShape)}
          next={clocks.find((c) => c.key !== "vote")}
          busy={busy === "join"}
          error={error}
          onJoin={joinNow}
          onClose={() => setShowInvite(false)}
        />
      )}

      {clocks.length > 0 && (
        <div className="lg-clocks">
          {clocks.map((c) => (
            <button key={c.key} type="button" className={`lg-clock${c.to - now < 3600 ? " soon" : ""}`} onClick={() => setTab(c.go)}>
              <Icon name="clock" size={16} />
              <span className="lg-clock-what">
                <b>{c.label}</b>
                <small>{c.note}</small>
              </span>
              <Countdown to={c.to} />
            </button>
          ))}
        </div>
      )}

      <div style={{ padding: "12px var(--gutter) 0" }}>
        <Seg
          sub
          value={tab}
          onChange={setTab}
          options={[
            { id: "table", label: "Table" },
            { id: "picks", label: "Picks" },
            { id: "run", label: league.governed ? "Votes" : "Gameweeks" },
            { id: "chat", label: "Chat" },
          ]}
        />
      </div>

      {error && <p className="error" style={{ padding: "10px var(--gutter) 0" }}>{error}</p>}

      {tab === "table" && (
        <>
          {status !== "ready" ? (
            <div className="pad"><SignIn reason="Sign in to join this league." /></div>
          ) : !member ? (
            <div className="sec">
              <div className="card">
                <div className="uname">Join {league.name}</div>
                <div className="umeta" style={{ marginBottom: 12 }}>
                  {league.members.length} of {league.maxMembers} in{league.entryFee > 0n ? ` · ${money(league.entryFee)} entry goes to the prize pool` : " · free to join"}
                </div>
                {needsCode && (
                  <label className="field" style={{ marginBottom: 10 }}>
                    <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder={`Invite code, e.g. ${leagueCode(leagueId, "AB12")}`} />
                  </label>
                )}
                <button className="cta" disabled={!!busy || league.members.length >= league.maxMembers} onClick={joinNow}>
                  {league.members.length >= league.maxMembers ? "League is full" : busy === "join" ? "Joining…" : `Join league${league.entryFee > 0n ? ` · ${money(league.entryFee)}` : ""}`}
                </button>
              </div>
            </div>
          ) : null}

          <div className="sec">
            <div className="card violet lg-hero">
              <div className="row" style={{ alignItems: "flex-start" }}>
                <div style={{ flex: 1 }}>
                  {!current ? (
                    <>
                      <div className="eyebrow violet">Pre-season</div>
                      <div className="pts">No gameweek yet</div>
                      <div className="umeta">{league.governed ? "The group votes on the first gameweek's matches." : "The organiser picks the first gameweek's matches."}</div>
                    </>
                  ) : hidden ? (
                    <>
                      <div className="eyebrow violet">Gameweek {gw} · picks sealed</div>
                      <div className="pts">Hidden</div>
                      <div className="umeta">Picks stay hidden until the final whistle, then the Terrace Resolver reveals them. Nobody can copy.</div>
                    </>
                  ) : (
                    <>
                      <div className="eyebrow violet">Gameweek {gw} {current.finalized ? "revealed" : "· live"}</div>
                      <div className="pts">{member ? `${gwPts} pts` : `${gwRows?.[0]?.points ?? 0} pts top`}</div>
                      {member && gwRank > 0 && (
                        <div className="umeta">
                          {ordinal(gwRank)} of {league.members.length}
                          {gwRows && gwRows[0].points - gwPts > 0 ? ` · ${gwRows[0].points - gwPts} points off the top` : " · top of the gameweek"}
                        </div>
                      )}
                    </>
                  )}
                </div>
                {league.isPrivate ? <Badge tone="sealed" icon="lock">Sealed</Badge> : league.governed ? <Badge tone="open">Member-run</Badge> : null}
              </div>
            </div>

            <div className="stats" style={{ marginTop: 10 }}>
              <div className="stat"><div className="v">{myPts}</div><div className="k">Season pts</div></div>
              <div className="stat"><div className="v green">{member && myRank ? ordinal(myRank) : "–"}</div><div className="k">Rank</div></div>
              {league.entryFee > 0n ? (
                <div className="stat"><div className="v amber">{money(league.prizePool)}</div><div className="k">Prize pool</div></div>
              ) : (
                <div className="stat"><div className="v blue">{league.members.length}/{league.maxMembers}</div><div className="k">Members</div></div>
              )}
            </div>

            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              <button className="cta cta-ghost cta-sm" onClick={share}><Icon name="share" size={16} /> Share invite</button>
              <button
                className="cta cta-ghost cta-sm"
                onClick={() => navigator.clipboard.writeText(invite).then(flashCopied).catch(() => {})}
              >
                <Icon name={copied ? "check" : "copy"} size={16} /> {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            {code && member && <div className="umeta" style={{ textAlign: "center", marginTop: 8 }}>Invite code {leagueCode(leagueId, code)}</div>}
            {!code && member && needsCode && (
              <div className="umeta" style={{ textAlign: "center", marginTop: 8 }}>
                This device doesn&apos;t have the invite code yet. Open the invite link once here, or ask {creator ? "the phone you made the league on" : "the organiser"} to share it.
              </div>
            )}
          </div>

          {league.ended && (
            <div className="sec">
              <div className="card greenish row">
                <Icon name="crown" size={26} />
                <div>
                  <div className="eyebrow green">Champion</div>
                  <div className="uname">{season[0] ? name(season[0].member) : "–"} · {season[0]?.points ?? 0} pts</div>
                </div>
              </div>
            </div>
          )}

          {current && (
            <div className="sec">
              <div className="sec-hd">
                <h3>Gameweek {gw}</h3>
                <span style={{ marginLeft: "auto" }}>
                  {hidden ? <Badge tone="sealed" icon="lock">Hidden until {revealDay}</Badge> : current.finalized ? <Badge tone="settled">Final</Badge> : liveGw ? <Badge tone="live">As it stands</Badge> : <Badge tone="open">Live</Badge>}
                </span>
              </div>
              {liveGw && <div className="umeta lg-live-note">Points if every match ended now. They&apos;re final once the games finish.</div>}
              {board(liveGw ?? gwRows, hidden, "GW pts")}
              {member && !hidden && (liveGw || current.finalized) && (
                <button className="btn-out lg-share-gw" onClick={shareGameweek}>
                  <Icon name="share" size={15} /> {copied ? "Link copied" : "Share my gameweek"}
                </button>
              )}
              {!current.finalized && allPlayed && (
                <button className="cta cta-sm" style={{ marginTop: 10 }} disabled={!!busy} onClick={() => run("final", () => finalizeGameweek(send, league.contestIds[gw - 1]))}>
                  {busy === "final" ? "Adding up…" : "Add up the gameweek"}
                </button>
              )}
              {member && wins.length > 0 && (
                <div className="card lg-wins">
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="uname">{wins.length} market win{wins.length > 1 ? "s" : ""} to add · +{winPts} table pts</div>
                    <div className="umeta">Right calls on finished gameweek matches count 1 point{wins.some((w) => w.featured) ? `, featured takes ${rules.featuredPoints}` : ""}. One tap adds everyone&apos;s.</div>
                  </div>
                  <button className="cta cta-sm" disabled={!!busy} onClick={() => run("wins", () => countMarketWins(send, id, wins))}>
                    {busy === "wins" ? "Adding…" : "Add them"}
                  </button>
                </div>
              )}
            </div>
          )}

          {prevRows && (
            <div className="sec">
              <div className="sec-hd"><h3>Gameweek {gw - 1}</h3><Badge tone="settled">Revealed</Badge></div>
              {board(prevRows, false, "GW pts")}
            </div>
          )}

          <div className="sec">
            <div className="sec-hd"><h3>Season table</h3>{live && <span style={{ marginLeft: "auto" }}><Badge tone="live">Live</Badge></span>}</div>
            {board(live?.rows ?? season, false, "pts", live?.move)}
            {seasonDone && !league.ended && (
              <button className="cta" style={{ marginTop: 10 }} disabled={!!busy} onClick={() => run("end", () => endSeason(send, id))}>
                <Icon name="crown" size={18} /> {busy === "end" ? "Crowning…" : "Crown the champion"}
              </button>
            )}
          </div>

          {h2h && (
            <div className="sec">
              <div className="sec-hd"><h3>Head-to-head</h3></div>
              {myOpp !== undefined && (
                <div className="card lg-h2h-week">
                  <div className="eyebrow">Gameweek {gw}{liveGw ? " · as it stands" : current?.finalized ? " · final" : ""}</div>
                  {myOpp === null ? (
                    <div className="umeta">You sit this one out: odd numbers this week. Your points still count in the season table.</div>
                  ) : (
                    <div className="lg-h2h-vs">
                      <span className="nm">You</span>
                      <b>{weekPts(me!)}</b>
                      <span className="dash">–</span>
                      <b>{weekPts(myOpp)}</b>
                      <span className="nm away">{name(myOpp)}</span>
                    </div>
                  )}
                </div>
              )}
              <ul className="board lg-h2h">
                {h2h.map((r, i) => (
                  <li key={r.member} className={isMe(r.member) ? "me" : undefined}>
                    <span className={`pos${i < 3 && r.played ? ` p${i + 1}` : ""}`}>{i + 1}</span>
                    <Avatar seed={r.member} size={32} name={agents.get(r.member) || undefined} />
                    <span className="name">
                      {name(r.member)}
                      <div className="umeta">{r.played ? `Won ${r.won} · drew ${r.drawn} · lost ${r.lost}` : "No head-to-heads yet"}</div>
                    </span>
                    <span className="pts">{r.points}<small>pts</small></span>
                  </li>
                ))}
              </ul>
              <div className="umeta" style={{ marginTop: 6 }}>Each gameweek you face one league mate. More gameweek points wins 3, a draw 1 each.</div>
            </div>
          )}
        </>
      )}

      {tab === "picks" && (
        <div className="sec">
          {!current ? (
            <Empty title="No gameweek yet">{league.governed ? "Suggest the matches in Votes." : creator ? "Pick the matches in Gameweeks." : "Waiting for the organiser to pick the matches."}</Empty>
          ) : (
            <>
              <div className="sec-hd">
                <h3>Gameweek {gw} picks</h3>
                <span style={{ marginLeft: "auto" }}>
                  {entered ? <Badge tone="won" icon="check">{current.sealed_ ? "Sealed in" : "Picks in"}</Badge> : pickOpen ? <Badge tone="flash" icon="clock">{current.sealed_ ? "Locks at kick-off" : "Each match locks at kick-off"}</Badge> : <Badge tone="settled">Locked</Badge>}
                </span>
              </div>
              <div className="umeta" style={{ marginTop: -4, marginBottom: 10 }}>
                Exact score {scoring.exact} pts, right result {scoring.result ? `${scoring.result} pt${scoring.result > 1 ? "s" : ""}` : "nothing"}. Your banker scores double.{jokerHere ? " Your joker doubles this gameweek." : ""}{current.sealed_ ? " Picks stay hidden until the final whistle, then the Terrace Resolver reveals them, so nobody can copy." : ""}
              </div>
              {current.prize > 0n && (
                <div className="card lg-prize">
                  <Icon name="crown" size={16} />
                  <span>
                    {current.paid
                      ? `This gameweek's ${money(current.prize)} prize has been paid to the top scorer.`
                      : `Top scorer this gameweek takes ${money(current.prize)} from the pot. A tie splits it.`}
                  </span>
                </div>
              )}
              {rules.jokers && member && (
                <div className="card lg-joker">
                  <Icon name="bolt" size={16} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="uname">{jokerHere ? `Joker on gameweek ${gw}` : jokerSpent ? `Joker played on gameweek ${jokerGw}` : "Your joker"}</div>
                    <div className="umeta">
                      {jokerHere ? "Every point you score this gameweek counts double." : jokerSpent ? "One per season. It's been played." : jokerGw ? `It's on gameweek ${jokerGw}. Move it here before kick-off.` : "Double one gameweek this season. Play it before kick-off."}
                    </div>
                  </div>
                  {open && !jokerHere && !jokerSpent && (
                    <button className="btn-out" disabled={!!busy} onClick={() => run("joker", () => playJoker(send, league.contestIds[gw - 1], me!))}>
                      {busy === "joker" ? "Playing…" : jokerGw ? "Move it here" : "Play it"}
                    </button>
                  )}
                </div>
              )}
              {sealedOwn && (
                <div className="card lg-own">
                  <Icon name="lock" size={14} />
                  <span>Your sealed picks, unlocked with your passkey. Only you can read them, on any device.</span>
                </div>
              )}
              {current.fixtureIds.map((f) => {
                const m = byId.get(Number(f));
                const key = f.toString();
                const [h, a] = picks[key] ?? [1, 1];
                const started = m && m.goals.home !== null;
                const can = member && editable(Number(f));
                const kicked = kickoffOf(Number(f)) <= now;
                const isBanker = banker === Number(f);
                return (
                  <div key={key} className={`lg-pick${isBanker ? " banker" : ""}`}>
                  <div className="card lg-fixture">
                    <div className="side"><Crest logo={m?.home.logo} name={m?.home.name ?? "Home"} /><span>{m?.home.name ?? `Match ${key}`}</span></div>
                    {can ? (
                      <ScorePicker home={h} away={a} homeTeam={m?.home.name ?? ""} awayTeam={m?.away.name ?? ""} onChange={(nh, na) => setPicks({ ...picks, [key]: [nh, na] })} />
                    ) : (
                      <div className="res">
                        {started ? `${m!.goals.home}–${m!.goals.away}` : "v"}
                        {sealedOwn && picks[key] && <small className="violet">You: {picks[key][0]}–{picks[key][1]}</small>}
                        <small>{m ? (FINISHED.has(m.status) ? "Full time" : started ? "In play" : new Date(m.kickoff * 1000).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })) : ""}</small>
                      </div>
                    )}
                    <div className="side"><Crest logo={m?.away.logo} name={m?.away.name ?? "Away"} /><span>{m?.away.name ?? ""}</span></div>
                  </div>
                  {member && (can || isBanker) && (
                    <div className="lg-pick-foot">
                      {can && kicked && <span className="umeta">Late Switch: change this one up to 15 minutes in. Once a season.</span>}
                      {can && !kicked && !bankerLocked ? (
                        <button type="button" className={`lg-banker${isBanker ? " on" : ""}`} onClick={() => setBanker(isBanker ? 0 : Number(f))}>
                          <Icon name="bolt" size={12} /> {isBanker ? "Banker: scores double" : "Make it my banker"}
                        </button>
                      ) : isBanker ? (
                        <span className="lg-banker on"><Icon name="bolt" size={12} /> Banker: scores double</span>
                      ) : null}
                    </div>
                  )}
                  </div>
                );
              })}
              {pickOpen && member && keys && (
                <button
                  className={`cta${current.sealed_ ? " cta-violet" : ""}`}
                  style={{ marginTop: 12 }}
                  disabled={!!busy}
                  onClick={() =>
                    run("picks", () =>
                      submitPicks(
                        send, keys, league.contestIds[gw - 1], current.sealed_,
                        current.fixtureIds.map((f) => (picks[f.toString()] ?? [1, 1])[0]),
                        current.fixtureIds.map((f) => (picks[f.toString()] ?? [1, 1])[1]),
                        banker,
                      ),
                    )
                  }
                >
                  <Icon name={current.sealed_ ? "lock" : "check"} size={18} />
                  {busy === "picks" ? "Locking in…" : current.sealed_ ? (entered ? "Re-seal my picks" : "Seal my picks") : entered ? "Update my picks" : "Lock in my picks"}
                </button>
              )}
              {pickOpen && !member && status === "ready" && <div className="umeta" style={{ marginTop: 10 }}>Join the league on the Table tab to make picks.</div>}
              {status !== "ready" && <SignIn reason="Sign in to make your picks." />}
              {!pickOpen && !current.finalized && (
                <div className="umeta" style={{ marginTop: 10 }}>{allPlayed ? "All played. Add up the gameweek on the Table tab." : "Picks are locked. Points land as the matches finish."}</div>
              )}
            </>
          )}
        </div>
      )}

      {tab === "run" && (
        <div className="sec">
          {member && canSetGameweek && (
            <>
              <div className="sec-hd"><h3>{league.governed ? "Vote on next gameweek's matches" : creator ? "Pick next gameweek's matches" : "Next gameweek"}</h3></div>
              {league.governed || creator ? (
                <>
                  {upcoming.length === 0 && <div className="umeta">No upcoming matches scheduled yet.</div>}
                  {upcoming.map((m) => {
                    const on = nextGw.includes(m.id);
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className="card card-tap row"
                        style={{ width: "100%", textAlign: "left", ...(on ? { borderColor: "var(--green)", background: "var(--green-tint)" } : {}) }}
                        onClick={() => setNextGw(on ? nextGw.filter((x) => x !== m.id) : [...nextGw, m.id])}
                      >
                        <span className="crest-pair"><Crest logo={m.home.logo} name={m.home.name} /><Crest logo={m.away.logo} name={m.away.name} /></span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="uname">{m.home.name} v {m.away.name}</div>
                          <div className="umeta">{new Date(m.kickoff * 1000).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}</div>
                        </div>
                        <span style={{ color: on ? "var(--green)" : "var(--ink-4)" }}><Icon name={on ? "check" : "plus"} size={18} /></span>
                      </button>
                    );
                  })}
                  <button
                    className="cta"
                    style={{ marginTop: 12 }}
                    disabled={!!busy || nextGw.length === 0}
                    onClick={() => run("gw", () => (league.governed ? proposeGameweek(send, id, nextGw.map(BigInt)) : addGameweek(send, id, nextGw.map(BigInt))))}
                  >
                    {busy === "gw" ? "Sending…" : league.governed ? `Ask the group: ${nextGw.length} matches` : `Set ${nextGw.length} matches`}
                  </button>
                </>
              ) : (
                <div className="umeta">Waiting for the organiser to set it.</div>
              )}
            </>
          )}
          {member && !canSetGameweek && !seasonDone && <div className="card" style={{ padding: 12, marginBottom: 12 }}>
              <div className="uname">Gameweek {gw} is under way</div>
              <div className="umeta">
                {league.governed
                  ? `Once its last match ends and it's added up on the Table tab, anyone can suggest gameweek ${gw + 1}'s matches here and the group votes.`
                  : `Once its last match ends and it's added up on the Table tab, the organiser picks gameweek ${gw + 1}'s matches.`}
              </div>
            </div>}

          {league.governed ? (
            <>
              <div className="sec-hd" style={{ marginTop: 16 }}><h3>Group votes</h3></div>
              {proposals.length === 0 && <div className="umeta">No votes yet. Anyone in the league can suggest the next gameweek's matches or a take to feature; the group decides.</div>}
              {proposals.map((p) => {
                const openVote = p.status === 0 && Number(p.deadline) > now;
                const total = p.yes + p.no;
                return (
                  <div key={p.id} className="card lg-vote">
                    <div className="row" style={{ alignItems: "flex-start" }}>
                      <div style={{ flex: 1 }}>
                        <div className="uname">{["Next gameweek's matches", "Feature a take", "Change the house rules"][p.kind] ?? "Proposal"}</div>
                        {p.kind === 1 && <div className="lg-take">“{takeById.get(featuredId(p))?.question.text ?? "A chat take"}”</div>}
                        {p.kind === 2 && (() => {
                          const to = proposedRules(p.payload);
                          // An open vote shows what it changes; a closed one shows the rules it proposed.
                          const lines = !to ? [] : p.status === 0 ? rulesDiff(rules, to, ruleShape) : rulesLines(to, ruleShape);
                          return <ul className="hr-diff">{lines.map((l) => <li key={l}>{l}</li>)}</ul>;
                        })()}
                        <div className="umeta">Suggested by {name(p.proposer)}{openVote ? ` · closes ${new Date(Number(p.deadline) * 1000).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : ""}</div>
                      </div>
                      <Badge tone={p.status === 1 ? "won" : p.status === 0 ? "open" : "lost"}>{openVote ? "Voting" : ["Ready to close", "Passed", "Rejected", "Couldn't run"][p.status]}</Badge>
                    </div>
                    <div className="bar">
                      <i style={{ width: total ? `${(p.yes / total) * 100}%` : "0%" }} />
                      <b style={{ width: total ? `${(p.no / total) * 100}%` : "0%" }} />
                    </div>
                    <div className="pool-labels"><span className="y">{p.yes} for</span><span className="n">{p.no} against</span></div>
                    {member && openVote && (
                      <div className="oddsrow two" style={{ marginTop: 10 }}>
                        <button className="odd odd-yes sm" disabled={!!busy} onClick={() => run(`v${p.id}`, () => vote(send, BigInt(p.id), true))}><span className="lbl">Vote</span><span className="val">For</span></button>
                        <button className="odd odd-no sm" disabled={!!busy} onClick={() => run(`v${p.id}`, () => vote(send, BigInt(p.id), false))}><span className="lbl">Vote</span><span className="val">Against</span></button>
                      </div>
                    )}
                    {p.status === 0 && !openVote && (
                      <button className="cta cta-ghost cta-sm" style={{ marginTop: 10 }} disabled={!!busy} onClick={() => run(`x${p.id}`, () => executeProposal(send, BigInt(p.id)))}>
                        {busy === `x${p.id}` ? "Closing…" : "Close the vote"}
                      </button>
                    )}
                  </div>
                );
              })}

              {current && !current.finalized && (
                <>
                  <div className="sec-hd" style={{ marginTop: 18 }}><h3>Feature a take</h3></div>
                  <div className="umeta" style={{ marginTop: -4, marginBottom: 10 }}>
                    Pick a chat take on gameweek {gw}&apos;s matches. If the group votes it in, it&apos;s the league&apos;s take of the week: pinned here for everyone to back.
                  </div>
                  {featurable.length === 0 && featuredTakes.length === 0 && (
                    <div className="card" style={{ padding: 12 }}>
                      <div className="uname">No takes on these matches yet</div>
                      <div className="umeta">Open one of gameweek {gw}&apos;s matches, post a take in its Chat, then tap Make it a market. It shows up here.</div>
                    </div>
                  )}
                  {featuredTakes.map((t) => (
                    <div key={t.id} className="card lg-feature on">
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="lg-take">“{t.question.text}”</div>
                        <div className="umeta">{matchName(t)}</div>
                      </div>
                      <Badge tone="flash" icon="bolt">Take of the week</Badge>
                    </div>
                  ))}
                  {featurable.map((t) => (
                    <div key={t.id} className="card lg-feature">
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div className="lg-take">“{t.question.text}”</div>
                        <div className="umeta">{matchName(t)}</div>
                      </div>
                      {member && (
                        <button className="btn-out" disabled={!!busy} onClick={() => run(`f${t.id}`, () => proposeFeature(send, id, BigInt(t.id)))}>
                          {busy === `f${t.id}` ? "Sending…" : "Put it to a vote"}
                        </button>
                      )}
                    </div>
                  ))}
                </>
              )}
            </>
          ) : (
            <div className="umeta" style={{ marginTop: 12 }}>Run by {creator ? "you" : fanName(league.creator)}. {league.contests.length} of {league.gameweeks} gameweeks set.</div>
          )}
          <div className="sec-hd" style={{ marginTop: 18 }}>
            <h3>House rules</h3>
            {houseRules && member && !league.ended && (league.governed || creator) && (
              <button type="button" className="btn-out" style={{ marginLeft: "auto" }} onClick={() => setDraft(draft ? null : rules)}>
                {draft ? "Cancel" : league.governed ? "Suggest a change" : "Change"}
              </button>
            )}
          </div>
          {draft ? (
            <>
              <RulesEditor rules={draft} onChange={setDraft} governed={league.governed} isPrivate={league.isPrivate} />
              <ul className="hr-diff">{rulesDiff(rules, draft, ruleShape).map((l) => <li key={l}>{l}</li>)}</ul>
              <button
                className="cta"
                style={{ marginTop: 12 }}
                disabled={!!busy || rulesDiff(rules, draft, ruleShape)[0] === "No change"}
                onClick={() => run("rules", async () => {
                  await (league.governed ? proposeRules(send, id, draft) : setRules(send, id, draft));
                  setDraft(null);
                })}
              >
                {busy === "rules" ? "Sending…" : league.governed ? "Put it to a vote" : "Save the rules"}
              </button>
              <div className="umeta" style={{ marginTop: 6 }}>New scoring applies from the next gameweek; gameweeks already set keep theirs.</div>
            </>
          ) : (
            <div className="card" style={{ padding: "10px 14px" }}>
              <RulesSummary rules={rules} governed={league.governed} isPrivate={league.isPrivate} />
              {!houseRules && <div className="umeta" style={{ marginTop: 6 }}>Scoring is the same in every league this season: exact score 3 points, right result 1.</div>}
            </div>
          )}

          {!member && <div className="umeta" style={{ marginTop: 12 }}>Join the league to have your say.</div>}
        </div>
      )}

      {tab === "chat" && (
        <div className="sec">
          <Room kind={1} roomId={leagueId} canPost={member} />
        </div>
      )}
    </>
  );
}

/** Places gained or lost since the gameweek started, as the live table stands. */
function Move({ n }: { n: number }) {
  if (!n) return <span className="lg-move same" aria-label="No change">–</span>;
  return (
    <span className={`lg-move ${n > 0 ? "up" : "down"}`} aria-label={`${n > 0 ? "Up" : "Down"} ${Math.abs(n)}`}>
      {n > 0 ? "▲" : "▼"}{Math.abs(n)}
    </span>
  );
}
