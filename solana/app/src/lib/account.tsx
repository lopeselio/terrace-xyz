"use client";
import { play } from "./sound";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useLoginWithEmail, useLogout, usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useSignMessage, useSignTransaction, useWallets } from "@privy-io/react-auth/solana";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { sha256 } from "@noble/hashes/sha256";
import { friendlyError, FanError } from "./errors";
import { sendInstructions } from "./solana/send";

/*
 * The fan's account: Privy email sign-in with a Solana embedded wallet. Privy's own wallet screens
 * stay hidden (showWalletUIs: false), so signing is silent: no pop-ups in the main flow. The server
 * tops up devnet SOL for fees and mints test dollars (/api/onboard).
 */

type Status = "signed-out" | "signing-in" | "ready";
type Method = "email";

/** A fan's private keys for sealed picks: derived from a fixed signature (ed25519 signs deterministically). */
export type Keys = {
  address: string;
  /** 32 bytes only this fan can make, on any device: seeds the self-box key and sealed-pick salts. */
  secret: () => Promise<Uint8Array>;
};

export type SendCall = {
  /** What this is, for logs and the activity feed. */
  label: string;
  /** Instructions to send, built for the signed-in fan. */
  ixs: (me: PublicKey) => Promise<TransactionInstruction[]>;
  /** Stake in dollars, if any. */
  dollars?: number;
  /** Compute budget, when the default 400k isn't enough (pm-AMM swaps need ~800k). */
  units?: number;
};

type Ctx = {
  status: Status;
  keys: Keys | null;
  address: string | null;
  error: string | null;
  /** Email code flow (Terrace draws the screens; Privy is headless). */
  sendCode: (email: string) => Promise<void>;
  loginWithCode: (code: string) => Promise<void>;
  /** Kept for the old call sites: there is only one way in now, and these just say so. */
  join: () => Promise<Keys | null>;
  login: () => Promise<Keys | null>;
  logout: () => void;
  /** Sign and send with the embedded wallet (silent), wait for confirmation, return the signature. */
  send: (call: SendCall) => Promise<string>;
  /** Sign a short plain-text note (silent), so our own API knows it's really you. Base58 signature. */
  sign: (message: string) => Promise<string>;
  method: Method | null;
  email: string | null;
};

const AccountContext = createContext<Ctx | null>(null);
const silent = { uiOptions: { showWalletUIs: false } } as const;
const KEY_NOTE = "Terrace private picks key v1. Signing this proves it's you; it costs nothing.";

export function AccountProvider({ children }: { children: React.ReactNode }) {
  const { ready, authenticated, user } = usePrivy();
  const { wallets, ready: walletsReady } = useWallets();
  const { createWallet } = useCreateWallet();
  const { signTransaction } = useSignTransaction();
  const { signMessage } = useSignMessage();
  const { sendCode: privySend, loginWithCode: privyLogin } = useLoginWithEmail();
  const { logout: privyLogout } = useLogout();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = useRef(false);

  const wallet = wallets.find((w) => (w as { standardWallet?: { name?: string } }).standardWallet?.name === "Privy") ?? wallets[0] ?? null;
  const address = authenticated && wallet ? wallet.address : null;

  // A first login has no Solana wallet yet: make one (once).
  useEffect(() => {
    if (!ready || !authenticated || !walletsReady || wallets.length || creating.current) return;
    const hasOne = user?.linkedAccounts.some((a) => a.type === "wallet" && (a as { chainType?: string }).chainType === "solana");
    if (hasOne) return;
    creating.current = true;
    createWallet().catch(() => {}).finally(() => (creating.current = false));
  }, [ready, authenticated, walletsReady, wallets.length, user, createWallet]);

  // Fees and starting dollars for new fans; a no-op for anyone already topped up.
  useEffect(() => {
    if (!address) return;
    fetch("/api/onboard", { method: "POST", body: JSON.stringify({ address }) })
      .then(() => window.dispatchEvent(new Event("terrace-balance")))
      .catch(() => {});
    try {
      localStorage.setItem("terrace.signedInHere", "1");
    } catch {}
  }, [address]);

  const status: Status = address ? "ready" : busy || (authenticated && !address) ? "signing-in" : "signed-out";

  const live = useRef({ wallet, signTransaction, signMessage });
  live.current = { wallet, signTransaction, signMessage };

  const sign = useCallback(async (message: string) => {
    const w = live.current.wallet;
    if (!w) throw new FanError("Sign in first.");
    const { signature } = await live.current.signMessage({ message: new TextEncoder().encode(message), wallet: w, options: silent });
    return bs58.encode(signature);
  }, []);

  const send = useCallback(async (call: SendCall) => {
    const w = live.current.wallet;
    if (!w) throw new FanError("Sign in to save this.");
    window.dispatchEvent(new CustomEvent("terrace-busy", { detail: 1 }));
    try {
      const me = new PublicKey(w.address);
      const ixs = await call.ixs(me);
      const sig = await sendInstructions(me, ixs, async (tx) => {
        const { signedTransaction } = await live.current.signTransaction({ transaction: tx, wallet: w, chain: "solana:devnet", options: silent });
        return signedTransaction;
      }, call.units);
      // Tell the indexer straight away so the feed and points don't wait for the next poll.
      fetch("/api/activity", { method: "POST", body: JSON.stringify({ sig }) }).catch(() => {});
      window.dispatchEvent(new Event("terrace-sent"));
      window.dispatchEvent(new Event("terrace-balance"));
      play("done");
      return sig;
    } catch (e) {
      if (process.env.NODE_ENV !== "production") console.error("[send]", call.label, e);
      throw e instanceof FanError ? e : new FanError(friendlyError(e) + (process.env.NODE_ENV !== "production" && e instanceof Error ? ` (${e.message.slice(0, 200)})` : ""));
    } finally {
      window.dispatchEvent(new CustomEvent("terrace-busy", { detail: -1 }));
    }
  }, []);

  const secretCache = useRef<{ address: string; secret: Promise<Uint8Array> } | null>(null);
  const keys = useMemo<Keys | null>(() => {
    if (!address) return null;
    return {
      address,
      secret: () => {
        if (secretCache.current?.address !== address) {
          const p = sign(KEY_NOTE).then((s) => sha256(bs58.decode(s)));
          p.catch(() => (secretCache.current = null));
          secretCache.current = { address, secret: p };
        }
        return secretCache.current.secret;
      },
    };
  }, [address, sign]);

  const sendCode = useCallback(
    async (email: string) => {
      setError(null);
      try {
        await privySend({ email });
      } catch (e) {
        setError("That email didn't work. Check it and try again.");
        throw e;
      }
    },
    [privySend],
  );
  const loginWithCode = useCallback(
    async (code: string) => {
      setError(null);
      setBusy(true);
      try {
        await privyLogin({ code });
      } catch (e) {
        setError("That code didn't match. Try the newest one we sent.");
        throw e;
      } finally {
        setBusy(false);
      }
    },
    [privyLogin],
  );
  const noPasskeys = useCallback(async () => {
    setError("Sign in with your email below.");
    return null;
  }, []);
  const logout = useCallback(() => {
    privyLogout().catch(() => {});
  }, [privyLogout]);

  const value = useMemo<Ctx>(
    () => ({
      status, keys, address, error, sendCode, loginWithCode, join: noPasskeys, login: noPasskeys, logout, send, sign,
      method: address ? "email" : null, email: user?.email?.address ?? null,
    }),
    [status, keys, address, error, sendCode, loginWithCode, noPasskeys, logout, send, sign, user],
  );
  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}

export function useAccount(): Ctx {
  const ctx = useContext(AccountContext);
  if (!ctx) throw new Error("useAccount must be used inside AccountProvider");
  return ctx;
}

export type Send = Ctx["send"];
