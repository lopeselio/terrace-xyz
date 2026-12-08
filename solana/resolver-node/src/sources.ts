/**
 * Any API as a source of truth. A source is plain JSON: where to GET, which header carries the key
 * (read from an env var, never stored), which fields to read, and how they become an outcome.
 * No code per provider: a sports feed, an exchange's settlement endpoint, an election results
 * page, a price API or another oracle's REST mirror all fit the same shape.
 *
 *   {
 *     "name": "football-data.org",
 *     "url": "https://api.football-data.org/v4/matches/{match}",
 *     "headers": { "X-Auth-Token": "$FOOTBALL_DATA_KEY" },
 *     "ready": { "path": "status", "in": ["FINISHED"] },
 *     "outcome": { "type": "score", "home": "score.fullTime.home", "away": "score.fullTime.away" }
 *   }
 *
 * Outcome types:
 *   score    two integer paths → a fixture score
 *   yesno    one path; "yes"/"no" list the values that mean YES or NO (anything else: not ready)
 *   compare  one numeric path compared with `op` and `value` → YES/NO (e.g. BTC above 100000)
 *   numeric  one numeric path, scaled by `scale` (default 1) and rounded → a numeric outcome
 *   void     a path whose listed values mean the event won't happen (postponed, cancelled) → VOID
 *
 * `{name}` placeholders in the URL are filled from the question's params (e.g. {match}, {date}).
 * `consensus()` asks several sources and only answers when at least `min` of them agree.
 */
import { encodeBinary, encodeNumeric, encodeScore, VOID } from "@terrace/resolver-sdk";

export type Outcome =
  | { type: "score"; home: string; away: string }
  | { type: "yesno"; path: string; yes: unknown[]; no: unknown[] }
  | { type: "compare"; path: string; op: ">" | ">=" | "<" | "<=" | "=="; value: number }
  | { type: "numeric"; path: string; scale?: number };

export type Source = {
  name: string;
  url: string;
  method?: "GET" | "POST";
  body?: unknown;
  headers?: Record<string, string>;
  /** the answer only counts once this field holds one of these values */
  ready?: { path: string; in: unknown[] };
  /** these values at this path mean the event is off: VOID, everyone refunded */
  void?: { path: string; in: unknown[] };
  outcome: Outcome;
};

export type Reading = { source: string; outcome: bigint | null; note: string };

/** "a.b[0].c" → value; undefined if any step is missing. */
export function pick(obj: unknown, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.replace(/\[(\d+)\]/g, ".$1").split(".").filter(Boolean)) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

const fill = (s: string, params: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k) => {
    if (params[k] === undefined) throw new Error(`missing param {${k}}`);
    return encodeURIComponent(String(params[k]));
  });

/** "$NAME" → process.env.NAME, so keys live in the environment, never in the source file. */
const secret = (v: string) => (v.startsWith("$") ? process.env[v.slice(1)] ?? "" : v);

/** Turn one API response into an outcome, or null with a reason when it can't answer yet. */
export function readOutcome(src: Source, data: unknown): Reading {
  const r = (outcome: bigint | null, note: string): Reading => ({ source: src.name, outcome, note });
  if (src.void && src.void.in.includes(pick(data, src.void.path))) return r(VOID, `void: ${String(pick(data, src.void.path))}`);
  if (src.ready && !src.ready.in.includes(pick(data, src.ready.path))) return r(null, `not ready: ${String(pick(data, src.ready.path))}`);
  const o = src.outcome;
  const num = (p: string) => {
    const v = pick(data, p);
    const n = typeof v === "string" ? Number(v) : v;
    return typeof n === "number" && Number.isFinite(n) ? n : null;
  };
  switch (o.type) {
    case "score": {
      const h = num(o.home), a = num(o.away);
      return h === null || a === null ? r(null, "no score yet") : r(encodeScore(h, a), `${h}-${a}`);
    }
    case "yesno": {
      const v = pick(data, o.path);
      if (o.yes.includes(v)) return r(encodeBinary(true), `YES (${String(v)})`);
      if (o.no.includes(v)) return r(encodeBinary(false), `NO (${String(v)})`);
      return r(null, `undecided (${String(v)})`);
    }
    case "compare": {
      const n = num(o.path);
      if (n === null) return r(null, "no value");
      const yes = o.op === ">" ? n > o.value : o.op === ">=" ? n >= o.value : o.op === "<" ? n < o.value : o.op === "<=" ? n <= o.value : n === o.value;
      return r(encodeBinary(yes), `${n} ${o.op} ${o.value}: ${yes ? "YES" : "NO"}`);
    }
    case "numeric": {
      const n = num(o.path);
      return n === null ? r(null, "no value") : r(encodeNumeric(BigInt(Math.round(n * (o.scale ?? 1)))), String(n));
    }
  }
}

/** Fetch one source and read it. Network or HTTP errors become a null reading, never a vote. */
export async function readSource(src: Source, params: Record<string, string | number>, fetcher: typeof fetch = fetch): Promise<Reading> {
  try {
    const headers = Object.fromEntries(Object.entries(src.headers ?? {}).map(([k, v]) => [k, secret(v)]));
    const res = await fetcher(fill(src.url, params), {
      method: src.method ?? "GET",
      headers: src.body ? { "content-type": "application/json", ...headers } : headers,
      body: src.body ? fill(JSON.stringify(src.body), params) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return { source: src.name, outcome: null, note: `HTTP ${res.status}` };
    return readOutcome(src, await res.json());
  } catch (e) {
    return { source: src.name, outcome: null, note: (e as Error).message.slice(0, 80) };
  }
}

/**
 * Ask every source; answer only if at least `min` of them return the same outcome and none of the
 * others that answered disagree. One flaky or wrong API can't move the vote on its own.
 */
export async function consensus(
  sources: Source[],
  params: Record<string, string | number>,
  min = Math.min(2, sources.length),
  fetcher: typeof fetch = fetch,
): Promise<{ outcome: bigint | null; readings: Reading[]; reason: string }> {
  const readings = await Promise.all(sources.map((s) => readSource(s, params, fetcher)));
  const answered = readings.filter((r) => r.outcome !== null);
  const tally = new Map<bigint, number>();
  for (const r of answered) tally.set(r.outcome!, (tally.get(r.outcome!) ?? 0) + 1);
  if (tally.size > 1) return { outcome: null, readings, reason: "sources disagree: not voting, a human should look" };
  const [[outcome, n] = [null, 0]] = [...tally.entries()];
  if (outcome === null || n < min) return { outcome: null, readings, reason: `${n}/${min} sources have an answer` };
  return { outcome, readings, reason: `${n} sources agree` };
}
