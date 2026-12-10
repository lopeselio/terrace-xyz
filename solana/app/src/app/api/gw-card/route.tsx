import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { gwRecap } from "@/lib/server/gwRecap";
import { font } from "@/lib/server/og";
import { isPubkey } from "@/lib/jupiter";

/*
 * A fan's gameweek in a league, the link preview for /l/<id>?gw=<n>&fan=<address>: points in big type,
 * where they finished and moved in the table, their head-to-head, and their best calls.
 */
const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return `${n}${s[(v - 20) % 10] ?? s[v] ?? s[0]}`;
};
const PTS = { 3: { fg: "#4ade80", bg: "#052e16" }, 1: { fg: "#fbbf24", bg: "#2a1605" }, 0: { fg: "#9ca3af", bg: "#1a1a1a" } } as const;

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const league = Number(q.get("league") ?? NaN), gw = Number(q.get("gw")), fan = q.get("fan") ?? "";
  // League ids start at 0.
  if (!Number.isInteger(league) || league < 0 || !(gw > 0) || !isPubkey(fan)) return new Response("league, gw and fan required", { status: 400 });
  const [r, cond, body] = await Promise.all([gwRecap(league, gw, fan), font("Barlow Condensed", 800), font("Barlow", 600)]);
  if (!r) return new Response("not in this league", { status: 404 });
  const fonts = [
    ...(cond ? [{ name: "Cond", data: cond, weight: 800 as const }] : []),
    ...(body ? [{ name: "Barlow", data: body, weight: 600 as const }] : []),
  ];
  const logo = `data:image/png;base64,${(await readFile(join(process.cwd(), "public/icons/icon-512.png"))).toString("base64")}`;
  const up = r.seasonMove >= 0;
  const move = r.seasonMove > 0 ? `Up ${r.seasonMove} to ${ordinal(r.seasonRank)}` : r.seasonMove < 0 ? `Down ${-r.seasonMove} to ${ordinal(r.seasonRank)}` : `Still ${ordinal(r.seasonRank)}`;
  const h = r.h2h;
  const h2hLine = h ? (h.me > h.them ? `Beat ${h.opponent}` : h.me < h.them ? `Lost to ${h.opponent}` : `Drew with ${h.opponent}`) : null;
  const calls = r.calls.slice(0, h ? 3 : 4);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", background: "#0a0a0a", color: "#f9fafb", padding: "56px 64px", fontFamily: "Barlow", position: "relative", gap: 48 }}>
        <div style={{ position: "absolute", inset: 0, display: "flex", background: `radial-gradient(ellipse 55% 75% at 20% 60%, ${up ? "rgba(34,197,94,0.22)" : "rgba(239,68,68,0.2)"}, transparent 70%)` }} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: 480 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logo} width={64} height={64} alt="" />
            <div style={{ fontFamily: "Cond", fontSize: 40, fontWeight: 800, letterSpacing: 1, display: "flex" }}>TERRACE</div>
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <span style={{ fontSize: 26, color: "#9ca3af", whiteSpace: "nowrap", overflow: "hidden" }}>{r.fan} · {r.league}</span>
            <span style={{ fontSize: 26, color: "#9ca3af" }}>Gameweek {r.gw}{r.final ? "" : " · as it stands"}</span>
            <span style={{ fontFamily: "Cond", fontSize: 132, fontWeight: 800, lineHeight: 0.95, letterSpacing: -1, marginTop: 10 }}>{r.points} PTS</span>
            <span style={{ fontSize: 26, color: "#d1d5db", marginTop: 8 }}>
              {r.exact} exact · {r.results} right result{r.results === 1 ? "" : "s"}
            </span>
            <span style={{ fontSize: 26, color: "#d1d5db" }}>{ordinal(r.gwRank)} of {r.of} this week</span>
            <span style={{ fontFamily: "Cond", fontSize: 50, fontWeight: 800, color: r.seasonMove > 0 ? "#22c55e" : r.seasonMove < 0 ? "#f87171" : "#d1d5db", marginTop: 8 }}>{move} in the table</span>
          </div>
          <span style={{ fontSize: 22, color: "#6b7280" }}>solana.terrace.social</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 14, flex: 1 }}>
          {h && (
            <div style={{ display: "flex", alignItems: "center", background: "#111", border: "1.5px solid #262626", borderRadius: 20, padding: "16px 20px", gap: 14 }}>
              <span style={{ fontSize: 15, fontWeight: 800, color: "#9ca3af", background: "#1a1a1a", borderRadius: 8, padding: "3px 8px" }}>HEAD-TO-HEAD</span>
              <span style={{ fontSize: 24, fontWeight: 600, flex: 1, whiteSpace: "nowrap", overflow: "hidden" }}>{h2hLine}</span>
              <span style={{ fontFamily: "Cond", fontSize: 34, fontWeight: 800, color: h.me >= h.them ? "#22c55e" : "#f87171" }}>{h.me}–{h.them}</span>
            </div>
          )}
          {calls.map((c, i) => {
            const t = PTS[(c.pts as 0 | 1 | 3)] ?? PTS[0];
            return (
              <div key={i} style={{ display: "flex", flexDirection: "column", background: "#111", border: "1.5px solid #262626", borderRadius: 20, padding: "14px 20px", boxShadow: `inset 5px 0 0 ${t.fg}` }}>
                <span style={{ fontSize: 23, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden" }}>{c.home} {c.score} {c.away}</span>
                <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 6 }}>
                  <span style={{ fontSize: 19, color: "#9ca3af", flex: 1 }}>Picked {c.pick}</span>
                  <span style={{ fontSize: 15, fontWeight: 800, color: t.fg, background: t.bg, borderRadius: 8, padding: "3px 9px" }}>{c.pts === 3 ? "EXACT" : c.pts ? "RESULT" : "MISSED"}</span>
                  <span style={{ fontFamily: "Cond", fontSize: 30, fontWeight: 800, color: t.fg }}>+{c.pts}</span>
                </div>
              </div>
            );
          })}
          {calls.length === 0 && <span style={{ fontSize: 28, color: "#9ca3af" }}>Picks land as the matches kick off.</span>}
        </div>
      </div>
    ),
    { width: 1200, height: 630, fonts, headers: { "Cache-Control": `public, s-maxage=${r.final ? 3600 : 60}, stale-while-revalidate=300` } },
  );
}
