"use client";
import { followNote } from "./signedNotes";
import { useCallback, useEffect, useState } from "react";
import { useAccount } from "./account";
import { query } from "./indexer";

/*
 * Who you follow. Signed in: stored with your account (signed note, /api/follow), so follows sync
 * across devices. Signed out: kept on this device.
 */
const KEY = "terrace.follows";
const onChain = () => true;

function readLocal(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

// One shared copy for every hook instance, so all Follow buttons agree.
let shared: Set<string> = new Set();
const announce = (next: Set<string>) => {
  shared = next;
  window.dispatchEvent(new Event("terrace-follows"));
};

export function useFollows() {
  const { status, address, sign } = useAccount();
  const [follows, setFollows] = useState<Set<string>>(shared);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setFollows(new Set(shared));
    window.addEventListener("terrace-follows", sync);
    return () => window.removeEventListener("terrace-follows", sync);
  }, []);

  useEffect(() => {
    if (!onChain() || status !== "ready" || !address) {
      announce(readLocal());
      return;
    }
    query<{ Follow: { followee: string }[] }>(
      `query F($me: String!) { Follow(where: { follower: { _eq: $me }, active: { _eq: true } }) { followee } }`,
      { me: address },
    )
      .then((d) => announce(new Set(d.Follow.map((f) => f.followee))))
      .catch(() => {});
  }, [status, address]);

  const toggle = useCallback(
    async (who: string) => {
      const id = who;
      const next = new Set(shared);
      const following = next.has(id);
      if (following) next.delete(id);
      else next.add(id);
      announce(next); // optimistic

      if (!onChain() || status !== "ready") {
        try {
          localStorage.setItem(KEY, JSON.stringify([...next]));
        } catch {}
        return;
      }
      setBusy(id);
      try {
        const at = Math.floor(Date.now() / 1000);
        const signature = await sign(followNote(address!, who, !following, at));
        const res = await fetch("/api/follow", { method: "POST", body: JSON.stringify({ address, who, on: !following, at, signature }) });
        if (!res.ok) throw new Error("follow failed");
      } catch (e) {
        const back = new Set(shared);
        if (following) back.add(id);
        else back.delete(id);
        announce(back);
        throw e;
      } finally {
        setBusy(null);
      }
    },
    [status, address, sign],
  );

  return { follows, toggle, busy };
}
