"use client";
import { PrivyProvider } from "@privy-io/react-auth";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { AccountProvider } from "@/lib/account";

const RPC = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
const WS = RPC.replace(/^http/, "ws");
// Terrace plays on devnet; Jupiter prediction trades (ExternalMarkets) sign on mainnet.
const MAINNET = process.env.NEXT_PUBLIC_SOLANA_MAINNET_RPC_URL || "https://api.mainnet-beta.solana.com";
const rpcs = {
  "solana:devnet": { rpc: createSolanaRpc(RPC), rpcSubscriptions: createSolanaRpcSubscriptions(WS), blockExplorerUrl: "https://explorer.solana.com/?cluster=devnet" },
  "solana:mainnet": { rpc: createSolanaRpc(MAINNET), rpcSubscriptions: createSolanaRpcSubscriptions(MAINNET.replace(/^http/, "ws")), blockExplorerUrl: "https://explorer.solana.com" },
};

/**
 * Privy: email sign-in with a Solana embedded wallet made on first login. Wallet screens stay
 * hidden (Terrace draws the email and code steps, and signing is silent), so fans never see a pop-up.
 */
export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <PrivyProvider
      appId={process.env.NEXT_PUBLIC_PRIVY_APP_ID!}
      config={{
        loginMethods: ["email"],
        appearance: { walletChainType: "solana-only", theme: "dark", accentColor: "#7A1F3D" },
        embeddedWallets: { solana: { createOnLogin: "users-without-wallets" }, ethereum: { createOnLogin: "off" }, showWalletUIs: false },
        solana: { rpcs },
      }}
    >
      <AccountProvider>{children}</AccountProvider>
    </PrivyProvider>
  );
}
