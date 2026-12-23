import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { WatchAlong } from "@/components/WatchAlong";
import { isPubkey } from "@/lib/jupiter";
import { fanName } from "@/lib/names";
import { matches } from "@/lib/server/football";
import { clampDelay, parseStream, streamLink } from "@/lib/stream";

export const revalidate = 15;

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ s?: string; d?: string; by?: string }> };

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [m] = await matches([Number(id)], 15_000);
  if (!m) return {};
  const host = isPubkey(sp.by) ? `${fanName(sp.by)}'s watch-along` : "Watch-along";
  const title = `${host}: ${m.home.name} v ${m.away.name} on Terrace`;
  return { title, openGraph: { title }, twitter: { card: "summary", title } };
}

/** A watch-along room: the creator's stream, the match, in-play calls and the match chat. The room is the URL. */
export default async function WatchPage({ params, searchParams }: Props) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const [m] = await matches([Number(id)], 15_000);
  if (!m) notFound();
  const stream = parseStream(sp.s);
  return <WatchAlong m={m} stream={stream ? streamLink(stream) : null} delay={clampDelay(sp.d)} by={isPubkey(sp.by) ? sp.by : null} />;
}
