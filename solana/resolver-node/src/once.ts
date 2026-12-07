/**
 * One pass of one job (or all), then exit.
 *
 *   bun run once fixtures|results|questions|finalize|reveal|grade|all
 *   bun run once status      keys, balances, resolver config, pending work
 */
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { stateName } from "@terrace/resolver-sdk";
import { revealPublicKey } from "@terrace/resolver-sdk/sealed";
import { connection, judge, log, reporters, REVEAL_SECRET_KEY, revealAuthority, RESOLVER_ID, RPC_URL, TERRACE_ID } from "./config";
import { questions, resolverConfig, shortErr } from "./chain";
import { gameConfig } from "./terrace";
import { JOBS } from "./jobs";

const which = process.argv[2] ?? "status";

async function status() {
  console.log(`rpc       ${new URL(RPC_URL).host}`);
  console.log(`resolver  ${RESOLVER_ID.toBase58()}   terrace ${TERRACE_ID.toBase58()}`);
  const cfg = await resolverConfig().catch(() => null);
  for (const r of reporters) {
    const bal = await connection.getBalance(r.publicKey);
    const reg = cfg ? (cfg.reporters.some((k) => k.equals(r.publicKey)) ? "registered" : "NOT registered") : "?";
    console.log(`reporter  ${r.publicKey.toBase58()}  ${(bal / LAMPORTS_PER_SOL).toFixed(3)} SOL  ${reg}`);
  }
  console.log(cfg ? `config    quorum ${cfg.quorum}/${cfg.reporters.length}, dispute window ${cfg.disputeWindow}s, bond ${Number(cfg.disputeBond) / LAMPORTS_PER_SOL} SOL, ${cfg.questionCount} questions` : "config    resolver not initialised (admin runs init_config with the reporter keys above)");
  const game = await gameConfig().catch(() => null);
  console.log(game ? `game      reveal authority ${game.revealAuthority.toBase58()}${revealAuthority && game.revealAuthority.equals(revealAuthority.publicKey) ? " (ours)" : " (NOT ours)"}, ${game.marketCount} markets` : "game      not initialised");
  console.log(`reveal    X25519 public key ${REVEAL_SECRET_KEY ? Buffer.from(revealPublicKey(REVEAL_SECRET_KEY)).toString("hex") : "(REVEAL_SECRET_KEY missing)"}`);
  console.log(`judge     ${judge ? `${judge.provider} ${judge.model}` : "none (no AI key)"}`);
  if (cfg) {
    const all = await questions();
    const counts: Record<string, number> = {};
    for (const q of all) counts[stateName(q.account.state)] = (counts[stateName(q.account.state)] ?? 0) + 1;
    console.log(`questions ${JSON.stringify(counts)}`);
  }
}

if (which === "status") await status();
else {
  const jobs = which === "all" ? JOBS : JOBS.filter((j) => j.name === which);
  if (!jobs.length) {
    console.error(`unknown job "${which}"; one of: status, all, ${JOBS.map((j) => j.name).join(", ")}`);
    process.exit(1);
  }
  for (const job of jobs) {
    try {
      log(job.name, `→ ${await job.run()}`);
    } catch (e) {
      log(job.name, `failed: ${shortErr(e)}`);
    }
  }
}
process.exit(0);
