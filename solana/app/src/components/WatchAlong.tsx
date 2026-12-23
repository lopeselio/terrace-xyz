"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { BetSheet, type BetPick } from "./BetSheet";
import { InPlay } from "./GameDay";
import { Header, shareLink } from "./Header";
import { fixtureOf, useOpenMarkets } from "./MarketCard";
import type { DetailMatch } from "./MatchDetail";
import { Room } from "./Room";
import { Badge, Crest, SectionHead } from "./ui";
import { useAccount } from "@/lib/account";
import { useLiveMatches } from "@/lib/gameday";
import { fanName } from "@/lib/names";
import { DELAYS, SITE_NAME, embedUrl, parseStream } from "@/lib/stream";
import type { MatchLite } from "@/lib/useMatches";
import "@/styles/match.css";
import "@/styles/gameday.css";
import "@/styles/watch.css";

const LIVE = new Set(["1H", "HT", "2H", "ET", "BT", "P", "LIVE"]);
const DONE = new Set(["FT", "AET", "PEN"]);

/**
 * Watch-along: a creator's stream beside the match. The score is held back by the stream's declared
 * delay so it never spoils what viewers are about to see. In-play calls close before their window
 * opens, so seeing the action late is never an edge for anyone.
 */
export function WatchAlong({ m, stream, delay, by }: { m: DetailMatch; stream: string | null; delay: number; by: string | null }) {
  const router = useRouter();
  const { status, address, send } = useAccount();
  const me = status === "ready" ? address : null;
  const live = useLiveMatches()?.get(m.id);
  const shown = useDelayed(live ?? toLite(m), delay);
  const flash = useOpenMarkets({ flash: true }).list;
  const [pick, setPick] = useState<BetPick | null>(null);
  const [copied, setCopied] = useState(false);
  const label = `${m.home.name} v ${m.away.name}`;
  const s = parseStream(stream);
  const host = by ? fanName(by) : null;

  const open = (link: string, d: number) => {
    const q = new URLSearchParams({ s: link, d: String(d) });
    if (me) q.set("by", me);
    router.replace(`/w/${m.id}?${q}`);
  };

  return (
    <>
      <Header
        title={host ? `${host}'s watch-along` : "Watch-along"}
        sub={label}
        back={`/m/${m.id}`}
        share={s ? async () => setCopied(await shareLink(label, `Watch ${label} with me on Terrace, and call it as it happens.`)) : undefined}
      />
      <div className="pad page-enter wa">
        {s ? <Player key={stream} s={s} /> : <Setup onOpen={open} />}
        <Score m={m} shown={shown} delay={s ? delay : 0} />
        {s && (
          <div className="umeta wa-note">
            {copied ? "Room link copied. Send it to your viewers." : `${SITE_NAME[s.site]} stream${delay ? ` · score held ${delay}s to match it` : ""} · results by Terrace Resolver`}
          </div>
        )}

        {live && LIVE.has(live.status) && (
          <div className="card gd-match wa-calls">
            <InPlay m={live} open={(flash ?? []).filter((x) => fixtureOf(x) === m.id)} owner={me} send={send} onPick={setPick} />
          </div>
        )}

        <div className="sec">
          <SectionHead title="Room" />
          <Room kind={0} roomId={m.id} fixtureId={m.id} matchLabel={label} />
        </div>
      </div>
      {pick && <BetSheet pick={pick} onClose={() => setPick(null)} />}
    </>
  );
}

function Player({ s }: { s: NonNullable<ReturnType<typeof parseStream>> }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => setSrc(embedUrl(s, window.location.hostname)), [s]);
  return (
    <div className="wa-player">
      {src && (
        <iframe
          src={src}
          title={`${SITE_NAME[s.site]} stream`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
        />
      )}
    </div>
  );
}

/** For the creator: paste the stream link, say how far behind it runs, get a room link to share. */
function Setup({ onOpen }: { onOpen: (link: string, delay: number) => void }) {
  const [link, setLink] = useState("");
  const [delay, setDelay] = useState<number>(30);
  const s = parseStream(link);
  return (
    <div className="card wa-setup">
      <div className="wa-k">Host a watch-along</div>
      <p className="umeta" style={{ margin: "4px 0 12px" }}>
        Paste your YouTube, Twitch or Kick stream. Your viewers watch you, call the game and chat in one place. Stream yourself, not the broadcast.
      </p>
      <label className="field">
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="youtube.com/live/…, twitch.tv/you or kick.com/you" aria-label="Stream link" />
      </label>
      {link && !s && <div className="umeta" style={{ color: "var(--red-ink)", marginTop: 6 }}>That isn&apos;t a YouTube, Twitch or Kick link.</div>}
      <div className="wa-k" style={{ marginTop: 14 }}>How far behind the live game is your stream?</div>
      <div className="mm-actions" style={{ marginTop: 8 }}>
        {DELAYS.map((d) => (
          <button key={d} className={`chip${d === delay ? " on" : ""}`} onClick={() => setDelay(d)}>{d ? `${d}s` : "Live"}</button>
        ))}
      </div>
      <button className="cta" style={{ marginTop: 16 }} disabled={!s} onClick={() => onOpen(link.trim(), delay)}>Open the room</button>
    </div>
  );
}

function Score({ m, shown, delay }: { m: DetailMatch; shown: MatchLite; delay: number }) {
  const live = LIVE.has(shown.status);
  const done = DONE.has(shown.status);
  const g = shown.goals;
  const started = (g && g.home !== null) || live || done;
  return (
    <div className="card wa-score">
      <span className="t"><Crest logo={m.home.logo} name={m.home.name} /><span className="nm">{m.home.name}</span></span>
      <span className="mid">
        {live ? <Badge tone="live">{shown.status === "HT" ? "HT" : `${shown.elapsed ?? ""}'`}</Badge> : done ? <Badge tone="settled">FT</Badge> : <Badge tone="open">Not started</Badge>}
        <span className="sc">{started ? `${g?.home ?? 0}–${g?.away ?? 0}` : "v"}</span>
        {delay > 0 && live && <span className="wa-delay">−{delay}s</span>}
      </span>
      <span className="t away"><span className="nm">{m.away.name}</span><Crest logo={m.away.logo} name={m.away.name} /></span>
    </div>
  );
}

const toLite = (m: DetailMatch): MatchLite => ({ id: m.id, kickoff: m.kickoff, status: m.status, elapsed: m.elapsed, league: m.league, home: m.home, away: m.away, goals: m.goals });

/** The newest reading that's at least `delay` seconds old: the game as the stream is showing it. */
function useDelayed(latest: MatchLite, delay: number): MatchLite {
  const seen = useRef<{ t: number; m: MatchLite }[]>([]);
  const [, tick] = useState(0);
  const sig = `${latest.status}|${latest.elapsed}|${latest.goals?.home}|${latest.goals?.away}`;
  useEffect(() => {
    const log = seen.current;
    if (log[log.length - 1]?.m !== latest) log.push({ t: Date.now(), m: latest });
    if (log.length > 60) log.splice(0, log.length - 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);
  useEffect(() => {
    if (!delay) return;
    const t = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [delay]);
  if (!delay) return latest;
  const cut = Date.now() - delay * 1000;
  const log = seen.current;
  for (let i = log.length - 1; i >= 0; i--) if (log[i].t <= cut) return log[i].m;
  return log[0]?.m ?? latest;
}
