/**
 * Sealed bets and picks on Solana.
 *
 * Same crypto as Terrace on Monad (X25519 + XChaCha20-Poly1305, key = sha256(shared ++ ephPub ++
 * recipientPub)), but a compact binary payload so a sealed bet fits the program's ciphertext
 * cap (128 bytes for bets, 512 for picks):
 *
 *   box       = ephemeralPub (32) | XChaCha20-Poly1305(key, nonce = 24 zero bytes)(plaintext)
 *               The key is fresh for every box (new ephemeral key), so a fixed nonce is safe.
 *   bet       plaintext = side u8 | salt (32)                         -> box of 81 bytes
 *             commitment = sha256(side u8 ++ salt)
 *   picks     plaintext = borsh(Vec<Pred>) | salt (32)                 -> box of 84 + 10n bytes
 *             commitment = sha256(plaintext)
 *
 * Optional two-box envelope (fan keeps a self-readable copy): "TSB1" | u16 BE len | box | selfBox.
 */
import { x25519 } from "@noble/curves/ed25519";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { sha256 } from "@noble/hashes/sha256";

export type SealedBet = { side: number; salt: Uint8Array };
/** banker: the fixture whose pick scores double (0n = none); committed with the picks. */
export type SealedPicks = { preds: { fixture: bigint; home: number; away: number }[]; banker?: bigint; salt: Uint8Array };

const NONCE = new Uint8Array(24);
const TAG = [0x54, 0x53, 0x42, 0x31]; // "TSB1"

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) out.set(p, o), (o += p.length);
  return out;
};

export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from((h.replace(/^0x/, "").match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** The reveal public key the app encrypts to. Secret key: 32 bytes (hex with or without 0x). */
export const revealPublicKey = (secretKey: Uint8Array) => x25519.getPublicKey(secretKey);

const boxKey = (shared: Uint8Array, eph: Uint8Array, recipient: Uint8Array) => sha256(concat(shared, eph, recipient));

export function sealBytes(recipientPub: Uint8Array, plaintext: Uint8Array, randomBytes: (n: number) => Uint8Array): Uint8Array {
  const eph = randomBytes(32);
  const ephPub = x25519.getPublicKey(eph);
  const key = boxKey(x25519.getSharedSecret(eph, recipientPub), ephPub, recipientPub);
  return concat(ephPub, xchacha20poly1305(key, NONCE).encrypt(plaintext));
}

/** Null on anything malformed, so one bad entry can't stop a batch. */
export function openBytes(secretKey: Uint8Array, box: Uint8Array): Uint8Array | null {
  try {
    const b = unwrap(box).box;
    if (b.length < 32 + 16) return null;
    const ephPub = b.slice(0, 32);
    const key = boxKey(x25519.getSharedSecret(secretKey, ephPub), ephPub, x25519.getPublicKey(secretKey));
    return xchacha20poly1305(key, NONCE).decrypt(b.slice(32));
  } catch {
    return null;
  }
}

export function envelope(box: Uint8Array, selfBox: Uint8Array): Uint8Array {
  if (box.length > 0xffff) throw new Error("box too large");
  return concat(Uint8Array.from(TAG), Uint8Array.from([box.length >> 8, box.length & 0xff]), box, selfBox);
}

export function unwrap(sealed: Uint8Array): { box: Uint8Array; self: Uint8Array | null } {
  if (sealed.length < 6 || TAG.some((t, i) => sealed[i] !== t)) return { box: sealed, self: null };
  const n = (sealed[4] << 8) | sealed[5];
  if (sealed.length < 6 + n) return { box: sealed, self: null };
  const self = sealed.slice(6 + n);
  return { box: sealed.slice(6, 6 + n), self: self.length ? self : null };
}

// --- bets -------------------------------------------------------------------

export const betCommitment = (side: number, salt: Uint8Array) => sha256(concat(Uint8Array.of(side), salt));

export const sealBet = (recipientPub: Uint8Array, bet: SealedBet, randomBytes: (n: number) => Uint8Array) =>
  sealBytes(recipientPub, concat(Uint8Array.of(bet.side), bet.salt), randomBytes);

export function openBet(secretKey: Uint8Array, box: Uint8Array): SealedBet | null {
  const p = openBytes(secretKey, box);
  if (!p || p.length !== 33 || p[0] > 2) return null;
  return { side: p[0], salt: p.slice(1) };
}

// --- league picks -----------------------------------------------------------
// plaintext = borsh(Vec<Pred{fixture u64, home u8, away u8}>) ++ salt (32); commitment = sha256(plaintext),
// exactly what terrace `reveal_picks` checks.

export type Pred = { fixture: bigint; home: number; away: number };

export function encodePicks(picks: SealedPicks): Uint8Array {
  const n = picks.preds.length;
  if (n > 10) throw new Error("at most 10 picks");
  // borsh(preds) ++ banker (u64 LE) ++ salt: exactly what terrace `reveal_picks` hashes.
  const out = new Uint8Array(4 + 10 * n + 8 + 32);
  const v = new DataView(out.buffer);
  v.setUint32(0, n, true);
  picks.preds.forEach((p, i) => {
    v.setBigUint64(4 + 10 * i, BigInt(p.fixture), true);
    out[12 + 10 * i] = p.home;
    out[13 + 10 * i] = p.away;
  });
  v.setBigUint64(4 + 10 * n, BigInt(picks.banker ?? 0n), true);
  out.set(picks.salt, 4 + 10 * n + 8);
  return out;
}

export const picksCommitment = (picks: SealedPicks) => sha256(encodePicks(picks));

export const sealPicks = (recipientPub: Uint8Array, picks: SealedPicks, randomBytes: (n: number) => Uint8Array) =>
  sealBytes(recipientPub, encodePicks(picks), randomBytes);

export function openPicks(secretKey: Uint8Array, box: Uint8Array): SealedPicks | null {
  const p = openBytes(secretKey, box);
  if (!p || p.length < 44) return null;
  const v = new DataView(p.buffer, p.byteOffset, p.byteLength);
  const n = v.getUint32(0, true);
  if (n > 10 || p.length !== 4 + 10 * n + 8 + 32) return null;
  const preds: Pred[] = [];
  for (let i = 0; i < n; i++) preds.push({ fixture: v.getBigUint64(4 + 10 * i, true), home: p[12 + 10 * i], away: p[13 + 10 * i] });
  return { preds, banker: v.getBigUint64(4 + 10 * n, true), salt: p.slice(4 + 10 * n + 8) };
}
