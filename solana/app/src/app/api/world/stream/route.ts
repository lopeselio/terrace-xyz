import { WORLD_WS, worldKey } from "@/lib/server/worldTrade";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const TICKER = /^[A-Z0-9-]{3,80}$/;

/**
 * Live World prices as Server-Sent Events. Browsers can't put the API key on a WebSocket, so the
 * server holds the socket and relays each `world_prices` tick:
 *   GET /api/world/stream?tickers=A,B,C   →   data: {"t":"A","yes":0.375,"bid":0.367,"ask":0.382}
 * EventSource reconnects by itself when the function's time runs out.
 */
export async function GET(req: Request) {
  const tickers = [...new Set((new URL(req.url).searchParams.get("tickers") ?? "").split(",").filter((t) => TICKER.test(t)))].slice(0, 30);
  const key = worldKey();
  if (!tickers.length || !key) return new Response("no tickers or no World key", { status: 400 });

  const enc = new TextEncoder();
  let ws: WebSocket | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (ping) clearInterval(ping);
    try {
      ws?.close();
    } catch {}
  };

  const body = new ReadableStream<Uint8Array>({
    start(ctl) {
      const send = (s: string) => {
        try {
          ctl.enqueue(enc.encode(s));
        } catch {
          stop();
        }
      };
      send("retry: 3000\n\n");
      // Node's WebSocket (undici) takes headers in its second argument.
      ws = new WebSocket(WORLD_WS, { headers: { "x-api-key": key } } as unknown as string[]);
      ws.onopen = () => ws?.send(JSON.stringify({ type: "subscribe", channel: "world_prices", tickers }));
      ws.onmessage = (e) => {
        try {
          const m = JSON.parse(String(e.data)) as { channel?: string; market_ticker?: string; yes_bid?: string | null; yes_ask?: string | null; percentage?: number };
          if (m.channel !== "world_prices" || !m.market_ticker) return;
          const bid = m.yes_bid == null ? null : Number(m.yes_bid);
          const ask = m.yes_ask == null ? null : Number(m.yes_ask);
          const yes = typeof m.percentage === "number" ? m.percentage : bid != null && ask != null ? (bid + ask) / 2 : (bid ?? ask);
          send(`data: ${JSON.stringify({ t: m.market_ticker, yes, bid, ask })}\n\n`);
        } catch {}
      };
      ws.onclose = () => {
        stop();
        try {
          ctl.close();
        } catch {}
      };
      ws.onerror = () => ws?.close();
      ping = setInterval(() => send(": keep-alive\n\n"), 20_000);
      req.signal.addEventListener("abort", stop);
    },
    cancel: stop,
  });

  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive" } });
}
