import "server-only";
import type { WorldMarket } from "./world";

/**
 * Jupiter Prediction Market API (beta): real Polymarket football markets, traded from a Solana
 * wallet with USDC on mainnet. Server only: the API key never reaches the browser.
 *
 * - Reads (events, search, markets, orderbook, positions) work without a key at Jupiter's
 *   keyless rate (0.5 RPS). Set JUPITER_API_KEY (free, self-serve at developers.jup.ag/portal)
 *   for 1 RPS on the free plan and request logs.
 * - POST /orders returns an unsigned v0 transaction. The fan signs it with the Privy embedded
 *   wallet on mainnet and we hand it back to Jupiter's POST /execute.
 * - Buy orders from US, South Korea and Australia IPs are rejected (`unsupported_region`). Jupiter
 *   sees OUR server's IP, so the trade routes also gate on the fan's own country (see
 *   `blockedRegion`), and pin a non-US Vercel region.
 * - Kalshi is legacy on Jupiter: readable, sellable, claimable, but new buys fail with
 *   `kalshi_buys_disabled`. Polymarket is the default provider.
 * - Prices are micro USD (1_000_000 = $1). Minimum order is $5.
 *
 * Football is `category=sports&tags=soccer`; `subcategory` is the league code (epl, ucl, lal, sea,
 * uel, …). Each fixture event holds many binary markets told apart by `sportsMarketType`
 * (moneyline, totals, both_teams_to_score, spreads, soccer_exact_score, …).
 */

export const JUP_BASE = process.env.JUPITER_API_BASE || "https://api.jup.ag/prediction/v1";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const JUPUSD_MINT = "JuprjznTrTSp2UFa3ZBUFgwdAmtZCq4MQCwysN55USD";
export const MIN_ORDER_USD = 5;
/** Terrace's own cap per order, on top of Jupiter's. Real money: keep it small by default. */
export const MAX_ORDER_USD = Number(process.env.JUPITER_MAX_ORDER_USD || 100);
/** Countries where Jupiter rejects buy orders. */
export const BLOCKED_COUNTRIES = ["US", "KR", "AU"] as const;

export type Provider = "polymarket" | "kalshi" | "bisonfi";
export type EventFilter = "new" | "live" | "trending" | "upcoming";

// ---------- types (the fields Terrace uses; Jupiter returns more) ----------

export interface JupPricing {
  buyYesPriceUsd: number | null;
  buyNoPriceUsd: number | null;
  sellYesPriceUsd: number | null;
  sellNoPriceUsd: number | null;
  /** Traded volume in whole dollars. */
  volume: number;
}

export interface JupTeam {
  name: string;
  imageUrl?: string | null;
  color?: string | null;
  abbreviation?: string | null;
}

export interface JupMarket {
  provider: Provider;
  marketId: string;
  status: "open" | "closed" | "cancelled" | string;
  result: "yes" | "no" | null;
  title: string;
  openTime: number;
  closeTime: number;
  resolveAt: number | null;
  isTeamMarket: boolean;
  rulesPrimary?: string;
  pricing: JupPricing;
  team: JupTeam | null;
  outcomes?: string[];
  marketOptions?: { label: string; buyYes: boolean }[];
  sportsMarketType: string | null;
  sportsLine: number | null;
}

export interface JupEvent {
  eventId: string;
  isActive: boolean;
  isLive: boolean;
  category: string;
  subcategory: string;
  tags: string[];
  metadata: { title: string; slug: string; league?: string; imageUrl?: string; closeTime?: string; isLive?: boolean; series?: string };
  /** Micro USD. */
  volumeUsd: string;
  volume24hr?: string;
  /** Unix seconds as a string, null for outrights. */
  beginAt: string | null;
  markets?: JupMarket[];
}

export interface Page<T> {
  data: T[];
  pagination?: { start: number; end: number; total?: number; hasNext: boolean };
}

export interface Orderbook {
  /** [price in cents, contracts] */
  yes: [number, number][];
  no: [number, number][];
  yes_dollars?: [string, number][];
  no_dollars?: [string, number][];
}

export interface BuildResponse {
  transaction: string;
  txMeta: { blockhash: string; lastValidBlockHeight: number };
  externalOrderId?: string;
  requiredSigners?: string[];
  isGasless?: boolean;
  execution?: { endpoint: string; context: Record<string, unknown> };
  order?: {
    orderPubkey: string;
    positionPubkey: string;
    marketId: string;
    isBuy: boolean;
    isYes: boolean;
    contractsDecimal: string;
    orderCostUsd: string;
    maxBuyPriceUsd: string | null;
    payoutUsd: string;
    estimatedVenueFeeUsd: string;
    estimatedProtocolFeeUsd: string;
    estimatedIntegratorFeeUsd: string;
    estimatedTotalFeeUsd: string;
  };
}

export interface JupPosition {
  pubkey: string;
  ownerPubkey: string;
  marketId: string;
  isYes: boolean;
  contracts: string;
  contractsDecimal?: string;
  avgPriceUsd: string;
  totalCostUsd: string;
  valueUsd: string | null;
  markPriceUsd: string | null;
  pnlUsd: string | null;
  pnlUsdPercent: number | null;
  payoutUsd: string;
  claimable: boolean;
  claimed: boolean;
  openOrders: number;
  settlementDate: number | null;
  eventMetadata?: { title?: string; eventId?: string };
  marketMetadata?: { title?: string; status?: string; result?: string | null };
}

export class JupiterError extends Error {
  constructor(message: string, public status: number, public code?: string) {
    super(message);
  }
}

/** Status + JSON body for a route's catch block, worded for fans where we know the cause. */
export function errorBody(e: unknown): { status: number; body: { error: string; code?: string } } {
  if (e instanceof JupiterError) {
    const code = e.code;
    const msg =
      code === "unsupported_region" ? "Real-money markets aren't available in your country." :
      code === "kalshi_buys_disabled" ? "Kalshi markets can't be bought through Jupiter any more." :
      e.status === 429 ? "Jupiter is busy. Try again in a few seconds." :
      e.message;
    return { status: e.status >= 400 && e.status < 600 ? e.status : 502, body: { error: msg, ...(code ? { code } : {}) } };
  }
  const msg = (e as Error)?.name === "TimeoutError" ? "Jupiter took too long to answer." : (e as Error)?.message || "Jupiter request failed";
  return { status: 502, body: { error: msg } };
}

// ---------- HTTP ----------

async function jup<T>(path: string, init: RequestInit = {}, timeoutMs = 12_000): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json", ...(init.headers as Record<string, string>) };
  if (init.body) headers["content-type"] = "application/json";
  const key = process.env.JUPITER_API_KEY;
  if (key) headers["x-api-key"] = key;
  const res = await fetch(JUP_BASE + path, { ...init, headers, cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  if (!res.ok) {
    const b = body as { message?: string; error?: string; code?: string } | string | null;
    const msg = typeof b === "string" ? b.slice(0, 200) : b?.message || b?.error || `HTTP ${res.status}`;
    throw new JupiterError(msg, res.status, typeof b === "object" && b ? b.code : undefined);
  }
  return body as T;
}

const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

// Tiny read cache: keyless is 0.5 RPS, so repeat reads inside a few seconds come from memory.
const cache = new Map<string, { at: number; v: unknown }>();
async function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.v as T;
  const v = await load();
  cache.set(key, { at: Date.now(), v });
  if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  return v;
}

// ---------- discovery ----------

export interface ListEventsOptions {
  filter?: EventFilter;
  provider?: Provider;
  /** League code (Jupiter subcategory): epl, ucl, lal, sea, uel, fl1, bun, … */
  league?: string;
  includeMarkets?: boolean;
  start?: number;
  end?: number;
  sortBy?: string;
  sortDirection?: "asc" | "desc";
}

/** Football (soccer) events. */
export function listFootballEvents(o: ListEventsOptions = {}): Promise<Page<JupEvent>> {
  const path = `/events${qs({
    category: "sports",
    tags: "soccer",
    subcategory: o.league,
    filter: o.filter,
    provider: o.provider,
    includeMarkets: o.includeMarkets ?? false,
    sortBy: o.sortBy,
    sortDirection: o.sortDirection,
    start: o.start ?? 0,
    end: o.end ?? 20,
  })}`;
  return cached(path, 30_000, () => jup<Page<JupEvent>>(path));
}

/** Title search across every category; football callers filter with `isFootball`. */
export function searchEvents(query: string, o: { provider?: Provider; limit?: number } = {}): Promise<Page<JupEvent>> {
  const path = `/events/search${qs({ query, provider: o.provider, limit: o.limit ?? 20 })}`;
  return cached(path, 60_000, () => jup<Page<JupEvent>>(path));
}

export function getEvent(eventId: string, includeMarkets = true): Promise<JupEvent> {
  const path = `/events/${encodeURIComponent(eventId)}${qs({ includeMarkets })}`;
  return cached(path, 15_000, () => jup<JupEvent>(path));
}

export function getMarket(marketId: string): Promise<JupMarket> {
  const path = `/markets/${encodeURIComponent(marketId)}`;
  return cached(path, 5_000, () => jup<JupMarket>(path));
}

export function getOrderbook(marketId: string): Promise<Orderbook> {
  const path = `/orderbook/${encodeURIComponent(marketId)}`;
  return cached(path, 5_000, () => jup<Orderbook>(path));
}

export function getTradingStatus(): Promise<{ trading_active: boolean }> {
  return cached("/trading-status", 10_000, () => jup<{ trading_active: boolean }>("/trading-status"));
}

export const isFootball = (e: Pick<JupEvent, "tags" | "subcategory">) => e.tags?.includes("soccer") || e.subcategory === "soccer";

// ---------- trading ----------

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export const isPubkey = (s: unknown): s is string => typeof s === "string" && BASE58.test(s);

/** The fan's country from the edge (Vercel / Cloudflare), and whether Jupiter forbids buys there. */
export function blockedRegion(headers: Headers): string | null {
  const c = (headers.get("x-vercel-ip-country") || headers.get("cf-ipcountry") || "").toUpperCase();
  return (BLOCKED_COUNTRIES as readonly string[]).includes(c) ? c : null;
}

export interface BuyRequest {
  ownerPubkey: string;
  marketId: string;
  side: "yes" | "no";
  /** Dollars to spend, fees included. */
  amountUsd: number;
  depositMint?: string;
}

/** Ask Jupiter for an unsigned buy transaction. Checks the exchange and market are open first. */
export async function buildBuyOrder(r: BuyRequest): Promise<BuildResponse> {
  if (!isPubkey(r.ownerPubkey)) throw new JupiterError("Not a Solana wallet address.", 400, "bad_owner");
  if (!r.marketId) throw new JupiterError("Pick a market.", 400, "bad_market");
  if (r.side !== "yes" && r.side !== "no") throw new JupiterError("Side must be yes or no.", 400, "bad_side");
  if (!(r.amountUsd >= MIN_ORDER_USD)) throw new JupiterError(`The minimum is $${MIN_ORDER_USD}.`, 400, "below_min");
  if (r.amountUsd > MAX_ORDER_USD) throw new JupiterError(`Terrace caps real-money orders at $${MAX_ORDER_USD}.`, 400, "above_cap");
  const mint = r.depositMint || USDC_MINT;
  if (mint !== USDC_MINT && mint !== JUPUSD_MINT) throw new JupiterError("Pay with USDC or JupUSD.", 400, "bad_mint");

  const [status, market] = await Promise.all([getTradingStatus(), jup<JupMarket>(`/markets/${encodeURIComponent(r.marketId)}`)]);
  if (!status.trading_active) throw new JupiterError("Trading is paused on Jupiter right now.", 409, "trading_paused");
  if (market.status !== "open") throw new JupiterError("This market is closed.", 409, "market_closed");
  if (market.provider === "kalshi") throw new JupiterError("Kalshi markets can't be bought through Jupiter any more.", 409, "kalshi_buys_disabled");
  const price = r.side === "yes" ? market.pricing.buyYesPriceUsd : market.pricing.buyNoPriceUsd;
  if (!price) throw new JupiterError(`No one is selling ${r.side.toUpperCase()} on this market right now.`, 409, "no_liquidity");

  return jup<BuildResponse>("/orders", {
    method: "POST",
    body: JSON.stringify({
      ownerPubkey: r.ownerPubkey,
      marketId: r.marketId,
      isYes: r.side === "yes",
      isBuy: true,
      depositAmount: String(Math.round(r.amountUsd * 1e6)),
      depositMint: mint,
    }),
  });
}

/** Hand a signed order (or sell) back to Jupiter, with the build's execution.context unchanged. */
export function executeOrder(signedTransaction: string, context?: Record<string, unknown>, requestId?: string) {
  return jup<{ status: "Success" | "Failed"; signature: string | null; error?: string | null; requestId?: string }>(
    "/execute",
    { method: "POST", body: JSON.stringify({ signedTransaction, ...(context ? { context } : {}), ...(requestId ? { requestId } : {}) }) },
    30_000,
  );
}

/** Sell every contract of a position before the match is settled. */
export function buildClosePosition(positionPubkey: string, ownerPubkey: string) {
  return jup<BuildResponse>(`/positions/${encodeURIComponent(positionPubkey)}`, { method: "DELETE", body: JSON.stringify({ ownerPubkey }) });
}

/** Collect $1 per winning contract once the market has settled. No fee. */
export function buildClaim(positionPubkey: string, ownerPubkey: string) {
  return jup<{ transaction: string; txMeta: { blockhash: string; lastValidBlockHeight: number }; position?: unknown }>(
    `/positions/${encodeURIComponent(positionPubkey)}/claim`,
    { method: "POST", body: JSON.stringify({ ownerPubkey }) },
  );
}

export function getPositions(ownerPubkey: string) {
  return jup<Page<JupPosition> & { summary?: unknown }>(`/positions${qs({ ownerPubkey })}`);
}

export function getOrders(ownerPubkey: string) {
  return jup<Page<Record<string, unknown>>>(`/orders${qs({ ownerPubkey })}`);
}

export function getOrderStatus(orderPubkey: string) {
  return jup<{ status: string; latestEventType?: string; latestSignature?: string }>(`/orders/status/${encodeURIComponent(orderPubkey)}`);
}

async function mainnetRpc<T>(method: string, params: unknown[]): Promise<T> {
  const rpc = process.env.SOLANA_MAINNET_RPC_URL || process.env.WORLD_RPC_URL || "https://api.mainnet-beta.solana.com";
  const r = await fetch(rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10_000) });
  const j = (await r.json()) as { result?: T; error?: { message: string } };
  if (j.error) throw new JupiterError(j.error.message, 502, "rpc");
  return j.result as T;
}

/** Broadcast a signed mainnet transaction (claims: Jupiter's /execute is for orders and sells). */
export function sendRawMainnet(signedBase64: string): Promise<string> {
  return mainnetRpc<string>("sendTransaction", [signedBase64, { encoding: "base64", skipPreflight: false, maxRetries: 5 }]);
}

/** What the fan can spend on mainnet: SOL for fees and USDC for the order. */
export async function getMainnetFunds(owner: string): Promise<{ sol: number; usdc: number }> {
  const call = mainnetRpc;
  const [bal, toks] = await Promise.all([
    call<{ value: number }>("getBalance", [owner, { commitment: "confirmed" }]),
    call<{ value: { account: { data: { parsed: { info: { tokenAmount: { uiAmount: number | null } } } } } }[] }>("getTokenAccountsByOwner", [
      owner,
      { mint: USDC_MINT },
      { encoding: "jsonParsed", commitment: "confirmed" },
    ]),
  ]);
  const usdc = toks.value.reduce((s, a) => s + (a.account.data.parsed.info.tokenAmount.uiAmount ?? 0), 0);
  return { sol: bal.value / 1e9, usdc };
}

// ---------- football: team names ----------

const STOP = new Set([
  "fc", "afc", "cf", "sc", "ac", "as", "ss", "ssc", "cd", "ud", "rc", "rcd", "sd", "club", "de", "del", "la", "le", "the", "and",
  "calcio", "football", "futbol", "fk", "sk", "if", "bk", "vfb", "vfl", "tsg", "sv", "1", "04", "05", "1899", "1900", "1907", "1909", "1913", "1928",
]);
/** Single-token nicknames → the words Polymarket uses. */
const ALIAS: Record<string, string[]> = {
  utd: ["united"], man: ["manchester"], spurs: ["tottenham"], wolves: ["wolverhampton"], psg: ["paris", "saint", "germain"],
  inter: ["internazionale"], munich: ["munchen"], bayern: ["bayern"], "nott'm": ["nottingham"], nottm: ["nottingham"],
  st: ["saint"], gladbach: ["monchengladbach"], leverkusen: ["leverkusen"], atleti: ["atletico"], barca: ["barcelona"],
  betis: ["betis"], sporting: ["sporting"], olympiacos: ["olympiakos"], qpr: ["queens", "park", "rangers"], brighton: ["brighton"],
};

/** Lowercase, accents off, club suffixes off, nicknames expanded. */
export function teamTokens(name: string): string[] {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " ")
    .replace(/[.\-–/()]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const out: string[] = [];
  for (const t of base) {
    if (STOP.has(t)) continue;
    out.push(...(ALIAS[t] ?? [t]));
  }
  return out.length ? out : base;
}

const tokenEq = (a: string, b: string) => a === b || (a.length >= 4 && b.length >= 4 && (a.startsWith(b) || b.startsWith(a)));

/**
 * 1 when every word of the shorter name appears in the longer one ("Arsenal" ~ "Arsenal FC",
 * "Bournemouth" ~ "AFC Bournemouth"), less when only some do ("Manchester City" vs
 * "Manchester United FC" scores 0.5, which `sameTeam` rejects).
 */
export function teamScore(a: string, b: string): number {
  const A = teamTokens(a);
  const B = teamTokens(b);
  if (!A.length || !B.length) return 0;
  const [short, long] = A.length <= B.length ? [A, B] : [B, A];
  const hit = short.filter((t) => long.some((u) => tokenEq(t, u))).length;
  return hit / short.length;
}
export const sameTeam = (a: string, b: string) => teamScore(a, b) >= 0.999;

/** "Arsenal FC vs. AFC Bournemouth - More Markets" → ["Arsenal FC", "AFC Bournemouth"]. */
export function splitFixtureTitle(title: string): [string, string] | null {
  const t = title.replace(/\s+-\s+More Markets\s*$/i, "").trim();
  const m = t.split(/\s+(?:vs\.?|v\.?|@)\s+/i);
  return m.length === 2 ? [m[0].trim(), m[1].trim()] : null;
}

export interface Fixture {
  home: string;
  away: string;
  /** Unix seconds; optional but it rules out last season's meeting and cup replays. */
  kickoff?: number;
}

/** Words worth searching for: the longest distinctive token of each side, as typed (search is by title). */
function searchTerms(f: Fixture): string[] {
  const pick = (n: string) =>
    n
      .split(/\s+/)
      .filter((w) => !STOP.has(w.toLowerCase().replace(/\./g, "")) && w.length >= 3)
      .sort((a, b) => b.length - a.length);
  const terms = [...pick(f.home).slice(0, 2), ...pick(f.away).slice(0, 1)];
  return [...new Set(terms)];
}

/** Does this Jupiter event describe this fixture (either way round, within 36 h of kickoff)? */
export function eventMatchesFixture(e: JupEvent, f: Fixture): { swapped: boolean } | null {
  const sides = splitFixtureTitle(e.metadata?.title ?? "");
  if (!sides) return null;
  let swapped: boolean;
  if (sameTeam(sides[0], f.home) && sameTeam(sides[1], f.away)) swapped = false;
  else if (sameTeam(sides[0], f.away) && sameTeam(sides[1], f.home)) swapped = true;
  else return null;
  if (f.kickoff && e.beginAt && Math.abs(Number(e.beginAt) - f.kickoff) > 36 * 3600) return null;
  return { swapped };
}

/**
 * The Jupiter event(s) for a Terrace fixture, markets included. Polymarket often splits a match
 * into "A vs. B" and "A vs. B - More Markets"; both come back. Uses 1–3 searches (cached 60 s).
 */
export async function findFixtureEvents(f: Fixture, o: { provider?: Provider } = {}): Promise<JupEvent[]> {
  const found = new Map<string, JupEvent>();
  for (const term of searchTerms(f)) {
    const res = await searchEvents(term, { provider: o.provider, limit: 20 }).catch(() => null);
    for (const e of res?.data ?? []) if (isFootball(e) && eventMatchesFixture(e, f)) found.set(e.eventId, e);
    if (found.size) break;
  }
  // Search results come without markets; fetch each matched event whole.
  const events = await Promise.all([...found.keys()].map((id) => getEvent(id, true).catch(() => found.get(id)!)));
  return events.sort((a, b) => Number(b.volumeUsd) - Number(a.volumeUsd));
}

// ---------- football: markets in plain words ----------

export type FanMarketKind = "result" | "goals" | "btts" | "first-goal" | "half-time" | "handicap" | "score" | "corners" | "other";

export interface FanMarket {
  marketId: string;
  eventId: string;
  provider: Provider;
  kind: FanMarketKind;
  /** What backing YES means, in football words: "Arsenal to win", "Over 2.5 goals". */
  label: string;
  /** Probability-style prices in [0,1], or null when there is no seller. */
  yes: number | null;
  no: number | null;
  /** Dollars traded on this market. */
  volume: number;
  status: string;
  /** Which fixture side the market is about, when it is about one. */
  side: "home" | "away" | "draw" | null;
  canBuy: boolean;
  closeTime: number;
}

const p = (micro: number | null | undefined) => (micro && micro > 0 ? Math.round(micro / 1e4) / 100 : null);

function labelOf(m: JupMarket, f: Fixture): { kind: FanMarketKind; label: string; side: FanMarket["side"] } {
  const t = m.sportsMarketType ?? "";
  const team = m.team?.name ?? m.title;
  const sideOf = (name: string): FanMarket["side"] =>
    /^draw$/i.test(name) ? "draw" : sameTeam(name, f.home) ? "home" : sameTeam(name, f.away) ? "away" : null;
  const short = (name: string) => (sideOf(name) === "home" ? f.home : sideOf(name) === "away" ? f.away : name);
  const optLabel = m.marketOptions?.[0]?.label ?? "";
  const line = m.sportsLine ?? Number(optLabel.split(" ").pop());
  const overUnder = /^O\b|^Over/i.test(optLabel || m.title) ? "Over" : "Under";
  switch (t) {
    case "moneyline":
      return /^draw$/i.test(m.title) ? { kind: "result", label: "Draw", side: "draw" } : { kind: "result", label: `${short(team)} to win`, side: sideOf(team) };
    case "totals":
      return { kind: "goals", label: `${overUnder} ${Math.abs(line)} goals`, side: null };
    case "first_half_totals":
      return { kind: "goals", label: `${overUnder} ${Math.abs(line)} goals by half-time`, side: null };
    case "second_half_totals":
      return { kind: "goals", label: `${overUnder} ${Math.abs(line)} second-half goals`, side: null };
    case "soccer_team_totals":
      return { kind: "goals", label: `${short(team)} ${overUnder.toLowerCase()} ${Math.abs(line)} goals`, side: sideOf(team) };
    case "both_teams_to_score":
      return { kind: "btts", label: "Both teams score", side: null };
    case "both_teams_to_score_first_half":
      return { kind: "btts", label: "Both teams score before half-time", side: null };
    case "soccer_first_to_score":
      return /^neither$/i.test(m.title) ? { kind: "first-goal", label: "No goals", side: null } : { kind: "first-goal", label: `${short(team)} score first`, side: sideOf(team) };
    case "soccer_halftime_result":
      return /^draw$/i.test(m.title) ? { kind: "half-time", label: "Level at half-time", side: "draw" } : { kind: "half-time", label: `${short(team)} ahead at half-time`, side: sideOf(team) };
    case "spreads": {
      const lbl = optLabel || `${team} ${line}`;
      const n = Number(lbl.split(" ").pop());
      return n < 0
        ? { kind: "handicap", label: `${short(team)} win by ${Math.ceil(-n)}+`, side: sideOf(team) }
        : { kind: "handicap", label: `${short(team)} don't lose by ${Math.ceil(n)}+`, side: sideOf(team) };
    }
    case "soccer_exact_score":
      return { kind: "score", label: /any other/i.test(m.title) ? "Any other score" : `Exact score: ${m.title.replace(/\s*-\s*/, "–")}`, side: null };
    default:
      if (/corner/.test(t)) return { kind: "corners", label: `${overUnder} ${Math.abs(line)} corners${m.team ? ` (${short(team)})` : ""}`, side: null };
      return { kind: "other", label: m.title, side: null };
  }
}

export function toFanMarkets(e: JupEvent, f: Fixture): FanMarket[] {
  return (e.markets ?? []).map((m) => {
    const { kind, label, side } = labelOf(m, f);
    return {
      marketId: m.marketId,
      eventId: e.eventId,
      provider: m.provider,
      kind,
      label,
      yes: p(m.pricing?.buyYesPriceUsd),
      no: p(m.pricing?.buyNoPriceUsd),
      volume: m.pricing?.volume ?? 0,
      status: m.status,
      side,
      canBuy: m.status === "open" && m.provider !== "kalshi" && !!m.pricing?.buyYesPriceUsd,
      closeTime: m.closeTime,
    };
  });
}

/** The few a fan wants first: home / draw / away, over/under 2.5, both teams to score. */
export function headlineMarkets(all: FanMarket[]): FanMarket[] {
  const order = (m: FanMarket) =>
    m.kind === "result" ? (m.side === "home" ? 0 : m.side === "draw" ? 1 : 2) : m.label === "Over 2.5 goals" ? 3 : m.label === "Under 2.5 goals" ? 4 : m.label === "Both teams score" ? 5 : 99;
  return all.filter((m) => order(m) < 99).sort((a, b) => order(a) - order(b));
}

// ---------- World markets for the same fixture ----------

/**
 * World markets ("Will Barcelona win?") are one market per outcome with no opponent or kickoff
 * on chain, so we can only match them by team name. Draw markets can't be tied to a fixture.
 */
export function matchWorldMarkets(markets: WorldMarket[], f: Fixture): (WorldMarket & { side: "home" | "away" })[] {
  const out: (WorldMarket & { side: "home" | "away" })[] = [];
  for (const m of markets) {
    if (m.status === "final") continue;
    // Only "Will <club> win?" (a match result). Outrights ("…win the Premier League?") don't count.
    const name = /^Will\s+(.+?)\s+win\??$/i.exec(m.title.trim())?.[1];
    if (!name) continue;
    // With World's API we know the event: both clubs must be in it, so another game's market can't attach.
    if (m.eventTitle) {
      const [a, b] = m.eventTitle.split(/\s+vs\.?\s+/i);
      if (!a || !b || !((sameTeam(a, f.home) && sameTeam(b, f.away)) || (sameTeam(a, f.away) && sameTeam(b, f.home)))) continue;
    }
    if (sameTeam(name, f.home)) out.push({ ...m, side: "home" });
    else if (sameTeam(name, f.away)) out.push({ ...m, side: "away" });
  }
  return out;
}

export const solscanTx = (sig: string) => `https://solscan.io/tx/${sig}`;
export const polymarketUrl = (e: Pick<JupEvent, "metadata">) => (e.metadata?.slug ? `https://polymarket.com/event/${e.metadata.slug}` : null);
