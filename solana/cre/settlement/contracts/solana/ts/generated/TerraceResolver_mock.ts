// Code generated — DO NOT EDIT.
import { addSolanaContractMock, type SolanaContractMock, type SolanaMock } from '@chainlink/cre-sdk/test'

import { TERRACE_RESOLVER_PROGRAM_ID } from './TerraceResolver'

export type TerraceResolverMock = SolanaContractMock

/**
 * Registers a TerraceResolver program mock on a SolanaMock instance.
 * The Solana CRE capability is write-only, so the mock routes writeReport
 * calls targeting this program's ID; set the returned mock's writeReport
 * property to define the reply.
 */
export function newTerraceResolverMock(
  solanaMock: SolanaMock,
  programId: string | Uint8Array = TERRACE_RESOLVER_PROGRAM_ID,
): TerraceResolverMock {
  return addSolanaContractMock(solanaMock, { programId })
}
