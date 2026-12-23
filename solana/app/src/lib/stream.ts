/*
 * Watch-along streams: a creator's own YouTube, Twitch or Kick stream, embedded beside the match.
 * Terrace never hosts or relays video; anything that isn't one of these three is refused.
 */
export type Stream = { site: "youtube" | "twitch" | "kick"; id: string };

const SLUG = /^[A-Za-z0-9_-]{2,40}$/;

export function parseStream(raw?: string | null): Stream | null {
  if (!raw) return null;
  let u: URL;
  try {
    u = new URL(/^https?:\/\//.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.)/, "");
  const parts = u.pathname.split("/").filter(Boolean);
  if (host === "youtu.be") return SLUG.test(parts[0] ?? "") ? { site: "youtube", id: parts[0] } : null;
  if (host === "youtube.com") {
    const id = u.searchParams.get("v") ?? (["live", "embed", "shorts"].includes(parts[0]) ? parts[1] : undefined);
    return id && SLUG.test(id) ? { site: "youtube", id } : null;
  }
  if (host === "twitch.tv") return SLUG.test(parts[0] ?? "") ? { site: "twitch", id: parts[0].toLowerCase() } : null;
  if (host === "kick.com") return SLUG.test(parts[0] ?? "") ? { site: "kick", id: parts[0].toLowerCase() } : null;
  return null;
}

/** The player URL. Twitch only plays inside the page hostnames it's told about. */
export function embedUrl(s: Stream, hostname: string): string {
  if (s.site === "youtube") return `https://www.youtube.com/embed/${s.id}?autoplay=1&playsinline=1`;
  if (s.site === "twitch") return `https://player.twitch.tv/?channel=${s.id}&parent=${hostname}&autoplay=true`;
  return `https://player.kick.com/${s.id}?autoplay=true`;
}

/** Back to a canonical link, for the room URL. */
export function streamLink(s: Stream): string {
  if (s.site === "youtube") return `https://youtu.be/${s.id}`;
  if (s.site === "twitch") return `https://twitch.tv/${s.id}`;
  return `https://kick.com/${s.id}`;
}

export const SITE_NAME: Record<Stream["site"], string> = { youtube: "YouTube", twitch: "Twitch", kick: "Kick" };

/** Stream delays a creator can declare, in seconds. */
export const DELAYS = [0, 15, 30, 45, 60, 90] as const;
export const clampDelay = (d: unknown) => {
  const n = Math.round(Number(d) || 0);
  return Math.max(0, Math.min(120, n));
};
