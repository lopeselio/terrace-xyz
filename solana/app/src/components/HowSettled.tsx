"use client";

import { useEffect, useState } from "react";
import type { Settled } from "@/app/api/settled/route";
import { Icon, type IconName } from "./Icon";

/**
 * "How was this settled?" under a finished bet: the score or ruling, who checked it, and that anyone
 * could challenge it. Plain football words; the on-chain record is one small link at the end.
 */
export function HowSettled({ address, home, away }: { address?: string; home?: string; away?: string }) {
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<Settled | null | "error">(null);

  useEffect(() => {
    if (!open || s || !address) return;
    fetch(`/api/settled?q=${encodeURIComponent(address)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setS, () => setS("error"));
  }, [open, s, address]);

  if (!address) return null;
  return (
    <div className="how-settled">
      <button type="button" className="textbtn how-settled-toggle" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="whistle" size={13} /> {open ? "Hide" : "How was this settled?"}
      </button>
      {open && (
        <div className="how-settled-body" aria-live="polite">
          {s === null && <p className="how-muted">One moment…</p>}
          {s === "error" && <p className="how-muted">Couldn&apos;t load this right now. Try again in a minute.</p>}
          {s && s !== "error" && <Facts s={s} home={home} away={away} />}
        </div>
      )}
    </div>
  );
}

function Facts({ s, home, away }: { s: Settled; home?: string; away?: string }) {
  if (!s.settled) return <p className="how-muted">Not settled yet. The result is checked after full time.</p>;
  const lines: { icon: IconName; text: string }[] = [];

  if (s.calledOff) lines.push({ icon: "calendar", text: "The match was called off, so everyone got their stake back." });
  else if (s.how === "score" && s.score)
    lines.push({ icon: "ball", text: home && away ? `Final score ${home} ${s.score.home}–${s.score.away} ${away}, from the official match data.` : `Final score ${s.score.home}–${s.score.away}, from the official match data.` });
  else if (s.how === "rule") lines.push({ icon: "list", text: `Checked against the official match stats: ${s.verdict === "yes" ? "it happened" : "it didn't happen"}.` });
  else lines.push({ icon: "whistle", text: `Our AI referee read what happened in the match and ruled ${s.verdict === "yes" ? "Yes" : "No"}.` });

  if (s.chainlink) lines.push({ icon: "shield", text: "Confirmed by Chainlink, an independent data network, as well as by Terrace." });
  else if (s.checks >= 2) lines.push({ icon: "shield", text: `${s.checks === 2 ? "Two" : s.checks} separate checks came to the same result.` });
  else lines.push({ icon: "shield", text: "Checked by Terrace." });

  lines.push(
    s.challenged
      ? { icon: "users", text: "Someone challenged it. A second round of checks agreed, so the result stands." }
      : { icon: "hourglass", text: `Anyone could challenge the result for ${s.challengeMinutes} minutes. Nobody did.` },
  );

  if (s.settledAt) {
    const at = new Date(s.settledAt * 1000).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    lines.push({ icon: "check", text: `Settled ${at}.` });
  }

  return (
    <>
      <ul className="how-list">
        {lines.map((l) => (
          <li key={l.text}>
            <Icon name={l.icon} size={14} /> <span>{l.text}</span>
          </li>
        ))}
      </ul>
      <a className="how-proof" href={`https://explorer.solana.com/address/${s.question}?cluster=devnet`} target="_blank" rel="noreferrer">
        See the public record
      </a>
    </>
  );
}
