import { Connection, PublicKey } from "@solana/web3.js";

/** Program ids, mint and RPC for Solana devnet. Ids default to the keys in solana/Anchor.toml. */
export const TERRACE_PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_TERRACE_PROGRAM_ID || "G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7");
export const RESOLVER_PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_RESOLVER_PROGRAM_ID || "Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja");
/** tUSD mint. Empty until the game is initialised; read from GameConfig as a fallback. */
export const USD_MINT_ENV = process.env.NEXT_PUBLIC_USD_MINT || "";
export const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || "https://api.devnet.solana.com";
export const CLUSTER = "devnet" as const;

let conn: Connection | null = null;
/** Shared connection (browser and server). Servers may set SOLANA_RPC_URL (e.g. Helius) to keep the public RPC for fans. */
export function connection() {
  if (!conn) {
    const url = typeof window === "undefined" ? process.env.SOLANA_RPC_URL || RPC_URL : RPC_URL;
    conn = new Connection(url, { commitment: "confirmed" });
  }
  return conn;
}

export const explorer = (sig: string, kind: "tx" | "address" = "tx") => `https://explorer.solana.com/${kind}/${sig}?cluster=${CLUSTER}`;
