import { NextResponse } from "next/server";

export const runtime = "nodejs";

/**
 * JSON-RPC pass-through, so the RPC key lives only in server env (SOLANA_RPC_URL,
 * SOLANA_MAINNET_RPC_URL) and never in the browser bundle.
 *   POST /api/rpc                devnet
 *   POST /api/rpc?net=mainnet    mainnet (Jupiter / World reads)
 */
const DEVNET = () => process.env.SOLANA_RPC_URL || "https://api.devnet.solana.com";
const MAINNET = () => process.env.SOLANA_MAINNET_RPC_URL || process.env.WORLD_RPC_URL || "https://api.mainnet-beta.solana.com";
const MAX_BODY = 64 * 1024;

export async function POST(req: Request) {
  const body = await req.text();
  if (body.length > MAX_BODY) return NextResponse.json({ error: "request too large" }, { status: 413 });
  const url = new URL(req.url).searchParams.get("net") === "mainnet" ? MAINNET() : DEVNET();
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, cache: "no-store" });
  return new NextResponse(await r.text(), { status: r.status, headers: { "content-type": "application/json" } });
}
