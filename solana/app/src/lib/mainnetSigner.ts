"use client";
import { useCallback } from "react";
import { useSignTransaction, useWallets } from "@privy-io/react-auth/solana";

const silent = { uiOptions: { showWalletUIs: false } } as const;
const b64ToBytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const bytesToB64 = (b: Uint8Array) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};

/** The Privy embedded wallet, signing on mainnet (Terrace's own moves sign on devnet). */
export function useMainnetSigner() {
  const { wallets } = useWallets();
  const { signTransaction } = useSignTransaction();
  const wallet = wallets.find((w) => (w as { standardWallet?: { name?: string } }).standardWallet?.name === "Privy") ?? wallets[0] ?? null;
  return useCallback(
    async (txB64: string) => {
      if (!wallet) throw new Error("Sign in first.");
      const { signedTransaction } = await signTransaction({ transaction: b64ToBytes(txB64), wallet, chain: "solana:mainnet", options: silent });
      return bytesToB64(signedTransaction);
    },
    [wallet, signTransaction],
  );
}
