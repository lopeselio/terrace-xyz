import { describe, expect, test } from "bun:test";
import { parseVerdict, prompt } from "../src/ai";
import { regulationScore } from "../src/football";
import sample from "./fixtures-data/sample.json";

describe("AI verdicts", () => {
  test("takes the last verdict word, defaults to PENDING", () => {
    expect(parseVerdict("YES")).toBe("YES");
    expect(parseVerdict("Based on reports... no.\n\nNO")).toBe("NO");
    expect(parseVerdict(" void ")).toBe("VOID");
    expect(parseVerdict("I'm not sure")).toBe("PENDING");
  });
  test("prompt carries the question and match", () => {
    const p = prompt({ question: "Will Saka score?", closedAt: "2026-10-11T14:00:00Z", match: "Arsenal 2-1 Chelsea" });
    expect(p).toContain("Will Saka score?");
    expect(p).toContain("Arsenal 2-1 Chelsea");
  });
});

describe("fixture score for the resolver", () => {
  const f = sample.response[0] as never as Parameters<typeof regulationScore>[0];
  test("FT uses goals", () => expect(regulationScore(f)).toEqual({ home: 1, away: 0 }));
  test("AET/PEN use the 90-minute score", () => {
    const aet = { ...(f as object), fixture: { ...(f as { fixture: object }).fixture, status: { short: "PEN", elapsed: 120 } }, goals: { home: 2, away: 2 }, score: { halftime: { home: 0, away: 0 }, fulltime: { home: 1, away: 1 } } };
    expect(regulationScore(aet as never)).toEqual({ home: 1, away: 1 });
  });
});
