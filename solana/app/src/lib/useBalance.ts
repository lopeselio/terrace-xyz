"use client";
import { useCallback, useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useAccount } from "./account";
import { connection } from "./solana/config";
import { usdAta } from "./solana/ix";

/** usd: test dollars (6 dp); sol: lamports for fees (topped up by the server, never shown in the main flow). */
export type Balances = { usd: bigint; sol: bigint };

/** The signed-in fan's balances, refreshed every 15s and after any `terrace-balance` event. */
export function useBalance() {
  const { address } = useAccount();
  const [bal, setBal] = useState<Balances | null>(null);
  const load = useCallback(() => {
    if (!address) return setBal(null);
    const me = new PublicKey(address);
    const conn = connection();
    Promise.all([
      conn.getTokenAccountBalance(usdAta(me)).then((r) => BigInt(r.value.amount)).catch(() => 0n),
      conn.getBalance(me).then(BigInt).catch(() => 0n),
    ])
      .then(([usd, sol]) => setBal({ usd, sol }))
      .catch(() => {});
  }, [address]);
  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15_000);
    window.addEventListener("terrace-balance", load);
    return () => {
      clearInterval(t);
      window.removeEventListener("terrace-balance", load);
    };
  }, [load]);
  return { balance: bal, refresh: load };
}

/** Tell every balance pill to refresh (after a bet, collect or top-up). */
export const balanceChanged = () => window.dispatchEvent(new Event("terrace-balance"));
