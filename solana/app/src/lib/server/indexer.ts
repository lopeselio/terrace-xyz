import "server-only";
import { getChain, getEvents } from "./chainIndex";
import { buildDb, type Db } from "./entities";
import { Engine } from "./engine";
import { socialData } from "./social";

/*
 * Reads for the app: Solana accounts + the decoded instruction log + off-chain chat, shaped into the
 * tables the screens query (see entities.ts) and queried with the same GraphQL they used on Monad.
 * Rebuilt at most every 4 seconds; concurrent requests share one rebuild.
 */
const FRESH_MS = 4_000;
type Snap = { at: number; db: Db; engine: Engine };
let cached: Snap | null = null;
let building: Promise<Snap> | null = null;

export async function snapshot() {
  if (cached && Date.now() - cached.at < FRESH_MS) return cached;
  building ??= (async (): Promise<Snap> => {
    const [chain, events, social] = await Promise.all([getChain(), getEvents().catch(() => []), socialData().catch(() => ({ messages: [], backs: [], follows: [] }))]);
    const db = buildDb(chain, events, social);
    const snap: Snap = { at: Date.now(), db, engine: new Engine(db) };
    cached = snap;
    return snap;
  })().finally(() => (building = null));
  return building;
}

export async function gql<T>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const { engine } = await snapshot();
  return engine.run(query, variables) as T;
}

/** Drop the cache so the next read sees a write that just landed. */
export const invalidate = () => (cached = null);
