"use client";
import { useEffect, useState } from "react";
import { Icon } from "./Icon";
import { SectionHead } from "./ui";
import type { WorldMarket } from "@/lib/world";

const cents = (p: number | null) => (p === null ? "–" : `${Math.round(p * 100)}¢`);

/**
 * World markets: football prediction markets from world.xyz, read straight from Solana (see
 * lib/world.ts and /api/world). Read-only here, each card links out. Hidden when there's nothing.
 */
export function WorldMarkets({ limit = 6 }: { limit?: number }) {
  const [list, setList] = useState<WorldMarket[] | null>(null);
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
  const shown = (list ?? []).filter((m) => m.status !== "final").slice(0, limit);
  if (!shown.length) return null;
  return (
    <div className="sec">
      <SectionHead title="World markets" more="world.xyz" href="https://world.xyz" />
      <div className="umeta" style={{ margin: "-4px 0 8px" }}>
        What World, another football prediction market on Solana, is pricing.{" "}
        {shown.some((m) => m.priceSource === "quote") ? "Live prices from World's API." : "Prices are the last trade."}
      </div>
      <div className="world-list">
        {shown.map((m) => (
          <a key={m.id} href={m.url} target="_blank" rel="noreferrer" className="card world-card">
            <div className="row" style={{ gap: 8, alignItems: "flex-start" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                {m.league && <div className="eyebrow">{m.league}</div>}
                <div className="uname">{m.title}</div>
                {m.eventTitle ? (
                  <div className="umeta">
                    {m.eventTitle}
                    {m.closesAt ? ` · ${new Date(m.closesAt * 1000).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
                  </div>
                ) : (
                  m.outcomeLabel && <div className="umeta">{m.outcomeLabel}</div>
                )}
              </div>
              <Icon name="share" size={14} />
            </div>
            <div className="row" style={{ gap: 8, marginTop: 10 }}>
              <span className="world-price yes">Yes <b>{cents(m.yesPrice)}</b></span>
              <span className="world-price no">No <b>{cents(m.noPrice)}</b></span>
              {m.status === "indicative" && <span className="umeta">Result in</span>}
            </div>
          </a>
        ))}
      </div>
    </div>
  );
}
