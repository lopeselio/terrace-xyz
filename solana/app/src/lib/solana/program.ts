import { Program, type Idl, type Provider } from "@coral-xyz/anchor";
import { connection } from "./config";
import { RESOLVER_IDL, TERRACE_IDL } from "./idl";

/*
 * Anchor programs with a read-only provider: we only use them to build instructions and decode
 * accounts. Signing goes through Privy (see send.ts), never through Anchor's wallet.
 */
let terrace: Program | null = null;
let resolver: Program | null = null;
const provider = (): Provider => ({ connection: connection() }) as Provider;

export function terraceProgram(): Program<Idl> {
  return (terrace ??= new Program(TERRACE_IDL, provider()));
}
export function resolverProgram(): Program<Idl> {
  return (resolver ??= new Program(RESOLVER_IDL, provider()));
}

/** Decode any account of either program by its discriminator; null if unknown. */
export function decodeAny(program: Program<Idl>, data: Buffer): { name: string; data: Record<string, unknown> } | null {
  const disc = data.subarray(0, 8);
  for (const acc of program.idl.accounts ?? []) {
    if (Buffer.from(acc.discriminator).equals(disc)) {
      try {
        return { name: acc.name, data: program.coder.accounts.decode(acc.name, data) };
      } catch {
        return null;
      }
    }
  }
  return null;
}
