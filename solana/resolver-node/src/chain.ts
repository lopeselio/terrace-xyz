/** Sending transactions and reading resolver accounts. */
import { ComputeBudgetProgram, PublicKey, Transaction, sendAndConfirmTransaction, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import {
  accountDiscriminator, configPda, decodeConfig, decodeFixture, decodeQuestion, QUESTION_OFFSETS,
  type Fixture, type Question, type ResolverConfig,
} from "@terrace/resolver-sdk";
import { connection, RESOLVER_ID } from "./config";

/** Sign and send; the first signer pays. Returns the signature. Throws with the program log tail on failure. */
export async function send(ixs: TransactionInstruction[], signers: Keypair[], computeUnits?: number): Promise<string> {
  const tx = new Transaction();
  if (computeUnits) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }));
  tx.add(...ixs);
  tx.feePayer = signers[0].publicKey;
  try {
    return await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed", skipPreflight: false });
  } catch (e) {
    const logs = (e as { logs?: string[] }).logs ?? (e as { transactionLogs?: string[] }).transactionLogs;
    const tail = logs?.filter((l) => /Error|failed|AnchorError/.test(l)).slice(-2).join(" | ");
    throw new Error(tail || (e as Error).message.split("\n")[0]);
  }
}

export const shortErr = (e: unknown) => (e as Error).message.replace(/Program log: /g, "").slice(0, 160);

export type Located<T> = { address: PublicKey; account: T };

export async function resolverConfig(): Promise<ResolverConfig | null> {
  const info = await connection.getAccountInfo(configPda(RESOLVER_ID));
  return info ? decodeConfig(new Uint8Array(info.data)) : null;
}

const discFilter = (name: string) => ({ memcmp: { offset: 0, bytes: bs58.encode(accountDiscriminator(name)) } });

export async function allFixtures(): Promise<Located<Fixture>[]> {
  const accounts = await connection.getProgramAccounts(RESOLVER_ID, { filters: [discFilter("Fixture")] });
  return accounts.map((a) => ({ address: a.pubkey, account: decodeFixture(new Uint8Array(a.account.data)) }));
}

/** Questions, optionally filtered by kind and/or state on chain (memcmp on the fixed-offset fields). */
export async function questions(opts: { kind?: number; states?: number[] } = {}): Promise<Located<Question>[]> {
  const base = [discFilter("Question"), ...(opts.kind !== undefined ? [{ memcmp: { offset: QUESTION_OFFSETS.KIND, bytes: bs58.encode([opts.kind]) } }] : [])];
  const states = opts.states ?? [undefined];
  const out: Located<Question>[] = [];
  for (const state of states) {
    const filters = state === undefined ? base : [...base, { memcmp: { offset: QUESTION_OFFSETS.STATE, bytes: bs58.encode([state]) } }];
    const accounts = await connection.getProgramAccounts(RESOLVER_ID, { filters });
    for (const a of accounts) out.push({ address: a.pubkey, account: decodeQuestion(new Uint8Array(a.account.data)) });
  }
  return out;
}

export async function question(address: PublicKey): Promise<Question | null> {
  const info = await connection.getAccountInfo(address);
  return info && info.owner.equals(RESOLVER_ID) ? decodeQuestion(new Uint8Array(info.data)) : null;
}

export async function existing(addresses: PublicKey[]): Promise<boolean[]> {
  const out: boolean[] = [];
  for (let i = 0; i < addresses.length; i += 100) {
    const infos = await connection.getMultipleAccountsInfo(addresses.slice(i, i + 100));
    out.push(...infos.map((x) => x !== null));
  }
  return out;
}

export const nowS = () => Math.floor(Date.now() / 1000);
