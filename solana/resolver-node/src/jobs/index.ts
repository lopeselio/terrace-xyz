import { finalizeJob, fixturesJob, questionsJob, resultsJob } from "./resolver";
import { gradeJob, revealJob } from "./game";

export type Job = { name: string; everyMs: number; run: () => Promise<string> };

/** Order matters within a tick: answers before finalizing, finalizing before grading. */
export const JOBS: Job[] = [
  { name: "fixtures", everyMs: 6 * 3_600_000, run: fixturesJob },
  { name: "results", everyMs: 120_000, run: resultsJob },
  { name: "questions", everyMs: 60_000, run: questionsJob },
  { name: "finalize", everyMs: 60_000, run: finalizeJob },
  { name: "reveal", everyMs: 60_000, run: revealJob },
  { name: "grade", everyMs: 120_000, run: gradeJob },
];
