/**
 * Match-day loop: every 60 s runs whichever jobs are due, one at a time, and logs what happened.
 *
 *   bun run matchday
 *
 * fixtures every 6 h, results and grading every 2 min, questions / finalize / reveal every minute.
 * Jobs never overlap: a slow tick just delays the next one.
 */
import { log, reporters, RPC_URL, RESOLVER_ID, TERRACE_ID, short } from "./config";
import { JOBS } from "./jobs";
import { shortErr } from "./chain";

const lastRun = new Map<string, number>();
let ticking = false;

async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    for (const job of JOBS) {
      const now = Date.now();
      if (now - (lastRun.get(job.name) ?? 0) < job.everyMs) continue;
      lastRun.set(job.name, now);
      try {
        log(job.name, `→ ${await job.run()}`);
      } catch (e) {
        log(job.name, `failed: ${shortErr(e)}`);
      }
    }
  } finally {
    ticking = false;
  }
}

const host = new URL(RPC_URL).host;
console.log(`Terrace resolver node · ${host} · resolver ${short(RESOLVER_ID)} · terrace ${short(TERRACE_ID)}`);
console.log(`reporters (${reporters.length}): ${reporters.map((r) => r.publicKey.toBase58()).join(", ")}`);
console.log("Ctrl+C to stop\n");
await tick();
setInterval(tick, 60_000);
