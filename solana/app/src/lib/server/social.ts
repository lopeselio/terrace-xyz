import "server-only";
import { ensureTable, listAll } from "./azure";

/*
 * Room chat, backs and follows (off chain, Azure Tables). On Monad these were contracts; on
 * Solana they stay off chain so a chat line costs nothing. A take still becomes an on-chain market:
 * the market's `room` field carries the message id it came from.
 */

export type ChatRow = { id: string; room: string; author: string; text: string; replyTo: string | null; postedAt: number };
export type BackRow = { message: string; fan: string; at: number };
export type FollowRow = { follower: string; followee: string; active: boolean; since: number };

const FRESH_MS = 4_000;
type SocialData = { messages: ChatRow[]; backs: BackRow[]; follows: FollowRow[] };
let cache: { at: number; data: SocialData } | null = null;
let inflight: Promise<SocialData> | null = null;

export async function socialData() {
  if (cache && Date.now() - cache.at < FRESH_MS) return cache.data;
  inflight ??= (async (): Promise<SocialData> => {
    const [m, b, f] = await Promise.all([
      ensureTable("messages").then((t) => listAll<{ author: string; text: string; replyTo?: string; postedAt: number }>(t)).catch(() => []),
      ensureTable("backs").then((t) => listAll<{ at: number }>(t)).catch(() => []),
      ensureTable("follows").then((t) => listAll<{ active: boolean; since: number }>(t)).catch(() => []),
    ]);
    const data = {
      messages: m.map((r) => ({ id: r.rowKey, room: r.partitionKey, author: r.author, text: r.text, replyTo: r.replyTo || null, postedAt: Number(r.postedAt) })),
      backs: b.map((r) => ({ message: r.partitionKey, fan: r.rowKey, at: Number(r.at) })),
      follows: f.map((r) => ({ follower: r.partitionKey, followee: r.rowKey, active: !!r.active, since: Number(r.since) })),
    };
    cache = { at: Date.now(), data };
    return data;
  })().finally(() => (inflight = null));
  return inflight;
}
export const dropSocialCache = () => (cache = null);

/** Message ids: unix ms × 1000 + a random tail. Fit in a u64 (the market's `room`) and a JS number. */
export const newMessageId = () => String(Date.now() * 1000 + Math.floor(Math.random() * 1000));

export async function addMessage(m: ChatRow) {
  const t = await ensureTable("messages");
  await t.createEntity({ partitionKey: m.room, rowKey: m.id, author: m.author, text: m.text, replyTo: m.replyTo ?? "", postedAt: m.postedAt });
  dropSocialCache();
}
export async function addBack(message: string, fan: string) {
  const t = await ensureTable("backs");
  await t.createEntity({ partitionKey: message, rowKey: fan, at: Math.floor(Date.now() / 1000) });
  dropSocialCache();
}
export async function setFollow(follower: string, followee: string, active: boolean) {
  const t = await ensureTable("follows");
  await t.upsertEntity({ partitionKey: follower, rowKey: followee, active, since: Math.floor(Date.now() / 1000) }, "Replace");
  dropSocialCache();
}
