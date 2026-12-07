import { describe, expect, test } from "bun:test";
import { Keypair, PublicKey } from "@solana/web3.js";
import {
  accountDiscriminator, binaryQuestionId, decodeBinary, decodeQuestion, decodeScore, describeOutcome, encodeScore,
  fixtureQuestionId, fixtureQuestionPda, KIND, NO, QUESTION_OFFSETS, questionPda, readQuestionAccount, RESOLVER_PROGRAM_ID, STATE, VOID, YES,
} from "../src";
import { betCommitment, envelope, openBet, openPicks, revealPublicKey, sealBet, sealPicks, picksCommitment } from "../src/sealed";
import { sha256 } from "@noble/hashes/sha256";

const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n));

describe("outcomes", () => {
  test("score round trip", () => {
    const o = encodeScore(3, 1);
    expect(o).toBe((1n << 32n) | (3n << 8n) | 1n);
    expect(decodeScore(o)).toEqual({ home: 3, away: 1 });
    expect(decodeScore(VOID)).toBeNull();
    expect(decodeScore(YES)).toBeNull();
    expect(describeOutcome(KIND.FIXTURE, encodeScore(0, 0))).toBe("0-0");
  });
  test("binary", () => {
    expect(decodeBinary(YES)).toBe("YES");
    expect(decodeBinary(NO)).toBe("NO");
    expect(decodeBinary(VOID)).toBe("VOID");
  });
});

describe("ids", () => {
  test("fixture question id", () => {
    const id = fixtureQuestionId(1208021);
    expect(id.length).toBe(32);
    expect(String.fromCharCode(id[0], id[1])).toBe("fx");
    expect(new DataView(id.buffer).getBigUint64(2, true)).toBe(1208021n);
    expect(id.slice(10).every((b) => b === 0)).toBe(true);
  });
  test("binary question id is sha256(creator ++ nonce LE ++ rule)", () => {
    const creator = Keypair.generate().publicKey;
    const nonce = new Uint8Array(8); nonce[0] = 7;
    const want = sha256(new Uint8Array([...creator.toBytes(), ...nonce, ...new TextEncoder().encode("rule")]));
    expect(binaryQuestionId(creator, 7, "rule")).toEqual(want);
  });
});

function encodeQuestion(q: { id: Uint8Array; state: number; outcome: bigint; kind: number; rule: string }) {
  const parts: number[] = [...accountDiscriminator("Question"), ...q.id, ...new Uint8Array(32), q.kind];
  const u64 = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt.asUintN(64, n), true); parts.push(...b); };
  u64(1208021n); u64(100n); u64(50n);
  parts.push(q.state, 0);
  u64(q.outcome); u64(200n); u64(300n); parts.push(...new Uint8Array(32)); u64(0n); parts.push(254);
  parts.push(1, 0, 0, 0, ...new Uint8Array(32)); u64(q.outcome);
  const r = new TextEncoder().encode(q.rule);
  parts.push(r.length, 0, 0, 0, ...r);
  return new Uint8Array(parts);
}

describe("question account", () => {
  test("decode + verify a Final fixture question", () => {
    const id = fixtureQuestionId(1208021);
    const data = encodeQuestion({ id, state: STATE.FINAL, outcome: encodeScore(1, 0), kind: KIND.FIXTURE, rule: "" });
    const q = decodeQuestion(data);
    expect(data[QUESTION_OFFSETS.STATE]).toBe(STATE.FINAL);
    expect(data[QUESTION_OFFSETS.KIND]).toBe(KIND.FIXTURE);
    expect(q.stateName).toBe("Final");
    expect(q.votes.length).toBe(1);
    expect(q.finalizedAt).toBe(300n);
    const ans = readQuestionAccount(fixtureQuestionPda(1208021), { owner: RESOLVER_PROGRAM_ID, data, executable: false, lamports: 1 } as never);
    expect(ans.final && ans.readable).toBe("1-0");
    expect(() => readQuestionAccount(questionPda(new Uint8Array(32)), { owner: RESOLVER_PROGRAM_ID, data } as never)).toThrow();
    expect(() => readQuestionAccount(fixtureQuestionPda(1208021), { owner: PublicKey.default, data } as never)).toThrow();
  });
});

describe("sealed", () => {
  const sk = rand(32);
  const pk = revealPublicKey(sk);
  test("bet fits 96 bytes and opens", () => {
    const salt = rand(32);
    const box = sealBet(pk, { side: 1, salt }, rand);
    expect(box.length).toBe(81);
    expect(openBet(sk, box)).toEqual({ side: 1, salt });
    expect(openBet(rand(32), box)).toBeNull();
    expect(betCommitment(1, salt).length).toBe(32);
    expect(openBet(sk, envelope(box, rand(40)))).toEqual({ side: 1, salt });
  });
  test("picks", () => {
    const picks = { preds: [{ fixture: 1208021n, home: 2, away: 1 }, { fixture: 7n, home: 0, away: 0 }], salt: rand(32) };
    const box = sealPicks(pk, picks, rand);
    expect(openPicks(sk, box)).toEqual(picks);
    expect(box.length).toBe(32 + 4 + 20 + 32 + 16);
    expect(picksCommitment(picks).length).toBe(32);
  });
});

import { voteIx, createQuestionIx, configPda } from "../src";
describe("instructions", () => {
  test("vote encodes discriminator + u64", () => {
    const r = Keypair.generate().publicKey;
    const ix = voteIx(r, fixtureQuestionPda(1), encodeScore(2, 1), PublicKey.default, PublicKey.default);
    expect(ix.data.length).toBe(16);
    expect(ix.data.subarray(0, 8)).toEqual(Buffer.from(sha256(new TextEncoder().encode("global:vote")).slice(0, 8)));
    expect(ix.data.readBigUInt64LE(8)).toBe(encodeScore(2, 1));
    expect(ix.keys[2].isSigner).toBe(true);
  });
  test("create_question layout", () => {
    const p = Keypair.generate().publicKey;
    const ix = createQuestionIx(p, { id: fixtureQuestionId(5), kind: 0, fixtureId: 5, notBefore: 10, rule: "ab" });
    expect(ix.data.length).toBe(8 + 32 + 1 + 8 + 8 + 4 + 2);
    expect(ix.keys[0].pubkey.equals(configPda())).toBe(true);
  });
});
