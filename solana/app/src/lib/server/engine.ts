import "server-only";
import { Kind, parse, type FieldNode, type SelectionSetNode, type ValueNode } from "graphql";
import { RELATIONS, type Db, type Row } from "./entities";

/*
 * A small read-only GraphQL engine with Hasura's query shape (where/_eq/_in/_or…, order_by, limit,
 * offset, Table_by_pk), run over the in-memory tables from entities.ts. It lets every screen keep
 * the queries it used against the Envio indexer on Monad.
 */

type Vars = Record<string, unknown>;
type Where = Record<string, unknown>;

function value(v: ValueNode, vars: Vars): unknown {
  switch (v.kind) {
    case Kind.VARIABLE:
      return vars[v.name.value];
    case Kind.INT:
    case Kind.FLOAT:
      return Number(v.value);
    case Kind.STRING:
    case Kind.ENUM:
      return v.value;
    case Kind.BOOLEAN:
      return v.value;
    case Kind.NULL:
      return null;
    case Kind.LIST:
      return v.values.map((x) => value(x, vars));
    case Kind.OBJECT:
      return Object.fromEntries(v.fields.map((f) => [f.name.value, value(f.value, vars)]));
  }
}

const num = (x: unknown) => (typeof x === "number" ? x : typeof x === "string" && x !== "" && /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : NaN);
function cmp(a: unknown, b: unknown): number {
  const na = num(a), nb = num(b);
  if (!Number.isNaN(na) && !Number.isNaN(nb)) return na - nb;
  if (typeof a === "boolean" || typeof b === "boolean") return Number(a) - Number(b);
  return String(a ?? "").localeCompare(String(b ?? ""));
}
const eq = (a: unknown, b: unknown) => (a === null || a === undefined ? b === null || b === undefined : b !== null && b !== undefined && cmp(a, b) === 0);
const like = (v: unknown, pattern: string, ci = false) => {
  const re = new RegExp("^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".") + "$", ci ? "i" : "");
  return re.test(String(v ?? ""));
};

export class Engine {
  private idx = new Map<string, Map<string, Row>>();
  private many = new Map<string, Map<string, Row[]>>();
  constructor(private db: Db) {}

  private byId(table: string) {
    let m = this.idx.get(table);
    if (!m) this.idx.set(table, (m = new Map((this.db[table] ?? []).map((r) => [String(r.id), r]))));
    return m;
  }
  private children(table: string, fk: string, id: string) {
    const key = `${table}.${fk}`;
    let m = this.many.get(key);
    if (!m) {
      m = new Map();
      for (const r of this.db[table] ?? []) {
        const k = String(r[fk] ?? "");
        m.set(k, [...(m.get(k) ?? []), r]);
      }
      this.many.set(key, m);
    }
    return m.get(id) ?? [];
  }
  private related(table: string, row: Row, field: string): Row | Row[] | null | undefined {
    const rel = RELATIONS[table]?.[field];
    if (!rel) return undefined;
    if (rel.many) return this.children(rel.table, rel.many, String(row.id));
    const id = row[rel.fk!];
    return id === null || id === undefined ? null : this.byId(rel.table).get(String(id)) ?? null;
  }

  private test(table: string, row: Row, where: Where | undefined): boolean {
    if (!where) return true;
    for (const [key, cond] of Object.entries(where)) {
      if (cond === undefined) continue;
      if (key === "_and") {
        if (!(cond as Where[]).every((w) => this.test(table, row, w))) return false;
        continue;
      }
      if (key === "_or") {
        const list = cond as Where[];
        if (list.length && !list.some((w) => this.test(table, row, w))) return false;
        continue;
      }
      if (key === "_not") {
        if (this.test(table, row, cond as Where)) return false;
        continue;
      }
      const rel = RELATIONS[table]?.[key];
      if (rel) {
        const r = this.related(table, row, key);
        if (Array.isArray(r)) {
          if (!r.some((x) => this.test(rel.table, x, cond as Where))) return false;
        } else if (!r || !this.test(rel.table, r, cond as Where)) return false;
        continue;
      }
      const v = row[key];
      for (const [op, arg] of Object.entries(cond as Where)) {
        if (arg === undefined) continue;
        const ok =
          op === "_eq" ? eq(v, arg)
          : op === "_neq" ? !eq(v, arg)
          : op === "_in" ? (arg as unknown[]).some((a) => eq(v, a))
          : op === "_nin" ? !(arg as unknown[]).some((a) => eq(v, a))
          : op === "_gt" ? v !== null && v !== undefined && cmp(v, arg) > 0
          : op === "_gte" ? v !== null && v !== undefined && cmp(v, arg) >= 0
          : op === "_lt" ? v !== null && v !== undefined && cmp(v, arg) < 0
          : op === "_lte" ? v !== null && v !== undefined && cmp(v, arg) <= 0
          : op === "_is_null" ? (v === null || v === undefined) === arg
          : op === "_like" ? like(v, String(arg))
          : op === "_ilike" ? like(v, String(arg), true)
          : op === "_nlike" ? !like(v, String(arg))
          : true;
        if (!ok) return false;
      }
    }
    return true;
  }

  private sortKey(table: string, row: Row, order: Record<string, unknown>): [unknown, string][] {
    const out: [unknown, string][] = [];
    for (const [k, dir] of Object.entries(order)) {
      if (typeof dir === "object" && dir) {
        const rel = RELATIONS[table]?.[k];
        const r = this.related(table, row, k);
        if (rel && r && !Array.isArray(r)) out.push(...this.sortKey(rel.table, r, dir as Record<string, unknown>));
        else out.push([null, "asc"]);
      } else out.push([row[k], String(dir)]);
    }
    return out;
  }

  list(table: string, args: Record<string, unknown>): Row[] {
    let rows = (this.db[table] ?? []).filter((r) => this.test(table, r, args.where as Where));
    return this.page(table, rows, args);
  }
  private page(table: string, rows: Row[], args: Record<string, unknown>) {
    const orders = args.order_by ? ([] as Record<string, unknown>[]).concat(args.order_by as Record<string, unknown>) : [];
    if (orders.length) {
      rows = [...rows].sort((a, b) => {
        for (const o of orders) {
          const ka = this.sortKey(table, a, o), kb = this.sortKey(table, b, o);
          for (let i = 0; i < ka.length; i++) {
            const [va, dir] = ka[i];
            const vb = kb[i][0];
            const nullsA = va === null || va === undefined, nullsB = vb === null || vb === undefined;
            if (nullsA !== nullsB) return (nullsA ? 1 : -1) * (dir.includes("nulls_first") ? -1 : 1);
            const c = cmp(va, vb);
            if (c) return dir.startsWith("desc") ? -c : c;
          }
        }
        return 0;
      });
    }
    const offset = Number(args.offset ?? 0);
    const limit = args.limit === undefined || args.limit === null ? undefined : Number(args.limit);
    return rows.slice(offset, limit === undefined ? undefined : offset + limit);
  }

  private select(table: string, row: Row, set: SelectionSetNode | undefined, vars: Vars): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const sel of set?.selections ?? []) {
      if (sel.kind !== Kind.FIELD) continue;
      const name = sel.name.value;
      const key = sel.alias?.value ?? name;
      if (name === "__typename") {
        out[key] = table;
        continue;
      }
      const rel = RELATIONS[table]?.[name];
      if (rel) {
        const r = this.related(table, row, name);
        if (Array.isArray(r)) {
          const args = this.args(sel, vars);
          const rows = this.page(rel.table, r.filter((x) => this.test(rel.table, x, args.where as Where)), args);
          out[key] = rows.map((x) => this.select(rel.table, x, sel.selectionSet, vars));
        } else out[key] = r ? this.select(rel.table, r, sel.selectionSet, vars) : null;
        continue;
      }
      const v = row[name];
      out[key] = v === undefined ? null : typeof v === "bigint" ? v.toString() : v;
    }
    return out;
  }
  private args(f: FieldNode, vars: Vars) {
    return Object.fromEntries((f.arguments ?? []).map((a) => [a.name.value, value(a.value, vars)]));
  }

  run(query: string, vars: Vars = {}): Record<string, unknown> {
    const doc = parse(query);
    const op = doc.definitions.find((d) => d.kind === Kind.OPERATION_DEFINITION);
    if (!op || op.kind !== Kind.OPERATION_DEFINITION || op.operation !== "query") throw new Error("read-only");
    // Defaults declared on variables ($x: Int = 5).
    const v: Vars = { ...vars };
    for (const d of op.variableDefinitions ?? []) if (v[d.variable.name.value] === undefined && d.defaultValue) v[d.variable.name.value] = value(d.defaultValue, {});
    const out: Record<string, unknown> = {};
    for (const sel of op.selectionSet.selections) {
      if (sel.kind !== Kind.FIELD) continue;
      const name = sel.name.value;
      const key = sel.alias?.value ?? name;
      const args = this.args(sel, v);
      if (name.endsWith("_by_pk")) {
        const table = name.slice(0, -6);
        const r = this.byId(table).get(String(args.id));
        out[key] = r ? this.select(table, r, sel.selectionSet, v) : null;
      } else if (name.endsWith("_aggregate")) {
        const table = name.slice(0, -10);
        out[key] = { aggregate: { count: this.list(table, args).length } };
      } else {
        out[key] = this.list(name, args).map((r) => this.select(name, r, sel.selectionSet, v));
      }
    }
    return out;
  }
}
