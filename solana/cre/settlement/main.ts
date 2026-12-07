/**
 * Terrace settlement on Solana (Chainlink CRE)
 *
 * One reporter of the Terrace Resolver. Every 5 minutes:
 *   1. Read the resolver config and every fixture Question that is Open or Disputed (Solana read
 *      capability, getProgramAccounts with memcmp filters), plus any fixture ids listed in config.
 *   2. Keep the ones due (not_before passed) that this workflow hasn't voted on this round.
 *   3. Fetch their results from API-Football; every node fetches on its own and the DON must agree
 *      on an identical answer.
 *   4. Write one report per finished (or called-off) match through the Keystone Forwarder, which
 *      CPIs the resolver's on_report with borsh(CreVote { outcome }). The forwarder's per-receiver
 *      PDA is a registered reporter, so this vote counts like any other reporter's.
 *
 * Dry run:  cre workflow simulate settlement --target staging-settings --non-interactive --trigger-index 0
 * On chain: add --broadcast (the CRE_SOLANA_PRIVATE_KEY transmitter pays the fee)
 */
import {
  bytesToBase64,
  consensusIdenticalAggregation,
  cre,
  json,
  ok,
  Runner,
  SolanaClient,
  solanaAccountMeta,
  solanaAddressToBytes,
  type HTTPSendRequester,
  type Runtime,
} from "@chainlink/cre-sdk";
import { getBase58Decoder } from "@solana/codecs-strings";
import { z } from "zod";
import {
  ACCOUNT_QUESTION_DISCRIMINATOR,
  decodeQuestionAccount,
  decodeResolverConfigAccount,
  TerraceResolver,
  type Question,
} from "./contracts/solana/ts/generated";
import recorded from "./recorded.json";
import {
  configPda,
  describeOutcome,
  fixtureQuestionPda,
  forwarderAuthorityPda,
  KIND_FIXTURE,
  outcomes,
  QUESTION_OFFSETS,
  STATE,
  STATE_NAMES,
  summarize,
  type ApiFixture,
} from "./resolver";

const configSchema = z.object({
  schedule: z.string(), // "0 */5 * * * *"
  chainSelector: z.string(), // Solana Devnet: "16423721717087811551"
  resolverProgramId: z.string(),
  forwarderProgramId: z.string(), // mock forwarder for simulate, Keystone Forwarder when deployed
  forwarderState: z.string(),
  /** "api": API-Football over HTTP with consensus. "recorded": the bundled recorded.json (API down or quota spent). */
  resultsSource: z.enum(["api", "recorded"]),
  resultsApiBaseUrl: z.string(),
  /** Fixture ids to check besides the ones discovered on chain. */
  fixtureIds: z.array(z.number()),
  /** Before the program is deployed (no resolver config on chain): vote for listed fixture ids anyway, to dry-run the write path. */
  assumeOpen: z.boolean(),
  /** Used when the resolver config account can't be read (program not deployed). */
  treasuryFallback: z.string(),
  maxFixturesPerRun: z.number(),
  idsPerRequest: z.number(), // ?ids= responses are ~40 KB a match; CRE caps a response at 250 KB
  maxWritesPerRun: z.number(),
  computeUnitLimit: z.number(),
});
type Config = z.infer<typeof configSchema>;

const b58 = getBase58Decoder();
const toB58 = (bytes: Uint8Array) => b58.decode(bytes);
const DEFAULT_PUBKEY = "11111111111111111111111111111111";
const TX_STATUS = ["FATAL", "ABORTED", "SUCCESS"];
const RECEIVER_STATUS = ["SUCCESS", "REVERTED"];

type Candidate = { fixtureId: bigint; address: string; question?: Question };

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

function readAccount(runtime: Runtime<Config>, client: SolanaClient, address: Uint8Array): Uint8Array | null {
  const reply = client
    .getAccountInfoWithOpts(runtime, {
      account: bytesToBase64(address),
      opts: { encoding: "ENCODING_TYPE_BASE64", commitment: "COMMITMENT_TYPE_CONFIRMED" },
    })
    .result();
  const body = reply.value?.data?.body;
  return body?.case === "raw" ? body.value : null;
}

/** Fixture questions in one state, filtered on chain by discriminator, kind and state. */
function questionsInState(runtime: Runtime<Config>, client: SolanaClient, resolver: Uint8Array, state: number): Candidate[] {
  const reply = client
    .getProgramAccounts(runtime, {
      program: bytesToBase64(resolver),
      opts: {
        encoding: "ENCODING_TYPE_BASE64",
        commitment: "COMMITMENT_TYPE_CONFIRMED",
        filters: [
          { memcmp: { offset: "0", bytes: bytesToBase64(ACCOUNT_QUESTION_DISCRIMINATOR) } },
          { memcmp: { offset: String(QUESTION_OFFSETS.KIND), bytes: bytesToBase64(Uint8Array.of(KIND_FIXTURE)) } },
          { memcmp: { offset: String(QUESTION_OFFSETS.STATE), bytes: bytesToBase64(Uint8Array.of(state)) } },
        ],
      },
    })
    .result();
  const found: Candidate[] = [];
  for (const keyed of reply.value) {
    const body = keyed.account?.data?.body;
    if (body?.case !== "raw") continue;
    const question = decodeQuestionAccount(body.value);
    found.push({ fixtureId: question.fixtureId, address: toB58(keyed.pubkey), question });
  }
  return found;
}

/** Questions for fixture ids listed in config (one batched read). */
function listedQuestions(runtime: Runtime<Config>, client: SolanaClient, resolver: Uint8Array): Candidate[] {
  const ids = runtime.config.fixtureIds.map(BigInt);
  if (ids.length === 0) return [];
  const addresses = ids.map((id) => fixtureQuestionPda(id, resolver));
  const reply = client
    .getMultipleAccountsWithOpts(runtime, {
      accounts: addresses.map(bytesToBase64),
      opts: { encoding: "ENCODING_TYPE_BASE64", commitment: "COMMITMENT_TYPE_CONFIRMED" },
    })
    .result();
  return ids.map((fixtureId, i) => {
    const body = reply.value[i]?.account?.data?.body;
    const question = body?.case === "raw" ? decodeQuestionAccount(body.value) : undefined;
    return { fixtureId, address: toB58(addresses[i]), question };
  });
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

/** Runs on each node: one request, reduced to a sorted summary string so consensus is exact. */
const fetchResults = (send: HTTPSendRequester, url: string, apiKey: string): string => {
  const res = send.sendRequest({ url, method: "GET", multiHeaders: { "x-apisports-key": { values: [apiKey] } } }).result();
  if (!ok(res)) throw new Error(`football API returned ${res.statusCode}`);
  const body = json(res) as { errors?: unknown; response?: ApiFixture[] };
  const errors = body.errors && (Array.isArray(body.errors) ? body.errors.length : Object.keys(body.errors).length);
  if (errors) throw new Error(`football API error: ${JSON.stringify(body.errors)}`);
  return summarize(body.response ?? []);
};

function results(runtime: Runtime<Config>, fixtureIds: bigint[]): string {
  const cfg = runtime.config;
  if (cfg.resultsSource === "recorded") {
    const wanted = new Set(fixtureIds.map(String));
    runtime.log(`results: recorded API-Football response (${recorded.source})`);
    return summarize((recorded.response as ApiFixture[]).filter((f) => wanted.has(String(f.fixture.id))));
  }
  const apiKey = runtime.getSecret({ id: "RESULTS_API_KEY" }).result().value;
  const http = new cre.capabilities.HTTPClient();
  const per = Math.max(1, Math.min(cfg.idsPerRequest, 20));
  const parts: string[] = [];
  for (let i = 0; i < fixtureIds.length; i += per) {
    const url = `${cfg.resultsApiBaseUrl}/fixtures?ids=${fixtureIds.slice(i, i + per).join("-")}`;
    const part = http.sendRequest(runtime, fetchResults, consensusIdenticalAggregation<string>())(url, apiKey).result();
    if (part) parts.push(part);
  }
  return parts.join(",");
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

export const onSettle = (runtime: Runtime<Config>): string => {
  const cfg = runtime.config;
  const client = new SolanaClient(BigInt(cfg.chainSelector));
  const resolver = solanaAddressToBytes(cfg.resolverProgramId);
  const forwarderState = solanaAddressToBytes(cfg.forwarderState);
  const reporter = toB58(forwarderAuthorityPda(forwarderState, resolver, solanaAddressToBytes(cfg.forwarderProgramId)));
  const config = toB58(configPda(resolver));
  runtime.log(`resolver ${cfg.resolverProgramId}; CRE reporter (forwarder PDA) ${reporter}`);

  // Resolver config: treasury for the bond payout, and a check that this workflow is a reporter.
  let treasury = cfg.treasuryFallback;
  const configData = readAccount(runtime, client, solanaAddressToBytes(config));
  if (configData) {
    const rc = decodeResolverConfigAccount(configData);
    treasury = rc.treasury;
    if (!rc.reporters.includes(reporter as never)) return `forwarder PDA ${reporter} is not a resolver reporter; run tests/init-devnet.ts`;
    runtime.log(`resolver config: ${rc.reporters.length} reporters, quorum ${rc.quorum}, treasury ${treasury}`);
  } else {
    runtime.log(`resolver config ${config} not on chain (program not deployed?); treasury fallback ${treasury}`);
  }

  // Candidates: discovered on chain, plus config-listed fixtures.
  const byId = new Map<string, Candidate>();
  if (configData) {
    for (const state of [STATE.OPEN, STATE.DISPUTED]) {
      for (const c of questionsInState(runtime, client, resolver, state)) byId.set(String(c.fixtureId), c);
    }
  }
  for (const c of listedQuestions(runtime, client, resolver)) {
    if (byId.has(String(c.fixtureId))) continue;
    if (c.question || (cfg.assumeOpen && !configData)) byId.set(String(c.fixtureId), c);
    else runtime.log(`match ${c.fixtureId}: no question on chain, skipped`);
  }

  const now = BigInt(Math.floor(runtime.now().getTime() / 1000));
  const due = [...byId.values()].filter(({ fixtureId, question: q }) => {
    if (!q) return true; // assumeOpen
    if (q.kind !== KIND_FIXTURE || (q.state !== STATE.OPEN && q.state !== STATE.DISPUTED)) return false;
    if (q.notBefore > now) return false;
    if (q.votes.some((v) => v.reporter === reporter)) {
      runtime.log(`match ${fixtureId}: already voted this round (${STATE_NAMES[q.state]})`);
      return false;
    }
    return true;
  });
  if (due.length === 0) return "no fixture questions due";

  // Oldest first; rotate through a long backlog so a postponed match can't hog every run.
  due.sort((a, b) => Number((a.question?.notBefore ?? 0n) - (b.question?.notBefore ?? 0n)));
  const size = Math.max(1, Math.min(cfg.maxFixturesPerRun, 20));
  const start = (Math.floor(runtime.now().getTime() / 300_000) % Math.ceil(due.length / size)) * size;
  const batch = due.slice(start, start + size);

  const agreed = outcomes(results(runtime, batch.map((c) => c.fixtureId)));
  const binding = new TerraceResolver(client, cfg.resolverProgramId);
  let written = 0;
  for (const c of batch) {
    const outcome = agreed.get(String(c.fixtureId));
    if (outcome === undefined) {
      runtime.log(`match ${c.fixtureId}: not finished`);
      continue;
    }
    if (written >= cfg.maxWritesPerRun) break;
    const disputer = c.question && c.question.disputer !== DEFAULT_PUBKEY ? c.question.disputer : treasury;
    // [forwarderState, forwarderAuthority] are hashed into the report and consumed by the forwarder;
    // the rest are on_report's accounts: config, question, disputer, treasury.
    const accounts = [
      solanaAccountMeta(cfg.forwarderState, false),
      solanaAccountMeta(reporter, false),
      solanaAccountMeta(config, false),
      solanaAccountMeta(c.address, true),
      solanaAccountMeta(disputer, true),
      solanaAccountMeta(treasury, true),
    ];
    runtime.log(`match ${c.fixtureId}: voting ${describeOutcome(outcome)} on question ${c.address}`);
    try {
      const res = binding.writeReportFromCreVote(runtime, { outcome }, accounts, { computeLimit: cfg.computeUnitLimit });
      const tx = res.txSignature && res.txSignature.length > 0 ? toB58(res.txSignature) : "(dry run, not broadcast)";
      const recv = res.receiverContractExecutionStatus === undefined ? "n/a" : (RECEIVER_STATUS[res.receiverContractExecutionStatus] ?? String(res.receiverContractExecutionStatus));
      runtime.log(`  tx ${TX_STATUS[res.txStatus] ?? res.txStatus}, receiver ${recv}, fee ${res.transactionFee ?? 0n} lamports, ${tx}`);
      if (res.errorMessage) runtime.log(`  error: ${res.errorMessage}`);
      written++;
    } catch (e) {
      runtime.log(`  write failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return `voted on ${written} match(es)`;
};

const initWorkflow = (config: Config) => {
  const cron = new cre.capabilities.CronCapability();
  return [cre.handler(cron.trigger({ schedule: config.schedule }), onSettle)];
};

export async function main() {
  const runner = await Runner.newRunner<Config>({ configSchema });
  await runner.run(initWorkflow);
}
