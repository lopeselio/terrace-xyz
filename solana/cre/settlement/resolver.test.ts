// Checks the wasm-safe helpers against the resolver SDK (bun test).
import { expect, test } from "bun:test";
import { PublicKey } from "../../sdk/node_modules/@solana/web3.js";
import * as sdk from "../../sdk/src/index";
import recorded from "./recorded.json";
import * as r from "./resolver";

const resolver = sdk.RESOLVER_PROGRAM_ID;
const b = (k: PublicKey) => k.toBytes();

test("PDAs match the SDK", () => {
  expect(new PublicKey(r.configPda(b(resolver))).equals(sdk.configPda())).toBe(true);
  for (const id of [1n, 1208021n, 2n ** 63n]) {
    expect(Array.from(r.fixtureQuestionId(id))).toEqual(Array.from(sdk.fixtureQuestionId(id)));
    expect(new PublicKey(r.fixtureQuestionPda(id, b(resolver))).equals(sdk.fixtureQuestionPda(id))).toBe(true);
  }
  const fwd = new PublicKey("7kuEAA3mSC1Tz8gQjnvH7bKFda9xSPRRin9SZbH49cNK");
  const state = new PublicKey("5Tipz3yhTBdVsDbaBxZkrp7Gjf3brGq5SKkxReefPMP7");
  const [expected] = PublicKey.findProgramAddressSync([Buffer.from("forwarder"), state.toBuffer(), resolver.toBuffer()], fwd);
  expect(new PublicKey(r.forwarderAuthorityPda(b(state), b(resolver), b(fwd))).equals(expected)).toBe(true);
});

test("outcomes match the SDK encoding", () => {
  expect(r.encodeScore(3, 1)).toBe(sdk.encodeScore(3, 1));
  expect(r.VOID).toBe(sdk.VOID);
  const agreed = r.summarize([
    { fixture: { id: 1, status: { short: "FT" } }, goals: { home: 2, away: 2 } },
    { fixture: { id: 2, status: { short: "AET" } }, goals: { home: 3, away: 2 }, score: { fulltime: { home: 2, away: 2 } } },
    { fixture: { id: 3, status: { short: "CANC" } }, goals: { home: null, away: null } },
    { fixture: { id: 4, status: { short: "2H" } }, goals: { home: 0, away: 1 } },
    { fixture: { id: 5, status: { short: "PST" } }, goals: { home: null, away: null } },
  ]);
  expect(agreed).toBe("1:FINAL:2:2,2:FINAL:2:2,3:VOID,4:PENDING,5:PENDING");
  const out = r.outcomes(agreed);
  expect(out.get("1")).toBe(sdk.encodeScore(2, 2));
  expect(out.get("2")).toBe(sdk.encodeScore(2, 2));
  expect(out.get("3")).toBe(sdk.VOID);
  expect(out.has("4")).toBe(false);
  expect(r.summarize(recorded.response as r.ApiFixture[])).toBe("1208021:FINAL:1:0");
});
