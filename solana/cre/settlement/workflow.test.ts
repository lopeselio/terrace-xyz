// Runs the settlement handler against the CRE SDK's test runtime with mocked Solana reads and writes.
import { expect } from "bun:test";
import { calculateAccountsHash, solanaAddressToBytes } from "@chainlink/cre-sdk";
import { newTestRuntime, SolanaMock, test } from "@chainlink/cre-sdk/test";
import { getBase58Decoder } from "@solana/codecs-strings";
import {
  ACCOUNT_QUESTION_DISCRIMINATOR,
  ACCOUNT_RESOLVER_CONFIG_DISCRIMINATOR,
  questionCodec,
  resolverConfigCodec,
  TERRACE_RESOLVER_PROGRAM_ID,
} from "./contracts/solana/ts/generated";
import { newTerraceResolverMock } from "./contracts/solana/ts/generated/TerraceResolver_mock";
import staging from "./config.staging.json";
import { onSettle } from "./main";
import * as r from "./resolver";

const b58 = (b: Uint8Array) => getBase58Decoder().decode(b);
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const withDisc = (d: Uint8Array, body: ArrayLike<number>) => r.concat(d, Uint8Array.from(body));
const resolver = solanaAddressToBytes(TERRACE_RESOLVER_PROGRAM_ID);
const reporter = b58(r.forwarderAuthorityPda(solanaAddressToBytes(staging.forwarderState), resolver, solanaAddressToBytes(staging.forwarderProgramId)));
const treasury = "HDDYb8NAzwMVuobJJD4UCYzeFNgSawJ2vJhPMfFLBiLB";
const config = { ...staging, fixtureIds: [], assumeOpen: false, scanOnChain: true };

const configAccount = withDisc(ACCOUNT_RESOLVER_CONFIG_DISCRIMINATOR, resolverConfigCodec.encode({
  admin: treasury as never, reporters: [treasury as never, reporter as never], quorum: 2,
  disputeWindow: 600n, disputeBond: 50_000_000n, treasury: treasury as never, questionCount: 1n, bump: 255,
}));
const question = (votes: { reporter: string; outcome: bigint }[]) => withDisc(ACCOUNT_QUESTION_DISCRIMINATOR, questionCodec.encode({
  id: Array.from(r.fixtureQuestionId(1208021)), creator: treasury as never, kind: 0, fixtureId: 1208021n, notBefore: 1_723_841_000n,
  createdAt: 1_723_800_000n, state: 0, round: 0, outcome: 0n, proposedAt: 0n, finalizedAt: 0n,
  disputer: "11111111111111111111111111111111" as never, bond: 0n, bump: 254, votes: votes as never, rule: "",
}));
const questionAddress = b58(r.fixtureQuestionPda(1208021, resolver));

function mockChain(questionData: Uint8Array) {
  const solana = SolanaMock.testInstance(BigInt(staging.chainSelector));
  solana.getAccountInfoWithOpts = () => ({ value: { data: { raw: b64(configAccount) } } });
  solana.getProgramAccounts = (req) => {
    const state = req.opts!.filters[2].memcmp!.bytes[0];
    return { value: state === 0 ? [{ pubkey: b64(r.fixtureQuestionPda(1208021, resolver)), account: { data: { raw: b64(questionData) } } }] : [] };
  };
  solana.getMultipleAccountsWithOpts = () => ({ value: [] });
  return newTerraceResolverMock(solana);
}

test("votes the recorded 1-0 on a due Open fixture question", () => {
  const program = mockChain(question([]));
  let seen: string[] = [];
  let payload = new Uint8Array();
  program.writeReport = (input) => {
    seen = input.remainingAccounts.map((a) => b58(a.publicKey) + (a.isWritable ? ":w" : ""));
    payload = input.report.rawReport;
    return { txStatus: "TX_STATUS_SUCCESS" as never };
  };
  const runtime = newTestRuntime(null, { timeProvider: () => 1_765_000_000_000 }, config);
  expect(onSettle(runtime as never)).toBe("voted on 1 match(es)");
  expect(seen).toEqual([staging.forwarderState, reporter, b58(r.configPda(resolver)), `${questionAddress}:w`, `${treasury}:w`, `${treasury}:w`]);
  // forwarder report = [32-byte account hash][u32 LE len][borsh(CreVote)] after the metadata header
  const body = payload.slice(payload.length - 44);
  const hash = calculateAccountsHash(seen.map((s) => ({ publicKey: solanaAddressToBytes(s.split(":")[0]), isWritable: false }) as never));
  expect(Array.from(body.slice(0, 32))).toEqual(Array.from(hash));
  expect(new DataView(body.buffer, body.byteOffset).getUint32(32, true)).toBe(8);
  expect(new DataView(body.buffer, body.byteOffset).getBigUint64(36, true)).toBe(r.encodeScore(1, 0));
});

test("skips a question this workflow already voted on", () => {
  mockChain(question([{ reporter, outcome: r.encodeScore(1, 0) }]));
  const runtime = newTestRuntime(null, { timeProvider: () => 1_765_000_000_000 }, config);
  expect(onSettle(runtime as never)).toBe("no fixture questions due");
});
