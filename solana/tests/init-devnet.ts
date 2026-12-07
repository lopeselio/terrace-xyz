// One-time devnet setup after both programs are deployed: resolver config (2-of-3 reporters,
// 10-minute dispute window, 0.05 SOL bond) and game config (onboarding minter, reveal key).
import * as anchor from "@coral-xyz/anchor";
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import terraceIdl from "../target/idl/terrace.json";
import resolverIdl from "../target/idl/terrace_resolver.json";

const load = (p: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
const key = (n: string) => load(new URL(`../.keys/${n}.json`, import.meta.url).pathname);
const admin = load(`${homedir()}/.config/solana/id.json`);
const conn = new anchor.web3.Connection(process.env.SOLANA_RPC_URL ?? "https://api.devnet.solana.com", "confirmed");
const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: "confirmed" });
const terrace = new anchor.Program(terraceIdl as anchor.Idl, provider) as any;
const resolver = new anchor.Program(resolverIdl as anchor.Idl, provider) as any;
const BN = anchor.BN;
// Chainlink CRE votes through the Keystone Forwarder's per-receiver PDA. Devnet mock forwarder
// (used by `cre workflow simulate --broadcast`); swap for the production forwarder when deployed.
const CRE_FORWARDER = new PublicKey(process.env.CRE_FORWARDER ?? "7kuEAA3mSC1Tz8gQjnvH7bKFda9xSPRRin9SZbH49cNK");
const CRE_FORWARDER_STATE = new PublicKey(process.env.CRE_FORWARDER_STATE ?? "5Tipz3yhTBdVsDbaBxZkrp7Gjf3brGq5SKkxReefPMP7");
const creReporter = PublicKey.findProgramAddressSync(
  [Buffer.from("forwarder"), CRE_FORWARDER_STATE.toBuffer(), resolver.programId.toBuffer()], CRE_FORWARDER)[0];
const reporters = [...["reporter-1", "reporter-2", "reporter-3"].map((n) => key(n).publicKey), creReporter];
const minter = key("onboarding").publicKey;
const reveal = key("reporter-1").publicKey;
const pda = (p: PublicKey, s: string) => PublicKey.findProgramAddressSync([Buffer.from(s)], p)[0];

if (!(await conn.getAccountInfo(pda(resolver.programId, "config")))) {
  console.log("resolver config:", await resolver.methods.initConfig(reporters, 2, new BN(600), new BN(LAMPORTS_PER_SOL / 20)).accounts({ admin: admin.publicKey }).rpc());
} else {
  const cfg = await resolver.account.resolverConfig.fetch(pda(resolver.programId, "config"));
  const same = cfg.reporters.length === reporters.length && cfg.reporters.every((r: PublicKey, i: number) => r.equals(reporters[i]));
  console.log(same ? "resolver config exists" : "reporters updated: " + await resolver.methods.setReporters(reporters, 2).accounts({ admin: admin.publicKey }).rpc());
}
if (!(await conn.getAccountInfo(pda(terrace.programId, "game")))) {
  console.log("game config:", await terrace.methods.initGame(minter, reveal).accounts({ admin: admin.publicKey }).rpc());
} else console.log("game config exists");

const out = {
  cluster: "devnet",
  resolverProgram: resolver.programId.toBase58(),
  terraceProgram: terrace.programId.toBase58(),
  usdMint: pda(terrace.programId, "usd_mint").toBase58(),
  resolverConfig: pda(resolver.programId, "config").toBase58(),
  gameConfig: pda(terrace.programId, "game").toBase58(),
  admin: admin.publicKey.toBase58(),
  reporters: reporters.map((r) => r.toBase58()),
  creForwarder: CRE_FORWARDER.toBase58(),
  creForwarderState: CRE_FORWARDER_STATE.toBase58(),
  creReporter: creReporter.toBase58(),
  quorum: 2,
  disputeWindowSeconds: 600,
  minter: minter.toBase58(),
  revealAuthority: reveal.toBase58(),
};
mkdirSync(new URL("../deployments", import.meta.url).pathname, { recursive: true });
writeFileSync(new URL("../deployments/devnet.json", import.meta.url).pathname, JSON.stringify(out, null, 2) + "\n");
console.log(out);
