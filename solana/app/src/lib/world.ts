/**
 * World (world.xyz) prediction markets, read straight from Solana mainnet. No World API key.
 *
 * What is on chain and what is not:
 * - Market account (program prediCtPZ…): authority, mints, vault, market_id, resolution fields,
 *   open interest, dispute window, a 96-byte variant metadata blob. Decoded per
 *   docs.world.xyz/concepts/onchain-reference.
 * - Titles: not in the market account. They ARE on chain in the YES mint's Token-2022
 *   `tokenMetadata` extension (name "Barcelona (Yes)", symbol, uri). The uri
 *   (https://m.world.xyz/<mint>) is the standard token metadata JSON wallets read; its
 *   `description` carries the question ("Will Barcelona win?") and its `image` path the
 *   competition (ucl/, epl/, lig/, seriea/, …).
 * - Prices: World quotes are off chain (Order API, key required). We derive a last-trade
 *   price from the most recent fill on chain: (LP CASH delta + vault delta) / taker's outcome
 *   delta. An estimate, net of fees, and null when the market hasn't traded recently.
 * - Kickoff / close time: not on chain for sports variants (only Up/Down stores times), so
 *   `closesAt` is null there. Opponent and event ticker are also off chain: each match market
 *   is its own Chainlink market ("Will Barcelona win?"), siblings aren't linked on chain.
 */

export const WORLD_PROGRAM_ID = "prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM";
export const WORLD_AUTHORITY = "DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg";
export const WORLD_CASH_MINT = "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH";
const MARKET_DISCRIMINATOR = [219, 190, 213, 55, 0, 227, 198, 154];
const MARKET_SIZE = 320;
const EVENT_DISCRIMINATOR = [228, 69, 165, 46, 81, 203, 154, 29];
const EV_INDICATIVE = [151, 107, 78, 31, 87, 126, 160, 132];
const EV_DETERMINED = [126, 73, 40, 238, 238, 81, 53, 241];
const INDICATIVE_UNSET = 65535;
const SITE = "https://world.xyz";

const RPC_URL = () => process.env.WORLD_RPC_URL || "https://api.mainnet-beta.solana.com";

export type WorldStatus = "open" | "indicative" | "final";
export type WorldOutcome = "yes" | "no" | "scalar";
export type WorldCategory = "football" | "sports" | "all";

export interface WorldMarket {
  /** Market account address (base58). */
  id: string;
  title: string;
  /** YES probability in [0,1]: last on-chain fill while open, the payout once resolved. */
  yesPrice: number | null;
  noPrice: number | null;
  /** Unix seconds. Only Up/Down markets carry it on chain; null for sports. */
  closesAt: number | null;
  status: WorldStatus;
  outcome?: WorldOutcome;
  /** Trading page on world.xyz (category page; per-event links need the event ticker from the API). */
  url: string;
  // extras
  marketId: string;
  variant: MarketVariant;
  league: string | null;
  outcomeLabel: string | null;
  symbol: string | null;
  image: string | null;
  yesMint: string;
  noMint: string;
  openInterest: number;
  priceSource: "last-trade" | "resolution" | "quote" | null;
  lastTradeAt: number | null;
  /** From World's API (when WORLD_API_KEY is set): the event, e.g. "Arsenal vs AFC Bournemouth". */
  eventTicker?: string;
  eventTitle?: string;
  /** World's market ticker, e.g. "WXUCL-26DEC091745COMORBET-COMO": keys the price stream. */
  marketTicker?: string;
  /** Kickoff (unix seconds), from World's API. */
  kickoff?: number;
  /** Best bid/ask for YES, from World's API. */
  yesBid?: number | null;
  yesAsk?: number | null;
}

export type MarketVariant = "up-down" | "match-result" | "tournament-winner" | "tournament-winner-v2" | "chainlink" | "unknown";

export interface WorldMarketAccount {
  address: string;
  authority: string;
  settlementMint: string;
  yesMint: string;
  noMint: string;
  settlementVault: string;
  marketId: bigint;
  determinedAtSlot: bigint;
  yesRedemptionValue: number;
  yesRedemptionValueIndicative: number;
  openInterest: bigint;
  disputeWindowSeconds: number;
  authorityFeeScale: number;
  metadata: DecodedMetadata;
}

export type DecodedMetadata =
  | { type: 1; variant: "up-down"; feedId: string; openTimeMs: number; closeTimeMs: number; openPrice: bigint | null; closePrice: bigint | null }
  | { type: 2; variant: "match-result"; matchId: string; outcomeKind: "team_a" | "team_b" | "draw"; league: string }
  | { type: 3; variant: "tournament-winner"; tournamentId: string; teamCode: string; league: string }
  | { type: 4; variant: "tournament-winner-v2"; tournamentId: string; participantId: bigint; league: string }
  | { type: 5; variant: "chainlink"; chainlinkMarketId: string }
  | { type: number; variant: "unknown" };

export interface WorldResolution {
  market: string;
  marketId: string;
  phase: "unresolved" | "disputable" | "final";
  /** Final payout to YES in bps (10000 = YES, 0 = NO), when final. */
  yesRedemptionValue: number | null;
  /** Indicative payout posted by Chainlink in bps, null until posted. */
  yesRedemptionValueIndicative: number | null;
  determinedAtSlot: number;
  disputeWindowSeconds: number;
  outcome: WorldOutcome | null;
  /** Unix seconds the indicative outcome landed (from MarketIndicativelyDetermined), if found. */
  indicativePostedAt: number | null;
  /** indicativePostedAt + dispute window: when it may be finalized. */
  disputeEndsAt: number | null;
}

// ---------- base58 / bytes ----------

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

export function b58encode(bytes: Uint8Array): string {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let s = "";
  while (n > 0n) {
    s = B58[Number(n % 58n)] + s;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    s = "1" + s;
  }
  return s;
}

export function b58decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const i = B58.indexOf(c);
    if (i < 0) throw new Error("bad base58");
    n = n * 58n + BigInt(i);
  }
  const out: number[] = [];
  while (n > 0n) {
    out.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of s) {
    if (c !== "1") break;
    out.unshift(0);
  }
  return Uint8Array.from(out);
}

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const ascii = (b: Uint8Array) => String.fromCharCode(...b).replace(/\0+$/, "");
const startsWith = (b: Uint8Array, prefix: number[], at = 0) => prefix.every((x, i) => b[at + i] === x);

// ---------- decoding ----------

function decodeMetadata(m: Uint8Array): DecodedMetadata {
  const v = new DataView(m.buffer, m.byteOffset, m.byteLength);
  const type = v.getUint16(0, true);
  switch (type) {
    case 1:
      return {
        type,
        variant: "up-down",
        feedId: hex(m.subarray(2, 34)),
        openTimeMs: Number(v.getBigInt64(34, true)),
        closeTimeMs: Number(v.getBigInt64(42, true)),
        openPrice: m[50] ? v.getBigUint64(51, true) : null,
        closePrice: m[59] ? v.getBigUint64(60, true) : null,
      };
    case 2:
      return {
        type,
        variant: "match-result",
        matchId: hex(m.subarray(2, 34)),
        outcomeKind: (["team_a", "team_b", "draw"] as const)[m[34]] ?? "draw",
        league: ascii(m.subarray(35, 43)),
      };
    case 3:
      return { type, variant: "tournament-winner", tournamentId: hex(m.subarray(2, 34)), teamCode: ascii(m.subarray(34, 37)), league: ascii(m.subarray(37, 45)) };
    case 4:
      return { type, variant: "tournament-winner-v2", tournamentId: hex(m.subarray(2, 34)), participantId: v.getBigUint64(34, true), league: ascii(m.subarray(42, 50)) };
    case 5:
      return { type, variant: "chainlink", chainlinkMarketId: hex(m.subarray(2, 34)) };
    default:
      return { type, variant: "unknown" };
  }
}

/** Decode a 320-byte World Market account. Returns null unless discriminator, authority and CASH mint match. */
export function decodeMarketAccount(address: string, data: Uint8Array): WorldMarketAccount | null {
  if (data.length !== MARKET_SIZE || !startsWith(data, MARKET_DISCRIMINATOR)) return null;
  const authority = b58encode(data.subarray(8, 40));
  const settlementMint = b58encode(data.subarray(40, 72));
  if (authority !== WORLD_AUTHORITY || settlementMint !== WORLD_CASH_MINT) return null;
  const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
  return {
    address,
    authority,
    settlementMint,
    yesMint: b58encode(data.subarray(72, 104)),
    noMint: b58encode(data.subarray(104, 136)),
    settlementVault: b58encode(data.subarray(136, 168)),
    marketId: v.getBigUint64(168, true),
    determinedAtSlot: v.getBigUint64(176, true),
    yesRedemptionValue: v.getUint16(184, true),
    yesRedemptionValueIndicative: v.getUint16(186, true),
    openInterest: v.getBigUint64(192, true),
    disputeWindowSeconds: v.getUint32(200, true),
    authorityFeeScale: v.getUint16(204, true),
    metadata: decodeMetadata(data.subarray(224, 320)),
  };
}

const bpsOutcome = (bps: number): WorldOutcome => (bps >= 10000 ? "yes" : bps === 0 ? "no" : "scalar");

function phaseOf(a: WorldMarketAccount): { status: WorldStatus; outcome?: WorldOutcome; bps?: number } {
  if (a.determinedAtSlot > 0n) return { status: "final", outcome: bpsOutcome(a.yesRedemptionValue), bps: a.yesRedemptionValue };
  if (a.yesRedemptionValueIndicative !== INDICATIVE_UNSET)
    return { status: "indicative", outcome: bpsOutcome(a.yesRedemptionValueIndicative), bps: a.yesRedemptionValueIndicative };
  return { status: "open" };
}

// ---------- RPC ----------

let rpcId = 0;
async function rpc<T>(method: string, params: unknown[], tries = 4): Promise<T> {
  let lastErr: unknown;
  for (let t = 0; t < tries; t++) {
    try {
      const r = await fetch(RPC_URL(), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method, params }),
        cache: "no-store",
      });
      if (r.status === 429 || r.status >= 500) throw new Error(`rpc ${method} http ${r.status}`);
      const j = (await r.json()) as { result?: T; error?: { message: string } };
      if (j.error) throw new Error(`rpc ${method}: ${j.error.message}`);
      return j.result as T;
    } catch (e) {
      lastErr = e;
      await new Promise((res) => setTimeout(res, 400 * 2 ** t));
    }
  }
  throw lastErr;
}

const fromB64 = (s: string) => Uint8Array.from(Buffer.from(s, "base64"));

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (i < items.length) {
        const k = i++;
        out[k] = await fn(items[k]);
      }
    }),
  );
  return out;
}

// ---------- market set (getProgramAccounts) ----------

let accountsCache: { at: number; list: WorldMarketAccount[] } | null = null;
const ACCOUNTS_TTL = 30_000;

/** Every World market account (all variants), authority/mint verified. ~5k accounts, ~3.4 MB. */
export async function loadWorldMarketAccounts(force = false): Promise<WorldMarketAccount[]> {
  if (!force && accountsCache && Date.now() - accountsCache.at < ACCOUNTS_TTL) return accountsCache.list;
  type Gpa = { pubkey: string; account: { data: [string, string] } }[];
  const res = await rpc<Gpa>("getProgramAccounts", [
    WORLD_PROGRAM_ID,
    {
      encoding: "base64",
      commitment: "confirmed",
      filters: [
        { dataSize: MARKET_SIZE },
        { memcmp: { offset: 0, bytes: b58encode(Uint8Array.from(MARKET_DISCRIMINATOR)) } },
        { memcmp: { offset: 8, bytes: WORLD_AUTHORITY } },
        { memcmp: { offset: 40, bytes: WORLD_CASH_MINT } },
      ],
    },
  ]);
  const list: WorldMarketAccount[] = [];
  for (const a of res) {
    const m = decodeMarketAccount(a.pubkey, fromB64(a.account.data[0]));
    if (m) list.push(m); // authority re-checked at byte 8 in decodeMarketAccount
  }
  accountsCache = { at: Date.now(), list };
  return list;
}

async function loadWorldMarketAccount(id: string): Promise<WorldMarketAccount | null> {
  const r = await rpc<{ value: { data: [string, string]; owner: string } | null }>("getAccountInfo", [id, { encoding: "base64", commitment: "confirmed" }]);
  if (!r.value || r.value.owner !== WORLD_PROGRAM_ID) return null;
  return decodeMarketAccount(id, fromB64(r.value.data[0]));
}

// ---------- titles (Token-2022 metadata on the YES mint + its uri JSON) ----------

interface MintMeta {
  name: string | null;
  symbol: string | null;
  uri: string | null;
  description: string | null;
  image: string | null;
}
const mintMetaCache = new Map<string, MintMeta>(); // immutable once set: cache for process life

async function loadMintMeta(mints: string[]): Promise<void> {
  const todo = [...new Set(mints)].filter((m) => !mintMetaCache.has(m));
  const chunks: string[][] = [];
  for (let i = 0; i < todo.length; i += 100) chunks.push(todo.slice(i, i + 100));
  type Parsed = { data: { parsed?: { info?: { extensions?: { extension: string; state: { name?: string; symbol?: string; uri?: string } }[] } } } } | null;
  const metas: { mint: string; meta: MintMeta }[] = [];
  await mapLimit(chunks, 3, async (chunk) => {
    const r = await rpc<{ value: Parsed[] }>("getMultipleAccounts", [chunk, { encoding: "jsonParsed" }]);
    r.value.forEach((acc, i) => {
      const ext = acc?.data?.parsed?.info?.extensions?.find((e) => e.extension === "tokenMetadata")?.state;
      metas.push({ mint: chunk[i], meta: { name: ext?.name ?? null, symbol: ext?.symbol ?? null, uri: ext?.uri ?? null, description: null, image: null } });
    });
  });
  await mapLimit(metas, 24, async ({ mint, meta }) => {
    if (meta.uri?.startsWith("https://")) {
      try {
        const r = await fetch(meta.uri, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) });
        if (r.ok) {
          const j = (await r.json()) as { description?: string; image?: string };
          meta.description = j.description ?? null;
          meta.image = j.image ?? null;
        }
      } catch {
        /* title falls back to the token name */
      }
    }
    mintMetaCache.set(mint, meta);
  });
}

/** "Resolves YES if the answer to \"Will Barcelona win?\" is yes; otherwise NO." -> "Will Barcelona win?" */
function questionOf(desc: string | null): string | null {
  if (!desc) return null;
  const q = desc.match(/"([^"]+)"/);
  if (q) return q[1];
  const r = desc.match(/^Resolves YES if (.+?);\s*otherwise NO\.?$/i);
  return r ? r[1].charAt(0).toUpperCase() + r[1].slice(1) : desc;
}

const LEAGUE_BY_DIR: Record<string, string> = {
  epl: "Premier League", ucl: "Champions League", lig: "LaLiga", laliga: "LaLiga", seriea: "Serie A",
  bundesliga: "Bundesliga", ligue1: "Ligue 1", mls: "MLS", uel: "Europa League", fifa: "World Cup",
  nfl: "NFL", nba: "NBA", nhl: "NHL", mlb: "MLB", ncaambb: "NCAA Basketball", ncaafb: "NCAA Football",
  f1: "Formula 1", poker: "Poker", ufc: "UFC", atp: "ATP", wta: "WTA",
};
const FOOTBALL_DIRS = new Set(["epl", "ucl", "uel", "uecl", "lig", "laliga", "seriea", "bundesliga", "ligue1", "mls", "fifa", "soccer", "eredivisie"]);
const SPORT_DIRS = new Set([...FOOTBALL_DIRS, "nfl", "nba", "nhl", "mlb", "ncaambb", "ncaafb", "f1", "poker", "ufc", "mma", "atp", "wta", "tennis", "golf", "boxing", "cricket"]);
const FOOTBALL_LEAGUES = new Set(["FIFA-WCM", "FIFA-WCW"]);

function imageDir(image: string | null): string | null {
  if (!image) return null;
  const path = image.replace(/^https?:\/\/[^/]+\//, "");
  if (/soccer\.png$/i.test(path)) return "soccer";
  if (/wimbledon|tennis/i.test(path)) return "tennis";
  const parts = path.split("/");
  return parts.length > 1 ? parts[0].toLowerCase() : null;
}

function classify(a: WorldMarketAccount, meta: MintMeta | undefined): { football: boolean; sport: boolean; league: string | null } {
  const md = a.metadata;
  if (md.variant === "match-result" || md.variant === "tournament-winner" || md.variant === "tournament-winner-v2") {
    const lg = md.league;
    const football = FOOTBALL_LEAGUES.has(lg);
    return { football, sport: true, league: football ? "World Cup" : lg.replace(/^WX/, "") };
  }
  if (md.variant === "up-down") return { football: false, sport: false, league: null };
  const dir = imageDir(meta?.image ?? null);
  const football = !!dir && FOOTBALL_DIRS.has(dir);
  return { football, sport: !!dir && SPORT_DIRS.has(dir), league: dir ? (LEAGUE_BY_DIR[dir] ?? (dir === "soccer" ? "Football" : null)) : null };
}

function titleOf(a: WorldMarketAccount, meta: MintMeta | undefined): string {
  const q = questionOf(meta?.description ?? null);
  if (q) return q;
  const name = meta?.name?.replace(/\s*\((yes|YES)\)\s*$/, "") ?? null;
  const md = a.metadata;
  if (md.variant === "tournament-winner") return `Will ${md.teamCode} win the World Cup?`;
  if (md.variant === "up-down") {
    const mins = Math.round((md.closeTimeMs - md.openTimeMs) / 60000);
    return `Up or down? feed ${md.feedId.slice(0, 8)}… ${mins}m window`;
  }
  return name ?? `World market ${a.marketId}`;
}

function urlOf(a: WorldMarketAccount, football: boolean, sport: boolean): string {
  const md = a.metadata;
  if (md.variant === "match-result" || md.variant === "tournament-winner") if (FOOTBALL_LEAGUES.has(md.league)) return `${SITE}/cup`;
  if (football || sport) return `${SITE}/markets/sports`;
  return `${SITE}/markets`;
}

/** Per-event deep link once the event ticker is known (Metadata API `eventTicker`). */
export const worldEventUrl = (eventTicker: string) => `${SITE}/event/${encodeURIComponent(eventTicker)}`;

// ---------- price from the last on-chain fill ----------

interface TokenBal {
  accountIndex: number;
  mint: string;
  owner?: string;
  uiTokenAmount: { amount: string };
}
interface ParsedTx {
  blockTime: number | null;
  meta: { err: unknown; preTokenBalances?: TokenBal[]; postTokenBalances?: TokenBal[] } | null;
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[] } };
}

/**
 * Implied YES price of one fill, or null if the tx isn't a taker trade.
 * Taker = a signer whose outcome balance moved (Lander co-signs, the LP doesn't). LP = other owner with the largest
 * outcome-token move. CASH the LP actually netted = LP CASH delta + vault delta (covers both
 * split/merge and inventory fills). price(side) = that / taker's outcome delta.
 */
export function impliedYesPrice(tx: ParsedTx, m: Pick<WorldMarketAccount, "yesMint" | "noMint" | "settlementVault">): number | null {
  if (!tx.meta || tx.meta.err) return null;
  const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey);
  const signers = new Set(tx.transaction.message.accountKeys.filter((k) => k.signer).map((k) => k.pubkey));
  if (signers.has(WORLD_AUTHORITY)) return null; // auto-redeem / admin
  const delta = new Map<string, bigint>(); // owner|mint -> delta
  let vault = 0n;
  const owners = new Set<string>();
  const add = (b: TokenBal, sign: 1n | -1n) => {
    const amt = BigInt(b.uiTokenAmount.amount) * sign;
    if (keys[b.accountIndex] === m.settlementVault) {
      vault += amt;
      return;
    }
    if (!b.owner) return;
    owners.add(b.owner);
    const k = `${b.owner}|${b.mint}`;
    delta.set(k, (delta.get(k) ?? 0n) + amt);
  };
  for (const b of tx.meta.preTokenBalances ?? []) add(b, -1n);
  for (const b of tx.meta.postTokenBalances ?? []) add(b, 1n);
  const d = (o: string, mint: string) => delta.get(`${o}|${mint}`) ?? 0n;
  // Taker signs (fee payer, or the destination wallet of a SwapWithDestination); the LP never does.
  const taker = [...owners].find((ow) => signers.has(ow) && (d(ow, m.yesMint) !== 0n || d(ow, m.noMint) !== 0n));
  if (!taker) return null;
  const ty = d(taker, m.yesMint);
  const tn = d(taker, m.noMint);
  if ((ty === 0n) === (tn === 0n)) return null; // neither, or both sides moved
  const side: "yes" | "no" = ty !== 0n ? "yes" : "no";
  const o = ty !== 0n ? ty : tn;
  let lp: string | null = null;
  let best = 0n;
  const abs = (x: bigint) => (x < 0n ? -x : x);
  for (const ow of owners) {
    if (ow === taker) continue;
    const mv = abs(d(ow, m.yesMint)) + abs(d(ow, m.noMint));
    if (mv > best) {
      best = mv;
      lp = ow;
    }
  }
  if (!lp) return null;
  const paid = abs(d(lp, WORLD_CASH_MINT) + vault);
  const p = Number(paid) / Number(abs(o));
  if (!Number.isFinite(p) || p <= 0 || p > 1.05) return null;
  const ps = Math.min(0.999, Math.max(0.001, p));
  return side === "yes" ? ps : 1 - ps;
}

const priceCache = new Map<string, { at: number; price: number | null; ts: number | null }>();
const PRICE_TTL = 60_000;

/** Last-fill YES price for a market (scans up to `maxTx` recent transactions on the market account). */
export async function lastTradePrice(m: WorldMarketAccount, maxTx = 4): Promise<{ price: number | null; ts: number | null }> {
  const hit = priceCache.get(m.address);
  if (hit && Date.now() - hit.at < PRICE_TTL) return hit;
  let out: { price: number | null; ts: number | null } = { price: null, ts: null };
  try {
    const sigs = await rpc<{ signature: string; err: unknown; blockTime: number | null }[]>("getSignaturesForAddress", [m.address, { limit: 10 }]);
    let tried = 0;
    for (const s of sigs) {
      if (s.err || tried >= maxTx) continue;
      tried++;
      const tx = await rpc<ParsedTx | null>("getTransaction", [s.signature, { encoding: "jsonParsed", maxSupportedTransactionVersion: 1, commitment: "confirmed" }]);
      const p = tx ? impliedYesPrice(tx, m) : null;
      if (p != null) {
        out = { price: Math.round(p * 1000) / 1000, ts: tx?.blockTime ?? s.blockTime };
        break;
      }
    }
  } catch {
    // RPC hiccup (public RPC 429s): remember the miss briefly, retry on a later call.
    priceCache.set(m.address, { at: Date.now() - PRICE_TTL + 10_000, ...out });
    return out;
  }
  priceCache.set(m.address, { at: Date.now(), ...out });
  return out;
}

// ---------- public API ----------

export interface GetWorldMarketsOptions {
  /** football (default), any sport, or every non-Up/Down market. */
  category?: WorldCategory;
  /** Max markets returned (default 40), biggest open interest first. */
  limit?: number;
  /** Include finalized markets (default false). Indicative ones are always included. */
  includeFinal?: boolean;
  /** Minimum open interest in CASH (default 1). */
  minOpenInterest?: number;
  /** How many of the returned markets get a last-trade price lookup (default 24, ~2–5 RPC calls each). */
  priced?: number;
  /** How many top-OI candidates get title/category metadata loaded (default 250; cached after). */
  scan?: number;
}

function toWorldMarket(a: WorldMarketAccount, meta: MintMeta | undefined, price: { price: number | null; ts: number | null } | null): WorldMarket {
  const { status, outcome, bps } = phaseOf(a);
  const cls = classify(a, meta);
  const md = a.metadata;
  let yesPrice: number | null = null;
  let priceSource: WorldMarket["priceSource"] = null;
  if (status === "final" && bps != null) {
    yesPrice = bps / 10000;
    priceSource = "resolution";
  } else if (price?.price != null) {
    yesPrice = price.price;
    priceSource = "last-trade";
  }
  return {
    id: a.address,
    title: titleOf(a, meta),
    yesPrice,
    noPrice: yesPrice == null ? null : Math.round((1 - yesPrice) * 1000) / 1000,
    closesAt: md.variant === "up-down" ? Math.floor(md.closeTimeMs / 1000) : null,
    status,
    ...(outcome ? { outcome } : {}),
    url: urlOf(a, cls.football, cls.sport),
    marketId: a.marketId.toString(),
    variant: md.variant,
    league: cls.league,
    outcomeLabel: meta?.name?.replace(/\s*\((yes|YES)\)\s*$/, "") ?? null,
    symbol: meta?.symbol ?? null,
    image: meta?.image ?? null,
    yesMint: a.yesMint,
    noMint: a.noMint,
    openInterest: Number(a.openInterest) / 1e6,
    priceSource,
    lastTradeAt: price?.ts ?? null,
  };
}

/** Live World markets (football by default), read from mainnet without an API key. */
// ---------- World API (with a key) ----------
// World's HTTP API (x-api-key, server-side only) carries what the chain doesn't: kickoff, the event
// (both clubs), live bid/ask and the event ticker for deep links. Without a key we read the chain.

const API = "https://api.world.xyz/api/v1";
const worldKey = () => process.env.WORLD_API_KEY || "";

type ApiEvent = { ticker: string; title: string; strikeDate: number; tags: string[]; category: string; openInterest: number };
type ApiMarket = {
  ticker: string; eventTicker: string; title: string; status: string; result: string; closeTime: number; openInterest: number;
  yesBid: number | string | null; yesAsk: number | string | null; imageUrl: string | null; metadata?: { chainlink_market_id?: string };
  accounts?: Record<string, { marketLedger?: string; yesMint?: string; noMint?: string }>;
};

async function api<T>(path: string): Promise<T> {
  const r = await fetch(`${API}/${path}`, { headers: { "x-api-key": worldKey() }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new Error(`world api ${path.split("?")[0]} http ${r.status}`);
  return (await r.json()) as T;
}

// World sends prices as numbers or numeric strings depending on the market.
const num = (v: unknown): number | null => {
  const n = typeof v === "string" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
};
const mid = (b: unknown, a: unknown) => {
  const x = num(b), y = num(a);
  return x != null && y != null ? (x + y) / 2 : (x ?? y);
};

function apiToMarket(e: ApiEvent, m: ApiMarket): WorldMarket {
  const acc = m.accounts?.[WORLD_CASH_MINT] ?? Object.values(m.accounts ?? {})[0] ?? {};
  const draw = /draw/i.test(m.title);
  const yes = mid(m.yesBid, m.yesAsk);
  const final = m.status === "finalized" || m.status === "settled" || !!m.result;
  return {
    id: acc.marketLedger ?? m.ticker,
    title: draw ? "Will this match end in a draw?" : `Will ${m.title} win?`,
    yesPrice: yes,
    noPrice: yes == null ? null : 1 - yes,
    closesAt: m.closeTime || e.strikeDate || null,
    status: final ? "final" : "open",
    ...(m.result === "yes" || m.result === "no" ? { outcome: m.result } : {}),
    url: worldEventUrl(e.ticker),
    marketId: m.metadata?.chainlink_market_id ?? m.ticker,
    variant: "chainlink",
    league: e.tags.find((t) => t !== "soccer" && t !== "sports") ?? null,
    outcomeLabel: m.title,
    symbol: null,
    image: m.imageUrl,
    yesMint: acc.yesMint ?? "",
    noMint: acc.noMint ?? "",
    openInterest: m.openInterest / 1e6,
    priceSource: yes == null ? null : "quote",
    lastTradeAt: null,
    eventTicker: e.ticker,
    eventTitle: e.title,
    marketTicker: m.ticker,
    kickoff: e.strikeDate,
    yesBid: num(m.yesBid),
    yesAsk: num(m.yesAsk),
  };
}

/** Upcoming match events (not futures) with every outcome priced, from World's API. */
async function getWorldMarketsFromApi(category: WorldCategory, limit: number, includeFinal: boolean): Promise<WorldMarket[]> {
  const q = category === "football" ? "tags=soccer" : category === "sports" ? "category=sports" : "";
  const { events } = await api<{ events: ApiEvent[] }>(`events?${q}&limit=200`);
  const now = Date.now() / 1000;
  const upcoming = events
    .filter((e) => !e.tags.includes("futures"))
    .filter((e) => includeFinal || e.strikeDate > now - 3 * 3600)
    .sort((a, b) => a.strikeDate - b.strikeDate)
    .slice(0, Math.ceil(limit / 3) + 2);
  const lists = await mapLimit(upcoming, 6, (e) =>
    api<{ markets: ApiMarket[] }>(`markets?eventTicker=${encodeURIComponent(e.ticker)}&limit=10`).then((r) => r.markets.map((m) => apiToMarket(e, m))).catch(() => []),
  );
  return lists.flat().filter((m) => includeFinal || m.status !== "final").slice(0, limit);
}

export async function getWorldMarkets(opts: GetWorldMarketsOptions = {}): Promise<WorldMarket[]> {
  const { category = "football", limit = 40, includeFinal = false, minOpenInterest = 1, priced = 24, scan = 250 } = opts;
  if (worldKey()) {
    try {
      return await getWorldMarketsFromApi(category, limit, includeFinal);
    } catch {
      // fall back to the chain
    }
  }
  const all = await loadWorldMarketAccounts();
  const minOi = BigInt(Math.round(minOpenInterest * 1e6));
  const candidates = all
    .filter((a) => a.metadata.variant !== "up-down")
    .filter((a) => includeFinal || a.determinedAtSlot === 0n)
    .filter((a) => a.openInterest >= minOi)
    .sort((x, y) => (y.openInterest > x.openInterest ? 1 : y.openInterest < x.openInterest ? -1 : 0))
    .slice(0, scan);
  await loadMintMeta(candidates.map((a) => a.yesMint));
  const picked = candidates
    .filter((a) => {
      if (category === "all") return true;
      const c = classify(a, mintMetaCache.get(a.yesMint));
      return category === "football" ? c.football : c.sport;
    })
    .slice(0, limit);
  const prices = await mapLimit(picked.map((a, i) => ({ a, i })), 4, ({ a, i }) =>
    i < priced && phaseOf(a).status !== "final" ? lastTradePrice(a) : Promise.resolve(null),
  );
  return picked.map((a, i) => toWorldMarket(a, mintMetaCache.get(a.yesMint), prices[i]));
}

/** One market by account address, with title and last-trade price. */
export async function getWorldMarket(id: string): Promise<WorldMarket | null> {
  const a = await loadWorldMarketAccount(id);
  if (!a) return null;
  await loadMintMeta([a.yesMint]);
  const price = phaseOf(a).status === "final" ? null : await lastTradePrice(a);
  return toWorldMarket(a, mintMetaCache.get(a.yesMint), price);
}

/**
 * Resolution state straight from the market account, for Terrace's resolver node to cross-check.
 * With `findIndicativeTime`, also scans recent market txs for MarketIndicativelyDetermined to date
 * the dispute window (the account stores only its length).
 */
export async function getWorldResolution(id: string, opts: { findIndicativeTime?: boolean; scanTx?: number } = {}): Promise<WorldResolution | null> {
  const a = await loadWorldMarketAccount(id);
  if (!a) return null;
  const final = a.determinedAtSlot > 0n;
  const ind = a.yesRedemptionValueIndicative === INDICATIVE_UNSET ? null : a.yesRedemptionValueIndicative;
  const res: WorldResolution = {
    market: a.address,
    marketId: a.marketId.toString(),
    phase: final ? "final" : ind != null ? "disputable" : "unresolved",
    yesRedemptionValue: final ? a.yesRedemptionValue : null,
    yesRedemptionValueIndicative: ind,
    determinedAtSlot: Number(a.determinedAtSlot),
    disputeWindowSeconds: a.disputeWindowSeconds,
    outcome: final ? bpsOutcome(a.yesRedemptionValue) : ind != null ? bpsOutcome(ind) : null,
    indicativePostedAt: null,
    disputeEndsAt: null,
  };
  if (opts.findIndicativeTime && ind != null) {
    res.indicativePostedAt = await findEventTime(a.address, EV_INDICATIVE, opts.scanTx ?? 25);
    if (res.indicativePostedAt != null) res.disputeEndsAt = res.indicativePostedAt + a.disputeWindowSeconds;
  }
  return res;
}

/** Unix time of the latest program event of `kind` for this market, scanning recent txs. */
async function findEventTime(market: string, kind: number[], scanTx: number): Promise<number | null> {
  const sigs = await rpc<{ signature: string; err: unknown; blockTime: number | null }[]>("getSignaturesForAddress", [market, { limit: scanTx }]);
  const marketBytes = b58decode(market);
  for (const s of sigs) {
    if (s.err) continue;
    const tx = await rpc<{ blockTime: number | null; meta: { innerInstructions?: { instructions: { data?: string }[] }[] } | null } | null>(
      "getTransaction",
      [s.signature, { encoding: "json", maxSupportedTransactionVersion: 1, commitment: "confirmed" }],
    );
    for (const g of tx?.meta?.innerInstructions ?? []) {
      for (const ix of g.instructions) {
        if (!ix.data) continue;
        const raw = b58decode(ix.data);
        if (raw.length >= 48 && startsWith(raw, EVENT_DISCRIMINATOR) && startsWith(raw, kind, 8) && startsWith(raw, Array.from(marketBytes), 16)) {
          return tx?.blockTime ?? s.blockTime;
        }
      }
    }
  }
  return null;
}

export const WORLD_EVENT_KINDS = { indicative: EV_INDICATIVE, determined: EV_DETERMINED } as const;
