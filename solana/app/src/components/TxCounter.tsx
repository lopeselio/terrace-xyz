"use client";
import { useCallback, useEffect, useState } from "react";
import { RollingNumber } from "./RollingNumber";
import type { TxCount } from "@/lib/server/txcount";

/*
 * Transactions across Terrace's two programs, then each program and the instructions behind them.
 * Re-reads the server's count every 30 seconds while the tab is open and rolls the number up when it moves.
 */
const EVERY = 30_000;
const n = (v: number) => v.toLocaleString("en-GB");
const ago = (s: number) => (s < 45 ? "just now" : s < 5400 ? `${Math.round(s / 60)}m ago` : `${Math.round(s / 3600)}h ago`);
const words = (ix: string) => ix.replace(/([A-Z])/g, " $1").toLowerCase();

export function TxCounter({ opsKey, initial }: { opsKey: string; initial: TxCount | null }) {
  const [c, setC] = useState(initial);
  const [since] = useState(initial?.total ?? null);
  const [down, setDown] = useState(false);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/ops/txs?key=${encodeURIComponent(opsKey)}`, { cache: "no-store" });
      if (!res.ok) throw new Error();
      setC((await res.json()) as TxCount);
      setDown(false);
    } catch {
      setDown(true);
    }
    setNow(Math.floor(Date.now() / 1000));
  }, [opsKey]);

  useEffect(() => {
    if (!initial) load();
    const id = setInterval(() => !document.hidden && load(), EVERY);
    const tick = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 15_000);
    return () => (clearInterval(id), clearInterval(tick));
  }, [initial, load]);

  if (!c) return <p className="ops-note">Counting transactions{down ? ": the server isn't answering, retrying shortly" : "…"}</p>;
  const fresh = since === null ? 0 : c.total - since;
  const max = Math.max(1, ...c.instructions.map((x) => x.count));
  return (
    <div className="ops-split" style={{ marginTop: 0 }}>
      <section className="ops-card ops-live">
        <div className="ops-tile-label"><i className={down ? "ops-dot off" : "ops-dot"} aria-hidden /> Transactions across Terrace&apos;s programs</div>
        <div className="ops-live-value"><RollingNumber value={c.total} format={n} /></div>
        <div className="ops-tile-sub">
          {n(c.last24h)} in the last 24h · {n(c.signers)} signers · {fresh > 0 ? `+${n(fresh)} since you opened this · ` : ""}slot {n(c.slot)}
        </div>
        <table className="ops-table ops-contracts" style={{ marginTop: 12 }}>
          <tbody>
            {c.programs.map((p) => (
              <tr key={p.address}>
                <td>{p.name}</td>
                <td className="mono"><a href={`https://explorer.solana.com/address/${p.address}?cluster=devnet`} target="_blank" rel="noreferrer">{`${p.address.slice(0, 6)}…${p.address.slice(-4)}`}</a></td>
                <td>{n(p.txs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="ops-live-foot">
          <span>Checked {ago(now - c.at)} · updates every 30s{down ? " · couldn't reach the server" : ""}</span>
        </div>
      </section>
      <section className="ops-card">
        <h3>By instruction</h3>
        <div className="ops-scroll">
          <table className="ops-table ops-contracts">
            <thead><tr><th>Instruction</th><th>Program</th><th>Calls</th><th aria-hidden /></tr></thead>
            <tbody>
              {c.instructions.map((x) => (
                <tr key={`${x.program}:${x.name}`}>
                  <td>{words(x.name)}</td>
                  <td>{x.program}</td>
                  <td>{n(x.count)}</td>
                  <td className="bar"><i><b style={{ width: `${(x.count / max) * 100}%` }} /></i></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="ops-tile-sub" style={{ marginTop: 10 }}>A transaction counts once in the total and once for each program it calls; one transaction can carry several instructions.</p>
      </section>
    </div>
  );
}
