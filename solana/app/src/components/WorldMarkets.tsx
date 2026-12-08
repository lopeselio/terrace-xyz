"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { Badge, SectionHead } from "./ui";
import { WorldPositions, WorldTradeSheet, useWorldPositions, useWorldPrices, withLive, worldLabel } from "./WorldTrade";
import type { WorldMarket } from "@/lib/world";

const cents = (p: number | null) => (p === null ? "–" : `${Math.round(p * 100)}¢`);
/** Kickoff, or "In play" while the match is on (World keeps trading through it). */
const when = (m: WorldMarket) => {
  const k = m.kickoff ?? m.closesAt;
  if (!k) return "";
  const now = Date.now() / 1000;
  if (m.kickoff && now >= k && now < k + 2.25 * 3600) return " · In play";
  return ` · ${new Date(k * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}`;
};

/**
 * World markets: football prediction markets from world.xyz (see lib/world.ts and /api/world).
 * Prices stream live from World; Yes / No open a real-money trade through World's Order API,
 * and the fan's open World positions sit on top. Hidden when there's nothing.
 */
export function WorldMarkets({ limit = 6 }: { limit?: number }) {
  const [list, setList] = useState<WorldMarket[] | null>(null);
  const [pick, setPick] = useState<{ market: WorldMarket; side: "yes" | "no" } | null>(null);
  const { positions, refresh } = useWorldPositions();
  useEffect(() => {
    let alive = true;
    fetch("/api/world")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { markets?: WorldMarket[] } | null) => alive && setList(d?.markets ?? []))
      .catch(() => alive && setList([]));
    return () => {
      alive = false;
    };
  }, []);
  const base = (list ?? []).filter((m) => m.status !== "final").slice(0, limit);
  const prices = useWorldPrices(base.map((m) => m.marketTicker));
  const shown = base.map((m) => withLive(m, prices));
  if (!shown.length) return null;
  const tradable = shown.some((m) => m.marketTicker && m.yesMint);
  return (
    <div className="sec">
      <SectionHead title="World markets" more="world.xyz" href="https://world.xyz">
        {tradable && <Badge tone="amber" icon="dollar">Real money</Badge>}
      </SectionHead>
      <div className="umeta" style={{ margin: "-4px 0 8px" }}>
        World, another football prediction market on Solana.{" "}
        {Object.keys(prices).length ? "Prices update live from World." : shown.some((m) => m.priceSource === "quote") ? "Live prices from World's API." : "Prices are the last trade."}
        {tradable && " Back any outcome with USDC, right here."}
      </div>
      <WorldPositions positions={positions} onChange={refresh} />
      <div className="world-list" style={{ marginTop: 10 }}>
        {shown.map((m) => (
          <div key={m.id} className="card world-card">
            <a href={m.url} target="_blank" rel="noreferrer" className="row" style={{ gap: 8, alignItems: "flex-start", color: "var(--ink)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {m.league && <div className="eyebrow">{m.league}</div>}
                <div className="uname">{m.title}</div>
                {m.eventTitle ? (
                  <div className="umeta">
                    {m.eventTitle}
                    {when(m)}
                  </div>
                ) : (
                  m.outcomeLabel && <div className="umeta">{m.outcomeLabel}</div>
                )}
              </div>
              <Icon name="arrowUpRight" size={14} />
            </a>
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              {m.marketTicker && m.yesMint && m.status === "open" ? (
                <>
                  <button type="button" className="world-price yes" onClick={() => setPick({ market: m, side: "yes" })} aria-label={`Back ${worldLabel(m)} at ${cents(m.yesPrice)}`}>
                    Yes <b>{cents(m.yesPrice)}</b>
                  </button>
                  <button type="button" className="world-price no" onClick={() => setPick({ market: m, side: "no" })} aria-label={`Against ${worldLabel(m)} at ${cents(m.noPrice)}`}>
                    No <b>{cents(m.noPrice)}</b>
                  </button>
                </>
              ) : (
                <>
                  <span className="world-price yes">Yes <b>{cents(m.yesPrice)}</b></span>
                  <span className="world-price no">No <b>{cents(m.noPrice)}</b></span>
                </>
              )}
              {m.status === "indicative" && <span className="umeta">Result in</span>}
            </div>
          </div>
        ))}
      </div>
      {pick && <WorldTradeSheet pick={pick} onClose={() => setPick(null)} onDone={refresh} />}
    </div>
  );
}
