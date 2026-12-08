import "server-only";

/*
 * World (world.xyz) beyond prices: trading, charts, live scores, positions and the price stream.
 * Every call carries WORLD_API_KEY, so all of this stays on the server.
 *
 *   Metadata API  https://api.world.xyz/api/v1        events, history, live score, positions
 *   Order API     https://quote-api.world.xyz          builds a trade the fan signs
 *   Lander        https://lander.world.xyz             submits it (sendTransaction only)
 *   WebSocket     wss://api.world.xyz/api/v1/ws        world_prices and live channels
 *
 * World markets settle in CASH; the Order API routes USDC in and out, so fans pay and get paid in
 * USDC from their Terrace wallet on Solana mainnet. Winning shares are redeemed by World itself.
 */

const API = "https://api.world.xyz/api/v1";
const ORDER = "https://quote-api.world.xyz";
const LANDER = "https://lander.world.xyz";
export const WORLD_WS = "wss://api.world.xyz/api/v1/ws";
export const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TICKER = /^[A-Z0-9-]{3,80}$/;

export class WorldError extends Error {
  constructor(message: string, readonly status = 502, readonly code = "world") {
    super(message);
  }
}

export const worldKey = () => process.env.WORLD_API_KEY?.trim() || "";

function need() {
  const k = worldKey();
  if (!k) throw new WorldError("World isn't connected on this server.", 503, "no_key");
  return k;
}

async function get<T>(url: string, timeout = 15_000): Promise<T> {
  const r = await fetch(url, { headers: { "x-api-key": need() }, cache: "no-store", signal: AbortSignal.timeout(timeout) });
  const j = (await r.json().catch(() => ({}))) as T & { code?: string; msg?: string };
  if (!r.ok) throw new WorldError(friendly(j.code, j.msg) ?? `World answered ${r.status}`, r.status === 404 ? 404 : 502, j.code ?? "http");
  return j;
}

function friendly(code?: string, msg?: string): string | null {
  switch (code) {
    case "route_not_found": return "World has no price for that right now. Try a smaller amount.";
    case "price_impact_too_high": return "That's too big for World's book right now. Try a smaller amount.";
    case "zero_out_amount": return "That amount is too small.";
    case "leg_price_at_limit": return "This outcome is priced at its limit, so World isn't taking more.";
    default: return msg ?? null;
  }
}

const n = (v: unknown) => {
  const x = typeof v === "string" ? Number(v) : v;
  return typeof x === "number" && Number.isFinite(x) ? x : null;
};

// ---------- trading ----------

export type WorldOrder = {
  transaction: string;
  lastValidBlockHeight: number;
  /** Buy: USDC in, shares out. Sell: shares in, USDC out. All in whole units. */
  pay: number;
  get: number;
  minGet: number;
  priceImpactPct: number;
};

/**
 * Build a trade for the fan to sign. Nothing moves until they do.
 * Buy spends `amount` USDC on the outcome mint; sell turns `amount` shares back into USDC.
 */
export async function buildWorldOrder(o: { owner: string; mint: string; side: "buy" | "sell"; amount: number }): Promise<WorldOrder> {
  if (!B58.test(o.owner)) throw new WorldError("Sign in first.", 400, "owner");
  if (!B58.test(o.mint)) throw new WorldError("Unknown World market.", 400, "mint");
  if (!(o.amount > 0) || o.amount > 10_000) throw new WorldError("Pick an amount between $1 and $10,000.", 400, "amount");
  if (o.side === "buy" && o.amount < 1) throw new WorldError("Minimum $1.", 400, "amount");
  const [inputMint, outputMint] = o.side === "buy" ? [USDC, o.mint] : [o.mint, USDC];
  const q = new URLSearchParams({
    inputMint,
    outputMint,
    amount: String(Math.floor(o.amount * 1e6)), // USDC and World outcome tokens both use 6 decimals
    userPublicKey: o.owner,
    slippageBps: "300",
    prioritizationFeeLamports: "auto",
  });
  const r = await get<{ transaction?: string; lastValidBlockHeight?: number; inAmount: string; outAmount: string; minOutAmount: string; priceImpactPct?: string }>(`${ORDER}/order?${q}`);
  if (!r.transaction) throw new WorldError("World didn't return a trade to sign.", 502, "no_tx");
  return {
    transaction: r.transaction,
    lastValidBlockHeight: Number(r.lastValidBlockHeight ?? 0),
    pay: Number(r.inAmount) / 1e6,
    get: Number(r.outAmount) / 1e6,
    minGet: Number(r.minOutAmount) / 1e6,
    priceImpactPct: (n(r.priceImpactPct) ?? 0) * 100,
  };
}

async function mainnet<T>(method: string, params: unknown[]): Promise<T> {
  const rpc = process.env.SOLANA_MAINNET_RPC_URL || process.env.WORLD_RPC_URL || "https://api.mainnet-beta.solana.com";
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new WorldError(j.error.message, 502, "rpc");
  return j.result as T;
}

/**
 * Send a fan-signed World trade through Lander (it adds its own signature), then wait for it to
 * land on mainnet. Lander only does sendTransaction; confirmation is read from our own RPC.
 */
export async function submitWorldOrder(signed: string, lastValidBlockHeight: number): Promise<{ status: "Success" | "Failed" | "Pending"; signature: string; error?: string }> {
  const r = await fetch(LANDER, {
    method: "POST",
    headers: { "content-type": "application/json", "x-api-key": need() },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "sendTransaction", params: [signed, { encoding: "base64", skipPreflight: true }] }),
    signal: AbortSignal.timeout(15_000),
  });
  const j = (await r.json().catch(() => ({}))) as { result?: string; error?: { message?: string } };
  if (!j.result) throw new WorldError(j.error?.message || `Lander answered ${r.status}`, 502, "lander");
  const signature = j.result;
  const until = Date.now() + 45_000;
  while (Date.now() < until) {
    await new Promise((ok) => setTimeout(ok, 1500));
    const s = await mainnet<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>("getSignatureStatuses", [[signature]]).catch(() => null);
    const v = s?.value?.[0];
    if (v?.err) return { status: "Failed", signature, error: "The trade failed on chain. Nothing was spent beyond the network fee." };
    if (v && (v.confirmationStatus === "confirmed" || v.confirmationStatus === "finalized")) return { status: "Success", signature };
    if (lastValidBlockHeight) {
      const h = await mainnet<number>("getBlockHeight", []).catch(() => 0);
      if (h > lastValidBlockHeight) return { status: "Failed", signature, error: "It took too long and expired. Nothing was spent. Try again." };
    }
  }
  return { status: "Pending", signature };
}

// ---------- event: chart + live score ----------

export type WorldSeries = { ticker: string; points: [number, number][] };
export type WorldLive = { status: string; period: string | null; clock: string | null; home: { name: string; score: number | null }; away: { name: string; score: number | null } };
export type WorldEvent = { ticker: string; series: WorldSeries[]; live: WorldLive | null };

export async function getWorldEvent(ticker: string, hours = 48): Promise<WorldEvent> {
  if (!TICKER.test(ticker)) throw new WorldError("Unknown World event.", 400, "ticker");
  const end = Math.floor(Date.now() / 1000);
  const span = Math.min(14 * 24, Math.max(1, hours)) * 3600;
  const resolution = span <= 6 * 3600 ? 300 : span <= 48 * 3600 ? 900 : 3600;
  const [hist, live] = await Promise.allSettled([
    get<{ markets: { ticker: string; points: { ts: number; percentage: number }[] }[] }>(
      `${API}/event/${ticker}/percentage-history?startTs=${end - span}&endTs=${end}&resolution=${resolution}&maxMarkets=3`,
    ),
    get<{ summary?: { status?: string; period?: string; clock?: string; home?: { name: string; score?: number }; away?: { name: string; score?: number } } }>(`${API}/event/${ticker}/live`, 8_000),
  ]);
  const series =
    hist.status === "fulfilled"
      ? hist.value.markets.map((m) => ({ ticker: m.ticker, points: m.points.filter((p) => Number.isFinite(p.percentage)).map((p) => [p.ts, p.percentage] as [number, number]) }))
      : [];
  const s = live.status === "fulfilled" ? live.value.summary : undefined;
  return {
    ticker,
    series,
    live: s?.home && s?.away
      ? { status: s.status ?? "", period: s.period ?? null, clock: s.clock ?? null, home: { name: s.home.name, score: s.home.score ?? null }, away: { name: s.away.name, score: s.away.score ?? null } }
      : null,
  };
}

// ---------- positions ----------

export type WorldPosition = {
  marketTicker: string;
  eventTicker: string;
  title: string;
  outcome: "yes" | "no";
  mint: string;
  shares: number;
  cost: number;
  value: number | null;
  pnl: number | null;
  pnlPct: number | null;
  price: number | null;
  status: string;
  image: string | null;
};

export async function getWorldPositions(wallet: string): Promise<WorldPosition[]> {
  if (!B58.test(wallet)) throw new WorldError("Bad wallet address.", 400, "wallet");
  const r = await get<{ positions: Record<string, string | null>[] }>(`${API}/positions?wallet=${wallet}`);
  return (r.positions ?? [])
    .map((p) => ({
      marketTicker: String(p.marketTicker ?? ""),
      eventTicker: String(p.eventTicker ?? ""),
      title: String(p.marketTitle ?? p.marketTicker ?? ""),
      outcome: (p.outcome === "no" ? "no" : "yes") as "yes" | "no",
      mint: String(p.outcomeMint ?? ""),
      shares: (n(p.size) ?? 0) / 1e6,
      cost: (n(p.costBasisUsd) ?? 0) / 1e6,
      value: n(p.marketValueUsd) == null ? null : n(p.marketValueUsd)! / 1e6,
      pnl: n(p.unrealizedPnlUsd) == null ? null : n(p.unrealizedPnlUsd)! / 1e6,
      pnlPct: n(p.unrealizedPnlPercent),
      price: n(p.markPrice),
      status: String(p.status ?? ""),
      image: p.imageUrl ?? null,
    }))
    .filter((p) => p.shares > 0.000001);
}
