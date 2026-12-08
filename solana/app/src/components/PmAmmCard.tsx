"use client";
import { useCallback, useEffect, useState } from "react";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { useAccount } from "@/lib/account";
import { showError } from "@/lib/errors";
import type { PmView, Trade } from "@/lib/server/pmamm";
import { ago, Badge, SectionHead } from "./ui";

/*
 * Live price on the PREDICT pm-AMM: one "<home> win?" market per big match, traded in test USDC on
 * Solana devnet. The price moves with every trade, liquidity thins toward full time (that's the
 * pm-AMM's design for outcomes that settle at a deadline), and the Terrace Resolver settles it.
 */

type IxJson = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string };
const toIx = (j: IxJson) =>
  new TransactionInstruction({
    programId: new PublicKey(j.programId),
    keys: j.keys.map((k) => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
    data: Buffer.from(j.data, "base64"),
  });

const cents = (p: number) => `${Math.round(p * 100)}¢`;
const usd = (n: number) => `$${n.toFixed(2)}`;
const left = (s: number) => (s <= 0 ? "closed" : s < 3600 ? `${Math.ceil(s / 60)}m left` : s < 86_400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m left` : `${Math.floor(s / 86_400)}d left`);

export function PmAmmCard({ fixtureId, home }: { fixtureId: number; home: string }) {
  const { address, send } = useAccount();
  const [v, setV] = useState<PmView | null | undefined>(undefined);
  const [amount, setAmount] = useState(10);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await fetch(`/api/pmamm?fixture=${fixtureId}&history=1${address ? `&user=${address}` : ""}`).catch(() => null);
    setV(r?.ok ? await r.json() : null);
  }, [fixtureId, address]);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  if (!v) return null;

  const trade = async (kind: "buy" | "sell" | "claim", side?: "yes" | "no", amt?: number) => {
    setBusy(`${kind}${side ?? ""}`);
    setErr(null);
    try {
      await send({
        label: `pmamm-${kind}`,
        dollars: kind === "buy" ? amt : undefined,
        units: 1_000_000,
        ixs: async (me) => {
          const r = await fetch("/api/pmamm/tx", { method: "POST", body: JSON.stringify({ fixture: fixtureId, user: me.toBase58(), kind, side, amount: amt }) });
          const j = (await r.json()) as { ixs?: IxJson[]; error?: string };
          if (!r.ok || !j.ixs) throw new Error(j.error ?? "Couldn't price that trade.");
          return j.ixs.map(toIx);
        },
      });
      await load();
    } catch (e) {
      console.warn("[pm-AMM trade]", e);
      setErr(showError(e));
    } finally {
      setBusy(null);
    }
  };

  const topUp = async () => {
    if (!address) return;
    setBusy("faucet");
    try {
      const r = await fetch("/api/pmamm/faucet", { method: "POST", body: JSON.stringify({ address }) });
      if (!r.ok) throw new Error("The test USDC tap gives once an hour. Try again soon.");
      await load();
    } catch (e) {
      setErr(showError(e));
    } finally {
      setBusy(null);
    }
  };

  const me = v.me;
  const won = v.winner && me ? (v.winner === "yes" ? me.yes : me.no) : 0;
  const open = !v.resolved && v.secondsLeft > 0;

  return (
    <div className="pmamm" style={{ marginTop: 18 }}>
      <SectionHead title="Live price · pm-AMM">
        <Badge tone="terrace">Test USDC</Badge>
      </SectionHead>
      <div className="umeta" style={{ margin: "-4px 0 10px" }}>
        {home} win? Traded on PREDICT&apos;s pm-AMM on Solana. The price moves with every trade and liquidity thins toward full time. Settled by the Terrace Resolver.
      </div>
      <div className="card" style={{ padding: 14 }}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline" }}>
          <b style={{ fontSize: 15 }}>{v.title}</b>
          <span className="umeta">{v.resolved ? `Settled ${v.winner === "yes" ? "YES" : "NO"}` : left(v.secondsLeft)}</span>
        </div>
        <PriceChart history={v.history ?? []} now={v.price} trades={v.trades ?? []} volume={v.volume} />
        <div className="row" style={{ gap: 8, marginTop: 10 }}>
          <button className="odd" disabled={!open || !!busy || !address} onClick={() => trade("buy", "yes", amount)} style={{ flex: 1 }}>
            <span className="umeta">YES · {home} win</span>
            <b style={{ fontSize: 20 }}>{cents(v.price)}</b>
          </button>
          <button className="odd" disabled={!open || !!busy || !address} onClick={() => trade("buy", "no", amount)} style={{ flex: 1 }}>
            <span className="umeta">NO · draw or loss</span>
            <b style={{ fontSize: 20 }}>{cents(1 - v.price)}</b>
          </button>
        </div>
        {open && (
          <div className="row" style={{ gap: 6, marginTop: 10 }}>
            {[5, 10, 25].map((n) => (
              <button key={n} className={`chip${amount === n ? " on" : ""}`} onClick={() => setAmount(n)}>${n}</button>
            ))}
            <span className="umeta" style={{ marginLeft: "auto" }}>{busy?.startsWith("buy") ? "Trading…" : `Tap a side to buy $${amount}`}</span>
          </div>
        )}
        {!!v.trades?.length && <LiveFlow trades={v.trades} me={address} />}
        {err && <div className="umeta" role="alert" style={{ color: "var(--red-ink)", marginTop: 8 }}>{err}</div>}
        {me && (
          <div style={{ marginTop: 12, borderTop: "1px solid var(--line, #2a2f3a)", paddingTop: 10 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <span className="umeta">Test USDC {usd(me.usdc)}</span>
              {me.usdc < amount && (
                <button className="textbtn" disabled={!!busy} onClick={topUp}>{busy === "faucet" ? "Topping up…" : "Get 1,000 test USDC"}</button>
              )}
            </div>
            {(me.yes > 0.001 || me.no > 0.001) && (
              <div className="row" style={{ justifyContent: "space-between", marginTop: 6 }}>
                <span>
                  You hold {me.yes > 0.001 && `${me.yes.toFixed(2)} YES`}{me.yes > 0.001 && me.no > 0.001 && " · "}{me.no > 0.001 && `${me.no.toFixed(2)} NO`}
                  <span className="umeta"> · worth {usd(me.value)}</span>
                </span>
                {open && (
                  <span className="row" style={{ gap: 6 }}>
                    {me.yes > 0.001 && <button className="chip" disabled={!!busy} onClick={() => trade("sell", "yes", Math.floor(me.yes * 1e6) / 1e6)}>Sell YES</button>}
                    {me.no > 0.001 && <button className="chip" disabled={!!busy} onClick={() => trade("sell", "no", Math.floor(me.no * 1e6) / 1e6)}>Sell NO</button>}
                  </span>
                )}
              </div>
            )}
            {v.resolved && won > 0.001 && (
              <button className="btn primary" style={{ width: "100%", marginTop: 10 }} disabled={!!busy} onClick={() => trade("claim")}>
                Collect {usd(won)}
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const RANGES = { "1H": 3600, "6H": 6 * 3600, "24H": 86_400, ALL: Infinity } as const;
type Range = keyof typeof RANGES;

/** YES and NO price over time: a step line (the price only moves on a trade), drawn in plain SVG. */
function PriceChart({ history, now, trades, volume }: { history: { t: number; p: number }[]; now: number; trades: Trade[]; volume?: number }) {
  const [range, setRange] = useState<Range>("ALL");
  const W = 320, H = 120, PAD = 4;
  const end = Math.floor(Date.now() / 1000);
  const span = RANGES[range];
  const all = [...history, { t: end, p: now }];
  const start = span === Infinity ? Math.min(all[0].t, end - 600) : end - span;
  // Carry the last price from before the window into it, so the line starts at the left edge.
  const before = all.filter((h) => h.t < start).pop();
  const pts = [...(before ? [{ t: start, p: before.p }] : []), ...all.filter((h) => h.t >= start)];
  // Before our first sample the market sat at its opening price: extend it to the left edge.
  if (pts[0].t > start) pts.unshift({ t: start, p: pts[0].p });
  const x = (t: number) => PAD + ((t - start) / Math.max(end - start, 1)) * (W - 2 * PAD);
  const y = (p: number) => PAD + (1 - p) * (H - 2 * PAD);
  const path = (f: (p: number) => number) =>
    pts.map((h, i) => (i === 0 ? `M${x(h.t).toFixed(1)},${y(f(h.p)).toFixed(1)}` : `H${x(h.t).toFixed(1)}V${y(f(h.p)).toFixed(1)}`)).join("");
  const yes = path((p) => p);
  const no = path((p) => 1 - p);
  const moves = trades.length || Math.max(history.length - 1, 0);
  // Volume bars along the bottom, one per trade in view, height by its USDC leg.
  const inView = trades.filter((t) => t.time >= start);
  const maxUsdc = Math.max(...inView.map((t) => t.usdc), 1);
  return (
    <div style={{ marginTop: 10 }}>
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
        <span className="umeta">
          <b style={{ color: "var(--green)" }}>Yes {cents(now)}</b> · <b style={{ color: "var(--red, #e5484d)" }}>No {cents(1 - now)}</b> · {moves ? `${moves} trade${moves > 1 ? "s" : ""}` : "no trades yet"}{volume ? ` · $${volume.toFixed(0)} traded` : ""}
        </span>
        <span className="row" style={{ gap: 4 }}>
          {(Object.keys(RANGES) as Range[]).map((r) => (
            <button key={r} className={`chip${range === r ? " on" : ""}`} style={{ padding: "2px 8px", fontSize: 11 }} onClick={() => setRange(r)}>{r}</button>
          ))}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} preserveAspectRatio="none" role="img" aria-label={`Yes price ${cents(now)}`} style={{ marginTop: 6, display: "block" }}>
        {[0.25, 0.5, 0.75].map((g) => (
          <line key={g} x1={0} x2={W} y1={y(g)} y2={y(g)} stroke="currentColor" strokeOpacity={g === 0.5 ? 0.18 : 0.08} strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        ))}
        <path d={`${yes}V${H}H${x(pts[0].t)}Z`} fill="var(--green)" fillOpacity={0.1} />
        <path d={no} fill="none" stroke="var(--red, #e5484d)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        <path d={yes} fill="none" stroke="var(--green)" strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {inView.map((t) => (
          <rect key={t.signature} x={x(t.time) - 1.5} y={H - 2 - (t.usdc / maxUsdc) * 22} width={3} height={(t.usdc / maxUsdc) * 22} fill={t.side === "yes" ? "var(--green)" : "var(--red, #e5484d)"} fillOpacity={0.55} />
        ))}
        <circle cx={x(end)} cy={y(now)} r={3.5} fill="var(--green)" />
        <circle cx={x(end)} cy={y(1 - now)} r={3.5} fill="var(--red, #e5484d)" />
      </svg>
    </div>
  );
}

/** The last few trades, as they land (indexed by Envio from Solana). */
function LiveFlow({ trades, me }: { trades: Trade[]; me: string | null }) {
  return (
    <div style={{ marginTop: 10 }}>
      <div className="umeta" style={{ marginBottom: 4 }}>Live flow · indexed by Envio</div>
      {trades.slice(0, 5).map((t) => (
        <a
          key={t.signature}
          href={`https://explorer.solana.com/tx/${t.signature}?cluster=devnet`}
          target="_blank"
          rel="noreferrer"
          className="row"
          style={{ justifyContent: "space-between", fontSize: 13, padding: "3px 0", color: "inherit", textDecoration: "none" }}
        >
          <span>
            <b style={{ color: t.side === "yes" ? "var(--green)" : "var(--red, #e5484d)" }}>{t.buy ? "Bought" : "Sold"} {t.side.toUpperCase()}</b>{" "}
            <span className="umeta">{t.trader === me ? "you" : `${t.trader.slice(0, 4)}…${t.trader.slice(-4)}`}</span>
          </span>
          <span className="umeta">${t.usdc.toFixed(2)} · {t.shares.toFixed(1)} sh · {ago(t.time)}</span>
        </a>
      ))}
    </div>
  );
}
