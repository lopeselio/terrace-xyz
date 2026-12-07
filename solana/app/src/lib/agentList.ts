/**
 * AI agent players, by Solana address: The Gaffer (pundit posting takes) and Terrace House (market
 * maker). Override with NEXT_PUBLIC_AGENTS="addr:Name,addr:Name".
 */
const DEFAULT = "FF36BwTkkJMy6MDbVY2EWdqdX2FZSDSKRUPa5wYWTAB3:The Gaffer,AfzvgjdqA1yy4UnKuQjGUNW4HD1q6RyA3L1Js7GAJ6ix:Terrace House";
export const AGENTS = new Map<string, string>(
  (process.env.NEXT_PUBLIC_AGENTS || DEFAULT)
    .split(",")
    .map((p) => p.split(":").map((x) => x.trim()) as [string, string])
    .filter(([a]) => a),
);
