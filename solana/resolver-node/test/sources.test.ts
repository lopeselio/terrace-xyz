import { describe, expect, test } from "bun:test";
import { encodeScore, NO, VOID, YES } from "@terrace/resolver-sdk";
import { consensus, pick, readOutcome, type Source } from "../src/sources";

const apiFootball: Source = {
  name: "api-football",
  url: "https://x/fixtures?id={fixture}",
  void: { path: "response[0].fixture.status.short", in: ["PST", "CANC"] },
  ready: { path: "response[0].fixture.status.short", in: ["FT"] },
  outcome: { type: "score", home: "response[0].score.fulltime.home", away: "response[0].score.fulltime.away" },
};
const ft = (h: number, a: number, s = "FT") => ({ response: [{ fixture: { status: { short: s } }, score: { fulltime: { home: h, away: a } } }] });

describe("sources", () => {
  test("pick reads nested paths and array indexes", () => {
    expect(pick({ a: [{ b: { c: 3 } }] }, "a[0].b.c")).toBe(3);
    expect(pick({ a: 1 }, "a.b.c")).toBeUndefined();
  });
  test("score once finished, nothing while live, VOID when postponed", () => {
    expect(readOutcome(apiFootball, ft(2, 1)).outcome).toBe(encodeScore(2, 1));
    expect(readOutcome(apiFootball, ft(1, 0, "2H")).outcome).toBeNull();
    expect(readOutcome(apiFootball, ft(0, 0, "PST")).outcome).toBe(VOID);
  });
  test("yes/no and compare map any field to an answer", () => {
    const yn: Source = { name: "x", url: "", outcome: { type: "yesno", path: "result", yes: ["won"], no: ["lost"] } };
    expect(readOutcome(yn, { result: "won" }).outcome).toBe(YES);
    expect(readOutcome(yn, { result: "pending" }).outcome).toBeNull();
    const px: Source = { name: "x", url: "", outcome: { type: "compare", path: "data.amount", op: ">=", value: 100 } };
    expect(readOutcome(px, { data: { amount: "99.5" } }).outcome).toBe(NO);
  });
  test("consensus needs agreement, and refuses when sources disagree", async () => {
    const two = [apiFootball, { ...apiFootball, name: "mirror" }];
    const answer = (bodies: unknown[]) => {
      let i = 0;
      return (async () => new Response(JSON.stringify(bodies[i++]))) as unknown as typeof fetch;
    };
    expect((await consensus(two, { fixture: 1 }, 2, answer([ft(2, 1), ft(2, 1)]))).outcome).toBe(encodeScore(2, 1));
    expect((await consensus(two, { fixture: 1 }, 2, answer([ft(2, 1), ft(2, 2)]))).outcome).toBeNull();
    expect((await consensus(two, { fixture: 1 }, 2, answer([ft(2, 1), ft(0, 0, "2H")]))).outcome).toBeNull();
  });
  test("a failing API is a missing answer, never a vote", async () => {
    const down = (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch;
    const c = await consensus([apiFootball], { fixture: 1 }, 1, down);
    expect(c.outcome).toBeNull();
    expect(c.readings[0].note).toBe("HTTP 503");
  });
});
