import type { Metadata } from "next";
import { LeagueView } from "@/components/LeagueView";
import { isPubkey } from "@/lib/jupiter";
import { fanName } from "@/lib/names";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ code?: string; new?: string; gw?: string; fan?: string }> };

/** A shared gameweek (?gw=&fan=) unfurls as that fan's gameweek card. */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { id } = await params;
  const { gw, fan } = await searchParams;
  if (!Number(gw) || !isPubkey(fan)) return {};
  const title = `${fanName(fan)}'s gameweek ${Number(gw)} on Terrace`;
  const images = [{ url: `/api/gw-card?league=${Number(id)}&gw=${Number(gw)}&fan=${fan}`, width: 1200, height: 630 }];
  return { title, openGraph: { title, images }, twitter: { card: "summary_large_image", title, images } };
}

export default async function LeaguePage({ params, searchParams }: Props) {
  const { id } = await params;
  const { code, new: fresh } = await searchParams;
  return <LeagueView leagueId={Number(id)} code={code ?? ""} fresh={fresh === "1"} />;
}
