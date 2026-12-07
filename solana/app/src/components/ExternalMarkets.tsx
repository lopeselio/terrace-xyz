"use client";
import { useCallback, useEffect, useState } from "react";
import { useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { useAccount } from "@/lib/account";
import type { FanMarket } from "@/lib/jupiter";
import type { MatchResponse } from "@/app/api/jupiter/match/route";
import { Icon } from "./Icon";
import { Badge, SectionHead, Sheet, SheetHead } from "./ui";

/*
 * Real markets for this match, next to Terrace's own:
 *   - Polymarket (Kalshi legacy) via Jupiter's Prediction API: backed with real USDC on Solana
 *     mainnet, signed by the fan's Privy wallet. Terrace's own markets are free test dollars on
 *     devnet; every screen here says which is which.
 *   - World (world.xyz): read from mainnet, priced by the last trade, linked out.
 */

export type ExternalFixture = { home: { name: string }; away: { name: string }; kickoff: number };

const cents = (p: number | null) => (p == null ? "–" : `${Math.round(p * 100)}¢`);
const usd = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: n < 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const silent = { uiOptions: { showWalletUIs: false } } as const;
const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j as { error?: string }).error || `HTTP ${r.status}`);
  return j as T;
}

/** The Privy embedded wallet, signing on mainnet (Terrace's own moves sign on devnet). */
function useMainnetSigner() {
  const { wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const wallet = wallets.find((w) => (w as { standardWallet?: { name?: string } }).standardWallet?.name === "Privy") ?? wallets[0] ?? null;
  return useCallback(
    async (txB64: string) => {
      if (!wallet) throw new Error("Sign in first.");
      const { signedTransaction } = await signTransaction({ transaction: b64ToBytes(txB64), wallet, chain: "solana:mainnet", options: silent });
      return bytesToB64(signedTransaction);
    },
    [wallet, signTransaction],
  );
}

export function ExternalMarkets({ fixture, showWorld = true }: { fixture: ExternalFixture; showWorld?: boolean }) {
  const [data, setData] = useState<MatchResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [backing, setBacking] = useState<FanMarket | null>(null);

  useEffect(() => {
    let alive = true;
    const q = new URLSearchParams({ home: fixture.home.name, away: fixture.away.name, kickoff: String(fixture.kickoff), world: showWorld ? "1" : "0" });
    fetch(`/api/jupiter/match?${q}`)
      .then(async (r) => (r.ok ? r.json() : Promise.reject(new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`))))
      .then((d: MatchResponse) => alive && setData(d))
      .catch((e: Error) => alive && setErr(e.message));
    return () => {
      alive = false;
    };
  }, [fixture.home.name, fixture.away.name, fixture.kickoff, showWorld]);

  if (err && !data) return null;
  if (!data) return null;
  const ev = data.events[0];
  const provider = data.markets[0]?.provider === "kalshi" ? "Kalshi" : "Polymarket";
  const result = data.markets.filter((m) => m.kind === "result");
  const extras = data.markets.filter((m) => m.kind !== "result");

  return (
    <>
      {ev && (
        <div className="sec">
          <SectionHead title={`On ${provider} via Jupiter`} more={ev.url ? "All markets" : undefined} href={ev.url ?? undefined}>
            <Badge tone="amber" icon="dollar">Real money</Badge>
          </SectionHead>
          <div className="umeta" style={{ margin: "-4px 0 10px" }}>
            {provider}&apos;s own market for this match, traded in USDC on Solana. Terrace&apos;s markets above use free test dollars.
            {ev.volume > 0 && <> · {usd(ev.volume)} traded</>}
            {data.tradingActive === false && <> · trading paused</>}
          </div>
          {result.length > 0 && (
            <div className={`oddsrow${result.length === 2 ? " two" : ""}`}>
              {result.map((m) => (
                <MarketButton key={m.marketId} m={m} onBack={setBacking} />
              ))}
            </div>
          )}
          {extras.length > 0 && (
            <div className="oddsrow" style={{ marginTop: 6 }}>
              {extras.map((m) => (
                <MarketButton key={m.marketId} m={m} onBack={setBacking} />
              ))}
            </div>
          )}
          <MyRealPicks marketIds={data.markets.map((m) => m.marketId)} labels={Object.fromEntries(data.markets.map((m) => [m.marketId, m.label]))} />
        </div>
      )}

      {showWorld && data.world.length > 0 && (
        <div className="sec">
          <SectionHead title="On World" more="world.xyz" href="https://world.xyz/markets/sports" />
          <div className="umeta" style={{ margin: "-4px 0 8px" }}>World&apos;s markets on these clubs, read from Solana. Prices are the last trade; trade them on world.xyz.</div>
          <div className="world-list">
            {data.world.map((m) => (
              <a key={m.id} href={m.url} target="_blank" rel="noreferrer" className="card world-card">
                <div className="row" style={{ gap: 8 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    {m.league && <div className="eyebrow">{m.league}</div>}
                    <div className="uname">{m.title}</div>
                  </div>
                  <span className="umeta">Yes <b>{cents(m.yesPrice)}</b></span>
                  <Icon name="arrowUpRight" size={14} />
                </div>
              </a>
            ))}
          </div>
        </div>
      )}

      {backing && <BackSheet m={backing} matchLabel={`${fixture.home.name} v ${fixture.away.name}`} onClose={() => setBacking(null)} />}
    </>
  );
}

function MarketButton({ m, onBack }: { m: FanMarket; onBack: (m: FanMarket) => void }) {
  return (
    <button type="button" className="odd" disabled={!m.canBuy} onClick={() => onBack(m)} title={m.canBuy ? `Back ${m.label}` : "Not open for new bets"}>
      <span className="lbl">{m.label}</span>
      <span className="val">{cents(m.yes)}</span>
    </button>
  );
}

type Quote = { contracts: number; cost: number; fee: number; payout: number; maxPrice: number | null };
type Built = { transaction: string; execution: { context: Record<string, unknown> } | null; order: Quote | null };

/** Amount → quote → explicit real-money confirmation → Privy signs on mainnet → Jupiter executes. */
function BackSheet({ m, matchLabel, onClose }: { m: FanMarket; matchLabel: string; onClose: () => void }) {
  const { address, status } = useAccount();
  const sign = useMainnetSigner();
  const [amount, setAmount] = useState(5);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [funds, setFunds] = useState<{ sol: number; usdc: number } | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState<"quote" | "send" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sig, setSig] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!address) return;
    fetch(`/api/jupiter/positions?owner=${address}&funds=only`)
      .then((r) => r.json())
      .then((d: { funds?: { sol: number; usdc: number } | null }) => setFunds(d.funds ?? null))
      .catch(() => {});
  }, [address]);
  useEffect(() => setQuote(null), [amount]);

  const build = () => post<Built>("/api/jupiter/order", { marketId: m.marketId, side: "yes", amount, owner: address });

  const getQuote = async () => {
    setErr(null);
    setBusy("quote");
    try {
      const b = await build();
      setQuote(b.order);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const backIt = async () => {
    setErr(null);
    setBusy("send");
    try {
      // Fresh build: blockhashes expire in about a minute, and the fan may have read the small print.
      const b = await build();
      const signed = await sign(b.transaction);
      const r = await post<{ status: string; signature: string | null; error?: string }>("/api/jupiter/execute", { signedTransaction: signed, context: b.execution?.context });
      if (r.status !== "Success" || !r.signature) throw new Error(r.error || "Jupiter couldn't place it.");
      setSig(r.signature);
    } catch (e) {
      const msg = (e as Error).message;
      setErr(/reject|denied|cancel/i.test(msg) ? "Cancelled. Nothing was placed." : msg);
    } finally {
      setBusy(null);
    }
  };

  const short = funds != null && (funds.usdc < amount || funds.sol < 0.002);
  const est = m.yes ? amount / m.yes : null;

  return (
    <Sheet onClose={onClose}>
      <SheetHead eyebrow={<>Real money · {m.provider === "kalshi" ? "Kalshi" : "Polymarket"} via Jupiter</>} title={`Back ${m.label}`} onClose={onClose} />
      <div style={{ padding: "0 var(--gutter) 20px", display: "grid", gap: 12 }}>
        <div className="card redish" style={{ padding: 12 }}>
          <div className="uname">This is real money, not Terrace test dollars.</div>
          <div className="umeta" style={{ marginTop: 4 }}>
            You pay in USDC from your Terrace wallet on Solana mainnet. If {m.label.toLowerCase().startsWith("draw") ? "it's a draw" : m.label} at full time you get $1 for each share; if not, you lose what you put in. Jupiter fills the order on Polymarket. Terrace takes no cut.
          </div>
        </div>

        <div className="umeta">{matchLabel} · now {cents(m.yes)} a share (about a {Math.round((m.yes ?? 0) * 100)}% chance)</div>

        {sig ? (
          <div className="card greenish" style={{ padding: 12 }}>
            <div className="uname">Placed. Your shares show up once Jupiter fills the order.</div>
            <a className="textbtn" href={`https://solscan.io/tx/${sig}`} target="_blank" rel="noreferrer">See it on Solscan <Icon name="arrowUpRight" size={12} /></a>
          </div>
        ) : status !== "ready" || !address ? (
          <div className="umeta">Sign in to back real markets.</div>
        ) : (
          <>
            <div className="row" style={{ gap: 6 }}>
              {[5, 10, 25].map((a) => (
                <button key={a} type="button" className={`chip${amount === a ? " on" : ""}`} onClick={() => setAmount(a)}>${a}</button>
              ))}
              <label className="field row" style={{ padding: "6px 10px", flex: 1 }}>
                $<input inputMode="decimal" value={amount} onChange={(e) => setAmount(Math.max(0, Number(e.target.value.replace(/[^0-9.]/g, "")) || 0))} aria-label="Amount in dollars" />
              </label>
            </div>
            <div className="umeta">Minimum $5. {est ? <>About {usd(est)} back if it comes in, before fees.</> : null}</div>

            {funds && (
              <div className="umeta">
                In your wallet on mainnet: {usd(funds.usdc)} USDC · {funds.sol.toFixed(4)} SOL for fees
              </div>
            )}
            {short && (
              <div className="card" style={{ padding: 12 }}>
                <div className="uname">Top up first</div>
                <div className="umeta" style={{ marginTop: 4 }}>Send USDC and a little SOL (0.01 is plenty) on Solana mainnet to your Terrace wallet:</div>
                <button
                  type="button"
                  className="chip"
                  style={{ marginTop: 8, maxWidth: "100%", overflow: "hidden", textOverflow: "ellipsis" }}
                  onClick={() => navigator.clipboard?.writeText(address).then(() => setCopied(true))}
                >
                  <Icon name={copied ? "check" : "copy"} size={14} /> {address.slice(0, 6)}…{address.slice(-6)}
                </button>
              </div>
            )}

            {quote && (
              <div className="card" style={{ padding: 12 }}>
                <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">Shares</span><b>{quote.contracts.toFixed(2)}</b></div>
                <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">You pay (incl. {usd(quote.fee)} fee)</span><b>{usd(quote.cost)}</b></div>
                <div className="row" style={{ justifyContent: "space-between" }}><span className="umeta">If it comes in</span><b>{usd(quote.payout)}</b></div>
              </div>
            )}

            {quote && (
              <label className="row" style={{ gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} style={{ marginTop: 3 }} />
                <span className="umeta">I understand this spends real USDC on Solana mainnet, outside Terrace&apos;s free game, and I can lose all of it.</span>
              </label>
            )}

            {err && <div className="umeta" style={{ color: "var(--red-ink)" }}>{err}</div>}

            {!quote ? (
              <button type="button" className="cta cta-ghost" disabled={busy != null || amount < 5} onClick={getQuote}>
                {busy === "quote" ? "Getting a price…" : "Check the price"}
              </button>
            ) : (
              <button type="button" className="cta cta-red" disabled={!agreed || busy != null || short} onClick={backIt}>
                {busy === "send" ? "Placing…" : `Back it with ${usd(amount)} real money`}
              </button>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}

type Pos = { pubkey: string; marketId: string; isYes: boolean; contracts: string; contractsDecimal?: string; totalCostUsd: string; valueUsd: string | null; claimable: boolean; claimed: boolean };

/** The fan's real-money shares on this match, with Collect once a winner is settled. */
function MyRealPicks({ marketIds, labels }: { marketIds: string[]; labels: Record<string, string> }) {
  const { address } = useAccount();
  const sign = useMainnetSigner();
  const [pos, setPos] = useState<Pos[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const ids = marketIds.join(",");

  useEffect(() => {
    if (!address) return;
    const want = new Set(ids.split(","));
    fetch(`/api/jupiter/positions?owner=${address}`)
      .then((r) => r.json())
      .then((d: { positions?: Pos[] }) => setPos((d.positions ?? []).filter((p) => want.has(p.marketId))))
      .catch(() => {});
  }, [address, ids, tick]);

  const collect = async (p: Pos) => {
    setMsg(null);
    try {
      const b = await post<{ transaction: string }>("/api/jupiter/claim", { positionPubkey: p.pubkey, owner: address });
      const signed = await sign(b.transaction);
      await post("/api/jupiter/execute", { signedTransaction: signed, kind: "claim" });
      setMsg("Collected. The dollars are in your wallet.");
      setTick((t) => t + 1);
    } catch (e) {
      setMsg((e as Error).message);
    }
  };

  if (!pos.length) return null;
  return (
    <div className="card" style={{ marginTop: 10, padding: 12 }}>
      <div className="eyebrow">Your real-money picks</div>
      {pos.map((p) => (
        <div key={p.pubkey} className="row" style={{ justifyContent: "space-between", marginTop: 8 }}>
          <div style={{ minWidth: 0 }}>
            <div className="uname">{p.isYes ? "" : "Against: "}{labels[p.marketId] ?? p.marketId}</div>
            <div className="umeta">
              {Number(p.contractsDecimal ?? p.contracts).toFixed(2)} shares · paid {usd(Number(p.totalCostUsd) / 1e6)}
              {p.valueUsd != null && <> · worth {usd(Number(p.valueUsd) / 1e6)}</>}
            </div>
          </div>
          {p.claimable && !p.claimed && (
            <button type="button" className="btn-out" onClick={() => collect(p)}>Collect</button>
          )}
        </div>
      ))}
      {msg && <div className="umeta" style={{ marginTop: 8 }}>{msg}</div>}
    </div>
  );
}
