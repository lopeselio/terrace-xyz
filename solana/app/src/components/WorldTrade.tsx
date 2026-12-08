"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAccount } from "@/lib/account";
import type { WorldMarket } from "@/lib/world";
import type { WorldEvent, WorldOrder, WorldPosition } from "@/lib/server/worldTrade";
import { useMainnetSigner } from "@/lib/mainnetSigner";
import { Icon } from "./Icon";
import { Badge, Sheet, SheetHead } from "./ui";

/*
 * World (world.xyz), inside Terrace:
 *   - live prices streamed from World's websocket (via /api/world/stream)
 *   - back or sell any outcome with real USDC, signed by the fan's Privy wallet on mainnet and
 *     submitted through World's Lander (/api/world/order → sign → /api/world/submit)
 *   - the price chart and the live score for each match
 *   - the fan's open World positions, with profit so far and a Sell button
 * Terrace's own markets stay free test dollars on devnet; everything World is labelled real money.
 */

const cents = (p: number | null | undefined) => (p == null ? "–" : `${Math.round(p * 100)}¢`);
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signedUsd = (n: number) => `${n >= 0 ? "+" : "−"}${usd(Math.abs(n))}`;
export const worldLabel = (m: Pick<WorldMarket, "outcomeLabel" | "title">) =>
  /draw/i.test(m.outcomeLabel ?? m.title) ? "Draw" : (m.outcomeLabel ?? m.title);

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || `HTTP ${r.status}`);
  return j as T;
}

// ---------- live prices ----------

/** YES prices by market ticker, kept fresh by World's price stream. */
export function useWorldPrices(tickers: (string | undefined)[]) {
  const key = [...new Set(tickers.filter((t): t is string => !!t))].sort().join(",");
  const [prices, setPrices] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!key || typeof EventSource === "undefined") return;
    const es = new EventSource(`/api/world/stream?tickers=${encodeURIComponent(key)}`);
    es.onmessage = (e) => {
      try {
        const d = JSON.parse(e.data) as { t: string; yes: number | null };
        if (d.yes != null) setPrices((p) => (p[d.t] === d.yes ? p : { ...p, [d.t]: d.yes! }));
      } catch {}
    };
    return () => es.close();
  }, [key]);
  return prices;
}

/** A market with its streamed price applied. */
export const withLive = (m: WorldMarket, prices: Record<string, number>): WorldMarket => {
  const y = m.marketTicker ? prices[m.marketTicker] : undefined;
  return y == null ? m : { ...m, yesPrice: y, noPrice: 1 - y };
};

// ---------- positions ----------

export function useWorldPositions() {
  const { address } = useAccount();
  const [list, setList] = useState<WorldPosition[] | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!address) return setList(null);
    let alive = true;
    fetch(`/api/world/positions?owner=${address}`)
      .then((r) => r.json())
      .then((d: { positions?: WorldPosition[] }) => alive && setList(d.positions ?? []))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, [address, tick]);
  const refresh = useCallback(() => setTick((t) => t + 1), []);
  return { positions: list, refresh };
}

/** The fan's World positions (optionally one match's), with value, profit and Sell. */
export function WorldPositions({ eventTicker, title = "Your World positions", positions, onChange }: { eventTicker?: string; title?: string; positions: WorldPosition[] | null; onChange: () => void }) {
  const [selling, setSelling] = useState<WorldPosition | null>(null);
  const mine = (positions ?? []).filter((p) => !eventTicker || p.eventTicker === eventTicker);
  if (!mine.length) return null;
  const value = mine.reduce((s, p) => s + (p.value ?? 0), 0);
  const pnl = mine.reduce((s, p) => s + (p.pnl ?? 0), 0);
  return (
    <div className="card" style={{ marginTop: 10, padding: 12 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div className="eyebrow">{title}</div>
        <span className="umeta">
          worth <b>{usd(value)}</b> · <span className={pnl >= 0 ? "amt-won" : "amt-lost"}>{signedUsd(pnl)}</span>
        </span>
      </div>
      {mine.map((p) => (
        <div key={p.mint} className="row" style={{ justifyContent: "space-between", marginTop: 10, gap: 10 }}>
          <div style={{ minWidth: 0 }}>
            <div className="uname">{p.outcome === "no" ? "Against " : ""}{/draw/i.test(p.title) ? "Draw" : p.title}</div>
            <div className="umeta">
              {p.shares.toFixed(2)} shares · paid {usd(p.cost)}
              {p.value != null && <> · now {usd(p.value)}</>}
              {p.pnl != null && <> · <span className={p.pnl >= 0 ? "amt-won" : "amt-lost"}>{signedUsd(p.pnl)}</span></>}
            </div>
          </div>
          {p.status === "active" ? (
            <button type="button" className="btn-out" onClick={() => setSelling(p)}>Sell</button>
          ) : (
            <Badge tone="settled">{p.status === "finalized" ? "Settled · paid by World" : p.status}</Badge>
          )}
        </div>
      ))}
      {selling && (
        <WorldTradeSheet
          sell={selling}
          onClose={() => setSelling(null)}
          onDone={() => {
            onChange();
          }}
        />
      )}
    </div>
  );
}

// ---------- trade sheet ----------

type WorldPick = { market: WorldMarket; side: "yes" | "no" };

/**
 * Back an outcome (USDC → Yes or No shares) or sell a position (shares → USDC) on World.
 * Quote first, then an explicit real-money confirmation, then the Privy wallet signs on mainnet.
 */
export function WorldTradeSheet({ pick, sell, matchLabel, onClose, onDone }: { pick?: WorldPick; sell?: WorldPosition; matchLabel?: string; onClose: () => void; onDone?: () => void }) {
  const { address, status } = useAccount();
  const sign = useMainnetSigner();
  const selling = !!sell;
  const mint = sell ? sell.mint : pick!.side === "yes" ? pick!.market.yesMint : pick!.market.noMint;
  const label = sell ? (/draw/i.test(sell.title) ? "Draw" : sell.title) : worldLabel(pick!.market);
  const price = sell ? sell.price : pick!.side === "yes" ? pick!.market.yesPrice : pick!.market.noPrice;
  const [amount, setAmount] = useState(selling ? Math.floor(sell!.shares * 100) / 100 : 5);
  const [quote, setQuote] = useState<WorldOrder | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<"quote" | "send" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<{ sig: string; pending: boolean } | null>(null);
  useEffect(() => setQuote(null), [amount]);

  const build = () => post<WorldOrder>("/api/world/order", { mint, side: selling ? "sell" : "buy", amount, owner: address });

  const getQuote = async () => {
    setErr(null);
    setBusy("quote");
    try {
      setQuote(await build());
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const go = async () => {
    setErr(null);
    setBusy("send");
    try {
      const o = await build(); // fresh: blockhashes last about a minute
      const signed = await sign(o.transaction);
      const r = await post<{ status: string; signature: string; error?: string }>("/api/world/submit", { signedTransaction: signed, lastValidBlockHeight: o.lastValidBlockHeight });
      if (r.status === "Failed") throw new Error(r.error || "World couldn't fill it.");
      setDone({ sig: r.signature, pending: r.status !== "Success" });
      onDone?.();
    } catch (e) {
      const msg = (e as Error).message;
      setErr(/reject|denied|cancel/i.test(msg) ? "Cancelled. Nothing was placed." : msg);
    } finally {
      setBusy(null);
    }
  };

  const title = selling ? `Sell ${sell!.outcome === "no" ? "against " : ""}${label}` : `${pick!.side === "no" ? "Against" : "Back"} ${label}`;
  const what = /draw/i.test(label) ? "it's a draw" : `${label} win`;

  return (
    <Sheet onClose={onClose}>
      <SheetHead eyebrow={<>Real money · on World</>} title={title} onClose={onClose} />
      <div style={{ padding: "0 var(--gutter) 20px", display: "grid", gap: 12 }}>
        {!selling && (
          <div className="card redish" style={{ padding: 12 }}>
            <div className="uname">This is real money, not Terrace test dollars.</div>
            <div className="umeta" style={{ marginTop: 4 }}>
              You pay USDC from your Terrace wallet on Solana mainnet. {pick!.side === "yes" ? <>If {what}</> : <>If {what} doesn&apos;t happen</>}, each share pays $1, and World pays it out automatically. If not, you lose what you put in. You can sell before the end. Terrace takes no cut.
            </div>
          </div>
        )}
        <div className="umeta">
          {matchLabel ?? (pick?.market.eventTitle || "")} · now {cents(price)} a share{price != null && <> (about a {Math.round(price * 100)}% chance)</>}
        </div>

        {done ? (
          <div className="card greenish" style={{ padding: 12 }}>
            <div className="uname">{done.pending ? "Sent. It should land in a few seconds." : selling ? "Sold. The USDC is in your wallet." : "Done. Your shares are in your wallet."}</div>
            <a className="textbtn" href={`https://solscan.io/tx/${done.sig}`} target="_blank" rel="noreferrer">See it on Solscan <Icon name="arrowUpRight" size={12} /></a>
          </div>
        ) : status !== "ready" || !address ? (
          <div className="umeta">Sign in to trade on World.</div>
        ) : (
          <>
            {selling ? (
              <div className="row" style={{ gap: 6 }}>
                {[0.25, 0.5, 1].map((f) => {
                  const v = Math.floor(sell!.shares * f * 100) / 100;
                  return (
                    <button key={f} type="button" className={`chip${amount === v ? " on" : ""}`} onClick={() => setAmount(v)}>{f === 1 ? "All" : `${f * 100}%`}</button>
                  );
                })}
                <span className="umeta" style={{ marginLeft: "auto" }}>{amount.toFixed(2)} of {sell!.shares.toFixed(2)} shares</span>
              </div>
            ) : (
              <div className="row" style={{ gap: 6 }}>
                {[1, 5, 10, 25].map((a) => (
                  <button key={a} type="button" className={`chip${amount === a ? " on" : ""}`} onClick={() => setAmount(a)}>${a}</button>
                ))}
                <label className="field row" style={{ padding: "6px 10px", flex: 1 }}>
                  $<input inputMode="decimal" value={amount} onChange={(e) => setAmount(Math.max(0, Number(e.target.value.replace(/[^0-9.]/g, "")) || 0))} aria-label="Amount in dollars" />
                </label>
              </div>
            )}

            {quote && (
              <div className="card" style={{ padding: 12 }}>
                {selling ? (
                  <>
                    <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">Shares sold</span><b>{quote.pay.toFixed(2)}</b></div>
                    <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">You get</span><b>{usd(quote.get)}</b></div>
                    <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">At least</span><b>{usd(quote.minGet)}</b></div>
                  </>
                ) : (
                  <>
                    <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">You pay</span><b>{usd(quote.pay)}</b></div>
                    <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">Shares</span><b>{quote.get.toFixed(2)}</b></div>
                    <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">If it comes in</span><b>{usd(quote.get)}</b></div>
                  </>
                )}
                {quote.priceImpactPct >= 1 && <div className="umeta" style={{ marginTop: 6 }}>This size moves the price by about {quote.priceImpactPct.toFixed(1)}%.</div>}
              </div>
            )}

            {quote && !selling && (
              <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 3 }} />
                <span className="umeta">I understand this spends real USDC on Solana mainnet, outside Terrace&apos;s free game, and I can lose all of it.</span>
              </label>
            )}
            {err && <div className="umeta" style={{ color: "var(--red-ink)" }}>{err}</div>}

            {!quote ? (
              <button type="button" className="cta cta-ghost" disabled={busy != null || !(amount > 0)} onClick={getQuote}>
                {busy === "quote" ? "Getting World's price…" : "Check the price"}
              </button>
            ) : (
              <button type="button" className="cta cta-red" disabled={(!selling && !agreed) || busy != null} onClick={go}>
                {busy === "send" ? "Placing on World…" : selling ? `Sell for about ${usd(quote.get)}` : `Back it with ${usd(amount)} real money`}
              </button>
            )}
            <div className="umeta">Needs a little SOL on mainnet for the network fee.</div>
          </>
        )}
      </div>
    </Sheet>
  );
}

// ---------- match panel: live score, chart, outcomes ----------

const LINE = ["var(--green)", "var(--amber)", "var(--blue)"];

function useWorldEvent(ticker: string | undefined) {
  const [ev, setEv] = useState<WorldEvent | null>(null);
  useEffect(() => {
    if (!ticker) return;
    let alive = true;
    const load = () =>
      fetch(`/api/world/event?ticker=${encodeURIComponent(ticker)}&hours=48`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: WorldEvent | null) => alive && d && setEv(d))
        .catch(() => {});
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [ticker]);
  return ev;
}

/** Chance of each outcome over time, one line per outcome, drawn at real pixel size. */
function WorldChart({ ev, names }: { ev: WorldEvent; names: Record<string, string> }) {
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(320);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth || 320));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const series = ev.series.filter((s) => s.points.length > 1);
  const all = series.flatMap((s) => s.points);
  if (!all.length) return null;
  const H = 120, pad = 4;
  const t0 = Math.min(...all.map((p) => p[0])), t1 = Math.max(...all.map((p) => p[0]));
  const x = (t: number) => pad + ((t - t0) / Math.max(1, t1 - t0)) * (w - pad * 2 - 44);
  const y = (v: number) => pad + (1 - v) * (H - pad * 2);
  return (
    <div ref={box} style={{ marginTop: 8 }}>
      <svg width={w} height={H} role="img" aria-label="World's chance for each outcome over the last two days" style={{ display: "block" }}>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1={pad} x2={w - 44} y1={y(g)} y2={y(g)} stroke="var(--line-soft)" strokeDasharray="2 4" />
        ))}
        {series.map((s, i) => {
          const d = s.points.map((p, j) => `${j ? "L" : "M"}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join("");
          const last = s.points[s.points.length - 1];
          return (
            <g key={s.ticker}>
              <path d={d} fill="none" stroke={LINE[i % 3]} strokeWidth={2} strokeLinejoin="round" />
              <text x={w - 40} y={y(last[1]) + 4} fontSize={12} fontWeight={700} fill={LINE[i % 3]}>{Math.round(last[1] * 100)}%</text>
            </g>
          );
        })}
      </svg>
      <div className="row" style={{ gap: 12, flexWrap: "wrap", marginTop: 4 }}>
        {series.map((s, i) => (
          <span key={s.ticker} className="umeta" style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
            <span style={{ width: 10, height: 3, borderRadius: 2, background: LINE[i % 3] }} />
            {names[s.ticker] ?? s.ticker.split("-").pop()}
          </span>
        ))}
        <span className="umeta" style={{ marginLeft: "auto" }}>last 48 h</span>
      </div>
    </div>
  );
}

export function WorldLiveChip({ ev }: { ev: WorldEvent | null }) {
  const l = ev?.live;
  if (!l || /not started|scheduled/i.test(l.status)) return null;
  const on = /progress|half|live|break/i.test(l.status) && !/finish/i.test(l.status);
  return (
    <Badge tone={on ? "live" : "settled"}>
      {l.home.name} {l.home.score ?? 0}–{l.away.score ?? 0} {l.away.name}
      {on ? ` · ${l.clock ?? l.period ?? "live"}` : ` · ${l.status}`}
    </Badge>
  );
}

/**
 * Everything World has on one match: live score, the price chart, every outcome to back or
 * oppose at live prices, and the fan's own positions on it.
 */
export function WorldMatchPanel({ markets, matchLabel }: { markets: WorldMarket[]; matchLabel: string }) {
  const ticker = markets.find((m) => m.eventTicker)?.eventTicker;
  const ev = useWorldEvent(ticker);
  const prices = useWorldPrices(markets.map((m) => m.marketTicker));
  const { positions, refresh } = useWorldPositions();
  const [pick, setPick] = useState<WorldPick | null>(null);
  const live = markets.map((m) => withLive(m, prices));
  const names = useMemo(() => Object.fromEntries(markets.filter((m) => m.marketTicker).map((m) => [m.marketTicker!, worldLabel(m)])), [markets]);
  const streaming = Object.keys(prices).length > 0;

  return (
    <>
      <div className="row" style={{ gap: 8, flexWrap: "wrap", margin: "-4px 0 8px" }}>
        <WorldLiveChip ev={ev} />
        <span className="umeta">
          World&apos;s own market on this match, traded in USDC on Solana. {streaming ? "Prices update live." : ""}
        </span>
      </div>
      <div className={`oddsrow${live.length === 2 ? " two" : ""}`}>
        {live.map((m) => (
          <button key={m.id} type="button" className="odd" disabled={m.status !== "open" || !m.yesMint} onClick={() => setPick({ market: m, side: "yes" })} title={`Back ${worldLabel(m)} on World`}>
            <span className="lbl">{worldLabel(m)}</span>
            <span className="val">{cents(m.yesPrice)}</span>
          </button>
        ))}
      </div>
      <div className="row" style={{ gap: 6, marginTop: 6, flexWrap: "wrap" }}>
        {live.filter((m) => m.status === "open" && m.noMint).map((m) => (
          <button key={m.id} type="button" className="chip" onClick={() => setPick({ market: m, side: "no" })}>
            Against {worldLabel(m)} · {cents(m.noPrice)}
          </button>
        ))}
      </div>
      {ev && <WorldChart ev={ev} names={names} />}
      <WorldPositions eventTicker={ticker} title="Your World positions on this match" positions={positions} onChange={refresh} />
      {pick && <WorldTradeSheet pick={pick} matchLabel={matchLabel} onClose={() => setPick(null)} onDone={refresh} />}
    </>
  );
}
