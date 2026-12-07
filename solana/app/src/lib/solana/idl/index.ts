import type { Idl } from "@coral-xyz/anchor";
import terraceJson from "./terrace.json";
import resolverJson from "./terrace_resolver.json";
import { RESOLVER_PROGRAM_ID, TERRACE_PROGRAM_ID } from "../config";

/*
 * The one place the IDLs come from: copies of solana/target/idl/*.json (refresh with
 * `pnpm sync-idl` after `anchor build`). The address follows the env, so a redeploy under a new
 * program id only needs NEXT_PUBLIC_TERRACE_PROGRAM_ID / NEXT_PUBLIC_RESOLVER_PROGRAM_ID.
 */
export const TERRACE_IDL = { ...terraceJson, address: TERRACE_PROGRAM_ID.toBase58() } as unknown as Idl;
export const RESOLVER_IDL = { ...resolverJson, address: RESOLVER_PROGRAM_ID.toBase58() } as unknown as Idl;
