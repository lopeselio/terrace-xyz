import "server-only";
import { TableClient } from "@azure/data-tables";
import { ed25519 } from "@noble/curves/ed25519";
import bs58 from "bs58";

/*
 * Azure Table Storage for the social bits that don't belong on chain: room chat, follows, backs,
 * emoji reactions, streak repairs, push subscriptions and the indexed activity log. Writes are signed
 * by the fan's Solana key (ed25519, silent via Privy) and checked here, so nobody can post as someone
 * else. Without AZURE_TABLES_CONNECTION (local dev) everything lives in memory instead.
 */

export type TableName = "reactions" | "streakrepairs" | "pushsubs" | "pushsent" | "messages" | "backs" | "follows" | "activity" | "pmprices";

type Entity = { partitionKey: string; rowKey: string; [k: string]: unknown };

/** The subset of TableClient we use, so the in-memory stand-in can fill in for it. */
export interface Table {
  upsertEntity(e: Entity, mode?: "Merge" | "Replace"): Promise<unknown>;
  createEntity(e: Entity): Promise<unknown>;
  deleteEntity(pk: string, rk: string): Promise<unknown>;
  getEntity<T extends object>(pk: string, rk: string): Promise<T & Entity>;
  listEntities<T extends object>(o?: { queryOptions?: { filter?: string } }): AsyncIterable<T & Entity>;
  createTable(): Promise<unknown>;
}

const memory = new Map<string, Map<string, Entity>>();
function memTable(name: string): Table {
  const rows = () => {
    let m = memory.get(name);
    if (!m) memory.set(name, (m = new Map()));
    return m;
  };
  const k = (pk: string, rk: string) => `${pk}\u0000${rk}`;
  // Only the filters we write: `Field eq 'v' or Field eq 'w'`, joined with `and` at most once.
  const match = (e: Entity, filter?: string) => {
    if (!filter) return true;
    return filter.split(/\s+and\s+/i).every((clause) =>
      clause
        .replace(/[()]/g, "")
        .split(/\s+or\s+/i)
        .some((c) => {
          const m = c.trim().match(/^(\w+)\s+(eq|ge|gt|le|lt)\s+'?([^']*)'?$/);
          if (!m) return true;
          const v = String(e[m[1]] ?? "");
          const want = m[3];
          return m[2] === "eq" ? v === want : m[2] === "ge" ? v >= want : m[2] === "gt" ? v > want : m[2] === "le" ? v <= want : v < want;
        }),
    );
  };
  return {
    async upsertEntity(e, mode = "Merge") {
      const prev = rows().get(k(e.partitionKey, e.rowKey));
      rows().set(k(e.partitionKey, e.rowKey), mode === "Merge" && prev ? { ...prev, ...e } : { ...e });
    },
    async createEntity(e) {
      if (rows().has(k(e.partitionKey, e.rowKey))) throw Object.assign(new Error("EntityAlreadyExists"), { statusCode: 409 });
      rows().set(k(e.partitionKey, e.rowKey), { ...e });
    },
    async deleteEntity(pk, rk) {
      rows().delete(k(pk, rk));
    },
    async getEntity<T extends object>(pk: string, rk: string) {
      const e = rows().get(k(pk, rk));
      if (!e) throw Object.assign(new Error("ResourceNotFound"), { statusCode: 404 });
      return e as T & Entity;
    },
    listEntities<T extends object>(o?: { queryOptions?: { filter?: string } }) {
      const list = [...rows().values()].filter((e) => match(e, o?.queryOptions?.filter));
      return (async function* () {
        for (const e of list) yield e as T & Entity;
      })();
    },
    async createTable() {},
  };
}

const clients = new Map<string, Table>();
export const azureConfigured = () => !!process.env.AZURE_TABLES_CONNECTION;
export function table(name: TableName): Table {
  let c = clients.get(name);
  if (!c) {
    const conn = process.env.AZURE_TABLES_CONNECTION;
    // Table names are shared with the Monad build's storage account, so Solana's get their own prefix.
    c = conn ? (TableClient.fromConnectionString(conn, `sol${name}`) as unknown as Table) : memTable(name);
    clients.set(name, c);
  }
  return c;
}

/** The table, created on first use (createTable is a no-op when it already exists). */
const made = new Map<string, Promise<unknown>>();
export async function ensureTable(name: TableName) {
  const c = table(name);
  if (!made.has(name)) made.set(name, c.createTable().catch(() => made.delete(name)));
  await made.get(name);
  return c;
}

/** OData-safe key: base58 addresses and numeric ids only. */
export const safeKey = (s: string) => /^[0-9A-Za-z]{1,64}$/.test(s);
export const isAddress = (s: unknown): s is string => {
  if (typeof s !== "string" || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)) return false;
  try {
    return bs58.decode(s).length === 32;
  } catch {
    return false;
  }
};

/** A note signed (ed25519, base58 signature) within the last 5 minutes by `address`. */
export async function signedBy(address: string, message: string, signature: string, at: number) {
  if (Math.abs(Date.now() / 1000 - at) > 300) return false;
  try {
    return ed25519.verify(bs58.decode(signature), new TextEncoder().encode(message), bs58.decode(address));
  } catch {
    return false;
  }
}

/** Run a filtered query in chunks (Azure Tables allows 15 comparisons per filter). */
export async function listWhere<T extends object>(t: Table, field: string, values: string[]) {
  const out: (T & { partitionKey: string; rowKey: string })[] = [];
  for (let i = 0; i < values.length; i += 15) {
    const filter = values.slice(i, i + 15).map((v) => `${field} eq '${v}'`).join(" or ");
    for await (const e of t.listEntities<T>({ queryOptions: { filter } })) out.push(e as T & { partitionKey: string; rowKey: string });
  }
  return out;
}

/** Every row of a table (small tables only). */
export async function listAll<T extends object>(t: Table, filter?: string) {
  const out: (T & Entity)[] = [];
  for await (const e of t.listEntities<T>(filter ? { queryOptions: { filter } } : undefined)) out.push(e);
  return out;
}
