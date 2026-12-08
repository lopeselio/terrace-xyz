/**
 * Runs the settlement workflow against live results, on a loop: the Chainlink CRE reporter of the
 * Terrace Resolver on devnet. Each round it lists fixture questions that are due and that CRE hasn't voted
 * on, writes them into settlement/config.live.json, and runs `cre workflow simulate --broadcast`
 * (the simulator can't scan the chain itself). Rounds never overlap; a stuck run is killed after 5 min.
 *
 *   bun scripts/runner.ts           loop every 5 minutes
 *   bun scripts/runner.ts --once    one round
 *
 * Env: CRE_BIN (default `cre`), CRE_EVERY_MIN (5), and resolver-node/.env for the RPC.
 */
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { questions, resolverConfig } = await import("../../resolver-node/src/chain");
const { reporters } = await import("../../resolver-node/src/config");
const { KIND, STATE } = await import("../../sdk/src/index");

const ROOT = join(import.meta.dir, "..");
const EVERY = Number(process.env.CRE_EVERY_MIN ?? 5) * 60_000;
const AFTER_KICKOFF_S = 105 * 60; // no full-time result before then
const log = (m: string) => console.log(`${new Date().toISOString().slice(11, 19)} cre  ${m}`);

/** The forwarder PDA is the registered reporter that isn't one of our own keys. */
async function creReporter(): Promise<string | null> {
  const cfg = await resolverConfig();
  const ours = new Set(reporters.map((r) => r.publicKey.toBase58()));
  return cfg?.reporters.map((k) => k.toBase58()).find((k) => !ours.has(k)) ?? null;
}

async function due(): Promise<number[]> {
  const cre = await creReporter();
  const now = Math.floor(Date.now() / 1000);
  const open = await questions({ kind: KIND.FIXTURE, states: [STATE.OPEN, STATE.DISPUTED] });
  return open
    .filter(({ account: q }) => Number(q.notBefore) + AFTER_KICKOFF_S <= now)
    .filter(({ account: q }) => !q.votes.some((v) => v.reporter.toBase58() === cre))
    .map(({ account: q }) => Number(q.fixtureId))
    .slice(0, 20);
}

function simulate(): Promise<number> {
  return new Promise((resolve) => {
    const args = ["workflow", "simulate", "settlement", "--target", "live-settings", "--non-interactive", "--trigger-index", "0", "--broadcast"];
    const p = spawn(process.env.CRE_BIN ?? "cre", args, { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    const keep = (b: Buffer) => b.toString().split("\n").filter((l) => /USER LOG|Result|✗|rror/.test(l)).forEach((l) => log(l.replace(/^\S+ \[USER LOG\] /, "")));
    p.stdout.on("data", keep);
    p.stderr.on("data", keep);
    const kill = setTimeout(() => { log("stuck, killing the run"); try { process.kill(-p.pid!, "SIGKILL"); } catch {} }, 5 * 60_000);
    p.on("exit", (code) => { clearTimeout(kill); resolve(code ?? 1); });
  });
}

async function round() {
  try {
    const ids = await due();
    if (!ids.length) return;
    const base = JSON.parse(readFileSync(join(ROOT, "settlement/config.staging.json"), "utf8"));
    const live = { ...base, resultsSource: "api", fixtureIds: ids, scanOnChain: false, assumeOpen: false };
    writeFileSync(join(ROOT, "settlement/config.live.json"), JSON.stringify(live, null, 2) + "\n");
    log(`${ids.length} match(es) due: ${ids.join(", ")}`);
    const code = await simulate();
    if (code !== 0) log(`run exited ${code}`);
  } catch (e) {
    log(`round failed: ${(e as Error).message}`);
  }
}

if (process.argv.includes("--once")) await round();
else {
  log(`CRE runner up, every ${EVERY / 60_000} min`);
  for (;;) {
    await round();
    await Bun.sleep(EVERY);
  }
}
