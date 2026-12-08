"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { Header } from "./Header";
import { Icon } from "./Icon";
import { Badge, Empty, SectionHead } from "./ui";
import { SignIn } from "./SignIn";
import { useAccount } from "@/lib/account";
import { useMatches } from "@/lib/useMatches";
import { showError } from "@/lib/errors";
import { createQuestion, disputeQuestion, finalizeQuestion } from "@/lib/solana/ix";
import { binaryQuestionId } from "@/lib/solana/pda";
import { explorer } from "@/lib/solana/config";
import "@/styles/resolver.css";

type Q = {
  address: string; kind: number; kindName: string; fixtureId: number; creator: string; createdAt: number; notBefore: number;
  state: number; stateName: string; round: number; votes: number; cre?: boolean; agreeing: number; outcome: string | null; proposedAt: number;
  finalizedAt: number; disputeEndsAt: number | null; disputed: boolean; text: string | null; rule: string;
};
type Data = { config: { reporters: number; quorum: number; disputeWindow: number; disputeBond: number; questionCount: number } | null; questions: Q[]; at: number };
type Compiled = { spec: string; reading: string; closeTime: number; rule: unknown };

const TONE: Record<number, "open" | "amber" | "lost" | "settled"> = { 0: "open", 1: "amber", 2: "lost", 3: "settled" };
const left = (s: number) => (s <= 0 ? "closed" : s < 3600 ? `${Math.ceil(s / 60)}m left` : `${Math.floor(s / 3600)}h ${Math.ceil((s % 3600) / 60)}m left`);

/** Resolver Playground: how Terrace's open resolution layer works, live questions, and make your own. */
export function ResolverPlayground() {
  const { status, send } = useAccount();
  const matches = useMatches();
  const [data, setData] = useState<Data | null>(null);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "live" | "cre">("all");

  const load = useCallback(() => {
    fetch("/api/resolver")
      .then((r) => r.json())
      .then((d: Data) => setData(d))
      .catch(() => setData((d) => d ?? { config: null, questions: [], at: 0 }));
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 10_000);
    const c = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => (clearInterval(t), clearInterval(c));
  }, [load]);

  const title = (q: Q) => {
    if (q.text) return q.text;
    const m = matches.get(q.fixtureId);
    const game = m ? `${m.home.name} v ${m.away.name}` : q.fixtureId ? `Fixture ${q.fixtureId}` : "";
    if (q.kind === 0) return `Final score: ${game || "a match"}`;
    return q.rule.trim().startsWith("{") ? `A match-data question${game ? ` on ${game}` : ""}` : q.rule || "A question";
  };

  async function act(q: Q, what: "dispute" | "finalize") {
    setBusy(q.address + what);
    setError(null);
    try {
      await send({
        label: what,
        ixs: async (me) => [what === "dispute" ? await disputeQuestion(me, new PublicKey(q.address)) : await finalizeQuestion(new PublicKey(q.address))],
      });
      load();
    } catch (e) {
      setError(showError(e));
    } finally {
      setBusy(null);
    }
  }

  const list = (data?.questions ?? []).filter((q) => (filter === "cre" ? q.cre : filter === "all" || q.state === 1 || q.state === 2));
  const c = data?.config;

  return (
    <>
      <Header title="Resolver Playground" sub="How results get decided" back="/" />
      <div className="pad resolver">
        <div className="card rv-hero">
          <div className="row" style={{ gap: 10 }}>
            <span className="rv-mark"><Icon name="shield" size={22} /></span>
            <div>
              <div className="uname">Terrace Resolver</div>
              <div className="umeta">The open-source layer that settles every Terrace market. Anyone on Solana can read it.</div>
            </div>
          </div>
          <ol className="rv-steps">
            <li><b>Reporters read the match.</b> Independent reporters each vote an answer: match-data readers, an AI judge, and a <b>Chainlink CRE</b> workflow whose nodes reach consensus off-chain and report on-chain through a forwarder. For match results, CRE casts the deciding vote.</li>
            <li><b>Enough of them agree.</b> Once {c ? c.quorum : "a quorum"} of {c ? c.reporters : "the"} reporters agree, the answer is proposed.</li>
            <li><b>Anyone can object.</b> A dispute window opens{c ? ` (${Math.round(c.disputeWindow / 60)} minutes)` : ""}. Think it&apos;s wrong? Dispute it with a small bond{c ? ` (${c.disputeBond} SOL)` : ""}.</li>
            <li><b>A second round decides.</b> A disputed answer goes back to the reporters; their second answer is final. Right objections get the bond back.</li>
            <li><b>Markets pay out.</b> Once final, every market on that question settles. Any app can use the same answers: they&apos;re public accounts on Solana.</li>
          </ol>
        </div>

        <CreateQuestion matches={matches} onMade={load} signedIn={status === "ready"} send={send} />

        <SectionHead title={c ? `Recent questions · ${c.questionCount} asked` : "Recent questions"}>
          <div className="row" style={{ gap: 6, marginLeft: "auto" }}>
            <button className={`chip${filter === "all" ? " on" : ""}`} onClick={() => setFilter("all")}>All</button>
            <button className={`chip${filter === "live" ? " on" : ""}`} onClick={() => setFilter("live")}>Open to dispute</button>
            <button className={`chip${filter === "cre" ? " on" : ""}`} onClick={() => setFilter("cre")}>Chainlink CRE</button>
          </div>
        </SectionHead>
        {error && <p className="error" style={{ margin: "6px 0" }}>{error}</p>}
        {!data && <div className="card umeta">Loading questions…</div>}
        {data && !list.length && <Empty title="No questions yet">Ask one above, or check back after kick-off.</Empty>}
        <div className="rv-list">
          {list.map((q) => {
            const windowLeft = q.disputeEndsAt ? q.disputeEndsAt - now : null;
            return (
              <div key={q.address} className="card rv-q">
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <Badge tone={TONE[q.state] ?? "open"}>{q.stateName}</Badge>
                  {/* A fragment, not a string: Badge rewrites "Chainlink" in plain-string labels, and this one is really CRE. */}
                  {q.cre && <Badge tone="chainlink"><>Chainlink CRE voted</></Badge>}
                  <span className="umeta">{q.kindName}{q.round ? ` · round ${q.round + 1}` : ""}</span>
                  <a className="umeta rv-link" href={explorer(q.address, "address")} target="_blank" rel="noreferrer">Account <Icon name="share" size={11} /></a>
                </div>
                <div className="uname" style={{ marginTop: 6 }}>{title(q)}</div>
                <div className="rv-facts">
                  <span><small>Votes</small>{q.votes}{q.state < 3 && c ? ` · ${q.agreeing}/${c.quorum} agree` : ""}</span>
                  <span><small>Answer</small>{q.outcome ?? "Waiting"}</span>
                  {q.state === 1 && windowLeft !== null && <span><small>Dispute window</small>{left(windowLeft)}</span>}
                  {q.state === 0 && q.notBefore > now && <span><small>Voting opens</small>{new Date(q.notBefore * 1000).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</span>}
                </div>
                {q.state === 1 && windowLeft !== null && (
                  <div className="row" style={{ gap: 8, marginTop: 10 }}>
                    {windowLeft > 0 ? (
                      <button className="cta cta-ghost cta-sm" disabled={status !== "ready" || !!busy} onClick={() => act(q, "dispute")}>
                        {busy === q.address + "dispute" ? "Disputing…" : "Dispute this answer"}
                      </button>
                    ) : (
                      <button className="cta cta-sm" disabled={status !== "ready" || !!busy} onClick={() => act(q, "finalize")}>
                        {busy === q.address + "finalize" ? "Finalising…" : "Make it final"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="umeta" style={{ textAlign: "center", margin: "18px 0 28px" }}>
          Open source (MIT): programs/terrace_resolver. Third-party markets read the Question account, check it&apos;s Final, and use the answer.
        </div>
      </div>
    </>
  );
}

function CreateQuestion({ matches, onMade, signedIn, send }: { matches: Map<number, { id: number; kickoff: number; status: string; home: { name: string }; away: { name: string } }>; onMade: () => void; signedIn: boolean; send: ReturnType<typeof useAccount>["send"] }) {
  const upcoming = useMemo(() => [...matches.values()].filter((m) => m.kickoff > Date.now() / 1000 - 2 * 3600).sort((a, b) => a.kickoff - b.kickoff), [matches]);
  const [fixture, setFixture] = useState<number>(0);
  const [text, setText] = useState("");
  const [compiled, setCompiled] = useState<Compiled | null>(null);
  const [busy, setBusy] = useState<"read" | "make" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  useEffect(() => {
    if (!fixture && upcoming[0]) setFixture(upcoming[0].id);
  }, [upcoming, fixture]);

  async function read() {
    setBusy("read");
    setError(null);
    setCompiled(null);
    setMade(null);
    try {
      const r = await fetch("/api/compile-take", { method: "POST", body: JSON.stringify({ text: text.trim(), fixtureId: fixture }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error === "match_data" ? "We couldn't reach the match data. Try again shortly." : "That question didn't read. Try saying it more simply.");
      setCompiled(d as Compiled);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }
  async function make() {
    if (!compiled) return;
    setBusy("make");
    setError(null);
    try {
      const rule = compiled.spec || text.trim();
      const notBefore = Math.max(compiled.closeTime, Math.floor(Date.now() / 1000) + 60);
      const sig = await send({
        label: "createQuestion",
        ixs: async (me) => {
          const id = binaryQuestionId(me, BigInt(Date.now()), rule);
          return [(await createQuestion(me, id, 1, fixture, notBefore, rule)).ix];
        },
      });
      setMade(sig);
      setText("");
      setCompiled(null);
      onMade();
    } catch (e) {
      setError(showError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="card rv-create">
      <div className="uname">Ask the resolver a question</div>
      <div className="umeta" style={{ marginBottom: 10 }}>Type a call about a match. Terrace reads it into a rule the reporters can check, then you put it on the resolver.</div>
      <label className="field" style={{ marginBottom: 8 }}>
        <select value={fixture} onChange={(e) => setFixture(Number(e.target.value))} aria-label="Match">
          {!upcoming.length && <option value={0}>No matches scheduled</option>}
          {upcoming.map((m) => (
            <option key={m.id} value={m.id}>{m.home.name} v {m.away.name} · {new Date(m.kickoff * 1000).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <textarea value={text} maxLength={200} onChange={(e) => (setText(e.target.value), setCompiled(null))} placeholder="Both teams score in the first half" aria-label="Your question" />
      </label>
      <button className="cta cta-ghost cta-sm" style={{ marginTop: 8 }} disabled={!text.trim() || !fixture || busy !== null} onClick={read}>
        {busy === "read" ? "Reading it…" : "Read my question"}
      </button>
      {compiled && (
        <div className="rv-rule">
          <div className="eyebrow">How it gets decided</div>
          <div className="uname" style={{ fontWeight: 600 }}>{compiled.reading}</div>
          <div className="umeta">{compiled.spec ? "Checked against the official match data." : "No match statistic covers it, so the AI judge decides after full time. Unclear means void."}</div>
          {signedIn ? (
            <button className="cta cta-sm" style={{ marginTop: 10 }} disabled={busy !== null} onClick={make}>
              {busy === "make" ? "Creating…" : "Create question"}
            </button>
          ) : (
            <SignIn bare reason="Sign in to put your question on the resolver." />
          )}
        </div>
      )}
      {made && (
        <p className="umeta" style={{ marginTop: 8 }}>
          <Icon name="check" size={12} /> Question created. <a className="rv-link" href={explorer(made)} target="_blank" rel="noreferrer">See it on Solana Explorer</a>
        </p>
      )}
      {error && <p className="error" style={{ marginTop: 8 }}>{error}</p>}
    </div>
  );
}
