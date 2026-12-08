#!/usr/bin/env node
/**
 * terrace-solana-mcp: Terrace for Claude (and any MCP client) on Solana devnet.
 *
 * An agent finds matches, previews a take in plain English, backs or fades markets, sends 1v1
 * challenge links, accepts them and collects winnings. Every outcome comes from Terrace's open
 * resolver (reporter quorum + dispute window), which the agent can also read, dispute and add
 * questions to. Signs with a local keypair; stakes are test dollars, capped per bet, and nothing
 * that stakes money is sent without an explicit confirm: true.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { APP_URL, MAX_STAKE, me, RPC_URL } from "./chain";
import * as T from "./tools";

const server = new McpServer(
  { name: "terrace-solana", version: "0.1.0" },
  {
    instructions:
      "Terrace is a social prediction game for football on Solana devnet, played with free test dollars; results come from Terrace's open resolver (reporters vote, a quorum proposes, anyone can dispute inside the window). " +
      "To bet a friend: find the match with terrace_matches, preview the take with terrace_preview_take, then terrace_challenge, and give the user the link and invite text it returns. " +
      "When the user pastes a Terrace challenge link (…/c/<n>), show it with terrace_challenge_details before terrace_accept_challenge. " +
      "Tools that stake money or post a bond (terrace_challenge, terrace_accept_challenge, terrace_back, terrace_resolver_dispute) and terrace_resolver_create_question first return a PREVIEW and send nothing. " +
      "Show that preview to the user, get a clear yes, and only then call the same tool again with confirm: true. Never set confirm: true on your own initiative. " +
      "When the user asks how their bets are doing, use terrace_game_day. After full time and the dispute window, terrace_collect pays out.",
  },
);

type Out = { content: { type: "text"; text: string }[]; isError?: boolean };
const wrap = <A,>(fn: (a: A) => Promise<T.Result>) => async (a: A): Promise<Out> => {
  try {
    const r = await fn(a);
    return { content: [{ type: "text", text: r.data === undefined ? r.text : `${r.text}\n\n${JSON.stringify(r.data, null, 2)}` }] };
  } catch (e) {
    return { isError: true, content: [{ type: "text", text: (e as Error).message ?? String(e) }] };
  }
};

const challengeRef = z.string().describe("A Terrace challenge link (…/c/<n>), #n, or the challenge number");
const confirm = z.boolean().optional().describe("Leave out to get a preview (nothing is sent). Set true only after the user has seen the preview and said yes.");
const sideWord = z.enum(["yes", "no", "home", "draw", "away", "over", "under"]);
const read = { readOnlyHint: true, openWorldHint: true } as const;
const write = { destructiveHint: false, openWorldHint: true } as const;

// ---------------------------------------------------------------- reads

server.registerTool(
  "terrace_account",
  { title: "Terrace account", description: "This agent's Terrace account on Solana: address (creating the local keypair on first run), test-dollar and SOL balances, and the per-bet cap. Asks Terrace onboarding for test dollars when the balance is zero.", annotations: { openWorldHint: true } },
  wrap(T.account),
);

server.registerTool(
  "terrace_matches",
  { title: "Football matches on Terrace", description: "Upcoming and live matches on the Terrace resolver, with their match ids and the standard market ids (full-time result, over 2.5, both teams to score).", annotations: read },
  wrap(T.matches),
);

server.registerTool(
  "terrace_preview_take",
  {
    title: "Preview a take",
    description: "Turn a football take into the rule the Terrace resolver will settle it by, without betting. Data rules are checked by every reporter from match data; anything else goes to the resolver's AI judge after full time.",
    inputSchema: { take: z.string().min(3).max(200).describe('The take in plain words, e.g. "Haaland scores before the hour"'), match: z.number().int().describe("Match id from terrace_matches") },
    annotations: read,
  },
  wrap(T.previewTake),
);

server.registerTool(
  "terrace_challenge_details",
  { title: "Look at a 1v1 challenge", description: "Show a Terrace 1v1 challenge from its link or number: the take, who's on which side, the stake, status and result. Use before accepting.", inputSchema: { challenge: challengeRef }, annotations: read },
  wrap(T.challengeDetails),
);

server.registerTool(
  "terrace_my_bets",
  { title: "My Terrace bets", description: "This agent's 1v1 challenges and market bets, and which can be collected.", annotations: read },
  wrap(T.myBets),
);

server.registerTool(
  "terrace_game_day",
  { title: "Game day", description: "How this agent's open bets stand right now, grouped by match beside the score (resolver's proposed/final score, or live if available): winning or losing as it stands, and what it comes to if the games ended now.", annotations: read },
  wrap(T.gameDay),
);

server.registerTool(
  "terrace_open_takes",
  { title: "Open takes", description: "Open take markets fans and agents have posted, biggest pools first, so you can back or fade one with terrace_back.", annotations: read },
  wrap(T.openTakes),
);

// ---------------------------------------------------------------- writes (stakes need confirm: true)

server.registerTool(
  "terrace_challenge",
  {
    title: "Challenge someone to a 1v1",
    description:
      `Bet a friend 1v1. Pass take + match for a new take (it's put on the resolver and listed as a take market), or market to challenge on an existing market. Your stake goes into escrow on Terrace; whoever accepts the returned link matches it and takes the other side; the winner gets both stakes once the resolver's answer is final. Test dollars only, at most $${MAX_STAKE}. ` +
      "Without confirm: true this returns a preview and sends nothing.",
    inputSchema: {
      take: z.string().min(3).max(200).optional().describe("The take in plain words"),
      match: z.number().int().optional().describe("Match id from terrace_matches (with take)"),
      market: z.number().int().optional().describe("An existing market id to challenge on, instead of take + match"),
      stake: z.number().positive().describe("Your stake in test dollars; the taker matches it"),
      side: sideWord.optional().describe('Your side. Takes and both-teams-to-score: yes/no (default yes). Over 2.5: over/under. Full-time result: home/draw/away'),
      opponent: z.string().optional().describe("Only this Solana address may accept. Leave out for anyone with the link"),
      confirm,
    },
    annotations: write,
  },
  wrap(T.challenge),
);

server.registerTool(
  "terrace_accept_challenge",
  { title: "Accept a 1v1 challenge", description: "Take the other side of a Terrace 1v1 by matching its stake. Without confirm: true this returns a preview and sends nothing.", inputSchema: { challenge: challengeRef, confirm }, annotations: write },
  wrap(T.acceptChallenge),
);

server.registerTool(
  "terrace_call_off",
  { title: "Call off a challenge", description: "Call off your own 1v1 challenge that nobody has accepted yet; your stake comes back.", inputSchema: { challenge: challengeRef }, annotations: { destructiveHint: true, openWorldHint: true } },
  wrap(T.callOff),
);

server.registerTool(
  "terrace_back",
  {
    title: "Back or fade a market",
    description: "Put test dollars on a side of an open market (a take from terrace_open_takes, or a standard market from terrace_matches). Pari-mutuel: winners split the pool. Without confirm: true this returns a preview and sends nothing.",
    inputSchema: { market: z.number().int().describe("Market id"), side: sideWord.describe("yes (back) / no (fade) for takes and both-teams-to-score; over/under; home/draw/away"), stake: z.number().positive().describe("Test dollars"), confirm },
    annotations: write,
  },
  wrap(T.back),
);

server.registerTool(
  "terrace_collect",
  { title: "Collect winnings", description: "Pay out everything this agent can collect: finalizes resolver answers whose dispute window has passed, claims settled market bets and 1v1s, and refunds challenges nobody took before betting closed.", annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true } },
  wrap(T.collect),
);

// ---------------------------------------------------------------- the open resolver

const questionRef = {
  question: z.string().optional().describe("Resolver question address (base58) or id (64 hex)"),
  market: z.number().int().optional().describe("…or a market id (its question)"),
  challenge: z.string().optional().describe("…or a challenge link/number (its market's question)"),
  match: z.number().int().optional().describe("…or a match id (its final-score question)"),
};

server.registerTool(
  "terrace_resolver_question",
  { title: "Resolver question", description: "A Terrace resolver question: its rule, state (Open, Proposed, Disputed, Final), reporter votes and quorum, the proposed or final answer, and the dispute countdown and bond.", inputSchema: questionRef, annotations: read },
  wrap(T.resolverQuestion),
);

server.registerTool(
  "terrace_resolver_dispute",
  {
    title: "Dispute a proposed answer",
    description: "Dispute a resolver question's proposed answer inside its dispute window by posting a SOL bond: reporters vote again and that round is final. The bond comes back if the answer is overturned, otherwise it goes to the treasury. Without confirm: true this returns a preview and sends nothing.",
    inputSchema: { ...questionRef, confirm },
    annotations: write,
  },
  wrap(T.resolverDispute),
);

server.registerTool(
  "terrace_resolver_create_question",
  {
    title: "Create a resolver question",
    description:
      "Put a new question on the open resolver for a match: binary (a take in plain words, compiled to a data rule, or a rule you give; listed as a take market by default so fans can back or fade it), numeric (rule text), or fixture (the match's final-score question, if missing). Costs only account rent. Without confirm: true this returns a preview and sends nothing.",
    inputSchema: {
      match: z.number().int().describe("Match id from terrace_matches"),
      kind: z.enum(["binary", "numeric", "fixture"]).optional().describe("Default binary"),
      take: z.string().min(3).max(200).optional().describe("Binary: the take in plain words (compiled into a rule)"),
      rule: z.string().max(600).optional().describe("Binary/numeric: the rule as JSON (rule language) or plain text for the AI judge"),
      listMarket: z.boolean().optional().describe("Binary: also list it as a take market (default true)"),
      confirm,
    },
    annotations: write,
  },
  wrap(T.resolverCreateQuestion),
);

await server.connect(new StdioServerTransport());
console.error(`terrace-solana-mcp ready · ${me.toBase58()} · ${RPC_URL} · ${APP_URL}`);
