import { Connection, PublicKey } from "@solana/web3.js";

/** Program ids, mint and RPC for Solana devnet. Ids default to the keys in solana/Anchor.toml. */
export const TERRACE_PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_TERRACE_PROGRAM_ID || "G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7");
export const RESOLVER_PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_RESOLVER_PROGRAM_ID || "Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja");
/** tUSD mint. Empty until the game is initialised; read from GameConfig as a fallback. */
export const USD_MINT_ENV = process.env.NEXT_PUBLIC_USD_MINT || "";
/** Key-free public endpoint: used for websocket subscriptions and as the server fallback. */
export const PUBLIC_RPC_URL = "https://api.devnet.solana.com";
const SITE = process.env.NEXT_PUBLIC_SITE_URL || "https://solana.terrace.social";
/** Browser RPC goes through /api/rpc so the RPC key stays in server env. */
export const browserRpcUrl = (net: "devnet" | "mainnet" = "devnet") =>
  `${typeof window === "undefined" ? SITE : window.location.origin}/api/rpc${net === "mainnet" ? "?net=mainnet" : ""}`;
export const RPC_URL = PUBLIC_RPC_URL;
export const CLUSTER = "devnet" as const;

let conn: Connection | null = null;
/** Shared connection. Server: SOLANA_RPC_URL. Browser: /api/rpc (same RPC, key kept server side). */
export function connection() {
  if (!conn) {
    conn = typeof window === "undefined"
      ? new Connection(process.env.SOLANA_RPC_URL || PUBLIC_RPC_URL, { commitment: "confirmed" })
      : new Connection(browserRpcUrl(), { commitment: "confirmed", wsEndpoint: PUBLIC_RPC_URL.replace(/^http/, "ws") });
  }
  return conn;
}

export const explorer = (sig: string, kind: "tx" | "address" = "tx") => `https://explorer.solana.com/${kind}/${sig}?cluster=${CLUSTER}`;
