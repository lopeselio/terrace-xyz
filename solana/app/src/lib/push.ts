/*
 * Push notification settings, shared by the app and /api/push. A fan turns pushes on per device;
 * each device's subscription is stored in Azure (partition = fan, row = hash of the push endpoint).
 */
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export type PushPrefs = { results: boolean; challenges: boolean; followers: boolean; swings: boolean; deadlines: boolean };
export const DEFAULT_PREFS: PushPrefs = { results: true, challenges: true, followers: true, swings: true, deadlines: true };
export const PREF_LABELS: { key: keyof PushPrefs; label: string; sub: string }[] = [
  { key: "results", label: "Results", sub: "Your bets and 1v1s once the match is settled" },
  { key: "challenges", label: "Challenges", sub: "A mate challenges you, takes on or turns down your 1v1" },
  { key: "followers", label: "Followers", sub: "Someone follows you" },
  { key: "swings", label: "Swing alerts", sub: "A goal turns one of your bets from winning to losing, or back" },
  { key: "deadlines", label: "Pick deadlines", sub: "An hour before your league's picks lock, if you haven't picked yet" },
];

/** Row key for a device: the push endpoint is long and full of slashes, its hash isn't. */
export const deviceKey = (endpoint: string) => bytesToHex(sha256(utf8ToBytes(endpoint)));

/**
 * The exact note a fan signs to save this device's push settings; the server rebuilds and checks it.
 * Swings and deadlines only show when off, so a note signed before they existed still checks out.
 */
export const pushNote = (address: string, device: string, prefs: PushPrefs, at: number) =>
  `Terrace notifications\nfan:${address}\ndevice:${device}\nresults:${+prefs.results} challenges:${+prefs.challenges} followers:${+prefs.followers}${prefs.swings === false ? " swings:0" : ""}${prefs.deadlines === false ? " deadlines:0" : ""}\nat:${at}`;
