// Code generated — DO NOT EDIT.
import {
  addCodecSizePrefix,
  getArrayCodec,
  getBooleanCodec,
  getI64Codec,
  getStructCodec,
  getU16Codec,
  getU32Codec,
  getU64Codec,
  getU8Codec,
  getUtf8Codec,
} from '@solana/codecs'
import { getAddressCodec, type Address } from '@solana/addresses'
import {
  adaptTrigger,
  anchorCPILogTriggerConfig,
  bytesToBase64,
  bytesToHex,
  calculateAccountsHash,
  encodeBorshVecU32,
  encodeForwarderReport,
  prepareSolanaReportRequest,
  prepareSubkeyValue,
  type Runtime,
  type SolanaAccountMeta,
  SolanaClient,
  solanaAccountMetasToJson,
  solanaAddressToBytes,
  type SolanaComputeConfig,
  type SolanaDecodedLog,
  type SolanaFilterLogTriggerRequestJson,
  type SolanaLog,
  type SolanaLogTriggerOptions,
  type SolanaSubkeyConfigJson,
  type SolanaValueComparatorJson,
  type Trigger,
} from '@chainlink/cre-sdk'

export const TERRACE_RESOLVER_PROGRAM_ID = 'Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja'

export const TERRACE_RESOLVER_IDL = {"address":"Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja","metadata":{"name":"terrace_resolver","version":"0.1.0","spec":"0.1.0","description":"Terrace Resolver: open-source outcome resolution for Solana prediction markets"},"instructions":[{"name":"create_question","discriminator":[222,74,49,30,160,220,179,27],"accounts":[{"name":"config","writable":true,"pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"question","writable":true,"pda":{"seeds":[{"kind":"const","value":[113,117,101,115,116,105,111,110]},{"kind":"arg","path":"id"}]}},{"name":"payer","writable":true,"signer":true},{"name":"system_program","address":"11111111111111111111111111111111"}],"args":[{"name":"id","type":{"array":["u8",32]}},{"name":"kind","type":"u8"},{"name":"fixture_id","type":"u64"},{"name":"not_before","type":"i64"},{"name":"rule","type":"string"}]},{"name":"dispute","discriminator":[216,92,128,146,202,85,135,73],"accounts":[{"name":"config","pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"question","writable":true,"pda":{"seeds":[{"kind":"const","value":[113,117,101,115,116,105,111,110]},{"kind":"account","path":"question.id","account":"Question"}]}},{"name":"disputer","writable":true,"signer":true},{"name":"system_program","address":"11111111111111111111111111111111"}],"args":[]},{"name":"finalize","discriminator":[171,61,218,56,127,115,12,217],"accounts":[{"name":"config","pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"question","writable":true,"pda":{"seeds":[{"kind":"const","value":[113,117,101,115,116,105,111,110]},{"kind":"account","path":"question.id","account":"Question"}]}}],"args":[]},{"name":"init_config","discriminator":[23,235,115,232,168,96,1,231],"accounts":[{"name":"config","writable":true,"pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"admin","writable":true,"signer":true},{"name":"system_program","address":"11111111111111111111111111111111"}],"args":[{"name":"reporters","type":{"vec":"pubkey"}},{"name":"quorum","type":"u8"},{"name":"dispute_window","type":"i64"},{"name":"dispute_bond","type":"u64"}]},{"name":"on_report","docs":["Chainlink CRE receiver. The Keystone Forwarder verifies the DON's signatures, then calls","this with its per-receiver PDA as signer. That PDA is registered as one reporter, so a","CRE workflow's vote counts exactly like any other reporter's.","`report` = borsh(CreVote { outcome: u64 }); accounts after the two forwarder accounts:","config, question, disputer, treasury."],"discriminator":[214,173,18,221,173,148,151,208],"accounts":[{"name":"state"},{"name":"forwarder_authority","docs":["PDA [\"forwarder\", state, this program] of the forwarder program, signed by its CPI."],"signer":true},{"name":"config","pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"question","writable":true,"pda":{"seeds":[{"kind":"const","value":[113,117,101,115,116,105,111,110]},{"kind":"account","path":"question.id","account":"Question"}]}},{"name":"disputer","writable":true},{"name":"treasury","writable":true}],"args":[{"name":"_metadata","type":"bytes"},{"name":"report","type":"bytes"}]},{"name":"set_params","discriminator":[27,234,178,52,147,2,187,141],"accounts":[{"name":"config","writable":true,"pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"admin","signer":true,"relations":["config"]}],"args":[{"name":"dispute_window","type":"i64"},{"name":"dispute_bond","type":"u64"},{"name":"treasury","type":"pubkey"}]},{"name":"set_reporters","discriminator":[15,14,71,106,45,42,244,238],"accounts":[{"name":"config","writable":true,"pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"admin","signer":true,"relations":["config"]}],"args":[{"name":"reporters","type":{"vec":"pubkey"}},{"name":"quorum","type":"u8"}]},{"name":"upsert_fixture","discriminator":[63,97,207,204,6,236,103,163],"accounts":[{"name":"config","pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"fixture","writable":true,"pda":{"seeds":[{"kind":"const","value":[102,105,120,116,117,114,101]},{"kind":"arg","path":"fixture_id"}]}},{"name":"reporter","writable":true,"signer":true},{"name":"system_program","address":"11111111111111111111111111111111"}],"args":[{"name":"fixture_id","type":"u64"},{"name":"league","type":"u32"},{"name":"season","type":"u16"},{"name":"home","type":"u32"},{"name":"away","type":"u32"},{"name":"kickoff","type":"i64"}]},{"name":"vote","discriminator":[227,110,155,23,136,126,172,25],"accounts":[{"name":"config","pda":{"seeds":[{"kind":"const","value":[99,111,110,102,105,103]}]}},{"name":"question","writable":true,"pda":{"seeds":[{"kind":"const","value":[113,117,101,115,116,105,111,110]},{"kind":"account","path":"question.id","account":"Question"}]}},{"name":"reporter","signer":true},{"name":"disputer","writable":true},{"name":"treasury","writable":true}],"args":[{"name":"outcome","type":"u64"}]}],"accounts":[{"name":"Fixture","discriminator":[46,254,24,43,40,44,141,197]},{"name":"Question","discriminator":[111,22,150,220,181,122,118,127]},{"name":"ResolverConfig","discriminator":[204,63,161,214,155,61,188,176]}],"events":[{"name":"Disputed","discriminator":[186,235,91,209,148,93,152,217]},{"name":"Finalized","discriminator":[4,77,242,80,20,152,247,252]},{"name":"FixtureUpserted","discriminator":[2,225,25,245,132,161,91,42]},{"name":"Proposed","discriminator":[216,37,138,141,130,208,180,153]},{"name":"QuestionCreated","discriminator":[34,127,167,217,216,141,151,205]},{"name":"ReportersSet","discriminator":[100,203,213,167,206,221,229,11]},{"name":"Voted","discriminator":[189,74,101,127,109,214,95,130]}],"errors":[{"code":6000,"name":"NotReporter","msg":"Not a reporter"},{"code":6001,"name":"BadParams","msg":"Bad parameters"},{"code":6002,"name":"RuleTooLong","msg":"Rule too long"},{"code":6003,"name":"NotVoting","msg":"Question is not taking votes"},{"code":6004,"name":"TooEarly","msg":"Too early to resolve"},{"code":6005,"name":"BadOutcome","msg":"Outcome not valid for this question kind"},{"code":6006,"name":"NotProposed","msg":"Question has no proposed outcome"},{"code":6007,"name":"WindowClosed","msg":"Dispute window has closed"},{"code":6008,"name":"WindowOpen","msg":"Dispute window is still open"}],"types":[{"name":"Disputed","type":{"kind":"struct","fields":[{"name":"question","type":"pubkey"},{"name":"disputer","type":"pubkey"},{"name":"proposed","type":"u64"},{"name":"bond","type":"u64"}]}},{"name":"Finalized","type":{"kind":"struct","fields":[{"name":"question","type":"pubkey"},{"name":"outcome","type":"u64"},{"name":"disputed","type":"bool"}]}},{"name":"Fixture","type":{"kind":"struct","fields":[{"name":"fixture_id","type":"u64"},{"name":"league","type":"u32"},{"name":"season","type":"u16"},{"name":"home","type":"u32"},{"name":"away","type":"u32"},{"name":"kickoff","type":"i64"},{"name":"updated_at","type":"i64"},{"name":"bump","type":"u8"}]}},{"name":"FixtureUpserted","type":{"kind":"struct","fields":[{"name":"fixture_id","type":"u64"},{"name":"kickoff","type":"i64"}]}},{"name":"Proposed","type":{"kind":"struct","fields":[{"name":"question","type":"pubkey"},{"name":"outcome","type":"u64"},{"name":"closes_at","type":"i64"}]}},{"name":"Question","type":{"kind":"struct","fields":[{"name":"id","type":{"array":["u8",32]}},{"name":"creator","type":"pubkey"},{"name":"kind","type":"u8"},{"name":"fixture_id","type":"u64"},{"name":"not_before","type":"i64"},{"name":"created_at","type":"i64"},{"name":"state","type":"u8"},{"name":"round","type":"u8"},{"name":"outcome","type":"u64"},{"name":"proposed_at","type":"i64"},{"name":"finalized_at","type":"i64"},{"name":"disputer","type":"pubkey"},{"name":"bond","type":"u64"},{"name":"bump","type":"u8"},{"name":"votes","type":{"vec":{"defined":{"name":"VoteRecord"}}}},{"name":"rule","type":"string"}]}},{"name":"QuestionCreated","type":{"kind":"struct","fields":[{"name":"question","type":"pubkey"},{"name":"id","type":{"array":["u8",32]}},{"name":"kind","type":"u8"},{"name":"fixture_id","type":"u64"},{"name":"not_before","type":"i64"}]}},{"name":"ReportersSet","type":{"kind":"struct","fields":[{"name":"reporters","type":{"vec":"pubkey"}},{"name":"quorum","type":"u8"}]}},{"name":"ResolverConfig","type":{"kind":"struct","fields":[{"name":"admin","type":"pubkey"},{"name":"reporters","type":{"vec":"pubkey"}},{"name":"quorum","type":"u8"},{"name":"dispute_window","type":"i64"},{"name":"dispute_bond","type":"u64"},{"name":"treasury","type":"pubkey"},{"name":"question_count","type":"u64"},{"name":"bump","type":"u8"}]}},{"name":"VoteRecord","type":{"kind":"struct","fields":[{"name":"reporter","type":"pubkey"},{"name":"outcome","type":"u64"}]}},{"name":"Voted","type":{"kind":"struct","fields":[{"name":"question","type":"pubkey"},{"name":"reporter","type":"pubkey"},{"name":"outcome","type":"u64"},{"name":"round","type":"u8"}]}},{"name":"CreVote","docs":["Report payload of on_report: borsh(CreVote)."],"type":{"kind":"struct","fields":[{"name":"outcome","type":"u64"}]}}]} as const

// Base64 of the compact IDL JSON, passed to log triggers as contractIdlJson.
const TERRACE_RESOLVER_IDL_BASE64 = 'eyJhZGRyZXNzIjoiRnd0Z281cHUxZnJ0NllhYzJObVFURDNCdFFjSlZaM1BTVUZheERYTE03amEiLCJtZXRhZGF0YSI6eyJuYW1lIjoidGVycmFjZV9yZXNvbHZlciIsInZlcnNpb24iOiIwLjEuMCIsInNwZWMiOiIwLjEuMCIsImRlc2NyaXB0aW9uIjoiVGVycmFjZSBSZXNvbHZlcjogb3Blbi1zb3VyY2Ugb3V0Y29tZSByZXNvbHV0aW9uIGZvciBTb2xhbmEgcHJlZGljdGlvbiBtYXJrZXRzIn0sImluc3RydWN0aW9ucyI6W3sibmFtZSI6ImNyZWF0ZV9xdWVzdGlvbiIsImRpc2NyaW1pbmF0b3IiOlsyMjIsNzQsNDksMzAsMTYwLDIyMCwxNzksMjddLCJhY2NvdW50cyI6W3sibmFtZSI6ImNvbmZpZyIsIndyaXRhYmxlIjp0cnVlLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6InF1ZXN0aW9uIiwid3JpdGFibGUiOnRydWUsInBkYSI6eyJzZWVkcyI6W3sia2luZCI6ImNvbnN0IiwidmFsdWUiOlsxMTMsMTE3LDEwMSwxMTUsMTE2LDEwNSwxMTEsMTEwXX0seyJraW5kIjoiYXJnIiwicGF0aCI6ImlkIn1dfX0seyJuYW1lIjoicGF5ZXIiLCJ3cml0YWJsZSI6dHJ1ZSwic2lnbmVyIjp0cnVlfSx7Im5hbWUiOiJzeXN0ZW1fcHJvZ3JhbSIsImFkZHJlc3MiOiIxMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMSJ9XSwiYXJncyI6W3sibmFtZSI6ImlkIiwidHlwZSI6eyJhcnJheSI6WyJ1OCIsMzJdfX0seyJuYW1lIjoia2luZCIsInR5cGUiOiJ1OCJ9LHsibmFtZSI6ImZpeHR1cmVfaWQiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoibm90X2JlZm9yZSIsInR5cGUiOiJpNjQifSx7Im5hbWUiOiJydWxlIiwidHlwZSI6InN0cmluZyJ9XX0seyJuYW1lIjoiZGlzcHV0ZSIsImRpc2NyaW1pbmF0b3IiOlsyMTYsOTIsMTI4LDE0NiwyMDIsODUsMTM1LDczXSwiYWNjb3VudHMiOlt7Im5hbWUiOiJjb25maWciLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6InF1ZXN0aW9uIiwid3JpdGFibGUiOnRydWUsInBkYSI6eyJzZWVkcyI6W3sia2luZCI6ImNvbnN0IiwidmFsdWUiOlsxMTMsMTE3LDEwMSwxMTUsMTE2LDEwNSwxMTEsMTEwXX0seyJraW5kIjoiYWNjb3VudCIsInBhdGgiOiJxdWVzdGlvbi5pZCIsImFjY291bnQiOiJRdWVzdGlvbiJ9XX19LHsibmFtZSI6ImRpc3B1dGVyIiwid3JpdGFibGUiOnRydWUsInNpZ25lciI6dHJ1ZX0seyJuYW1lIjoic3lzdGVtX3Byb2dyYW0iLCJhZGRyZXNzIjoiMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMTEifV0sImFyZ3MiOltdfSx7Im5hbWUiOiJmaW5hbGl6ZSIsImRpc2NyaW1pbmF0b3IiOlsxNzEsNjEsMjE4LDU2LDEyNywxMTUsMTIsMjE3XSwiYWNjb3VudHMiOlt7Im5hbWUiOiJjb25maWciLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6InF1ZXN0aW9uIiwid3JpdGFibGUiOnRydWUsInBkYSI6eyJzZWVkcyI6W3sia2luZCI6ImNvbnN0IiwidmFsdWUiOlsxMTMsMTE3LDEwMSwxMTUsMTE2LDEwNSwxMTEsMTEwXX0seyJraW5kIjoiYWNjb3VudCIsInBhdGgiOiJxdWVzdGlvbi5pZCIsImFjY291bnQiOiJRdWVzdGlvbiJ9XX19XSwiYXJncyI6W119LHsibmFtZSI6ImluaXRfY29uZmlnIiwiZGlzY3JpbWluYXRvciI6WzIzLDIzNSwxMTUsMjMyLDE2OCw5NiwxLDIzMV0sImFjY291bnRzIjpbeyJuYW1lIjoiY29uZmlnIiwid3JpdGFibGUiOnRydWUsInBkYSI6eyJzZWVkcyI6W3sia2luZCI6ImNvbnN0IiwidmFsdWUiOls5OSwxMTEsMTEwLDEwMiwxMDUsMTAzXX1dfX0seyJuYW1lIjoiYWRtaW4iLCJ3cml0YWJsZSI6dHJ1ZSwic2lnbmVyIjp0cnVlfSx7Im5hbWUiOiJzeXN0ZW1fcHJvZ3JhbSIsImFkZHJlc3MiOiIxMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMSJ9XSwiYXJncyI6W3sibmFtZSI6InJlcG9ydGVycyIsInR5cGUiOnsidmVjIjoicHVia2V5In19LHsibmFtZSI6InF1b3J1bSIsInR5cGUiOiJ1OCJ9LHsibmFtZSI6ImRpc3B1dGVfd2luZG93IiwidHlwZSI6Imk2NCJ9LHsibmFtZSI6ImRpc3B1dGVfYm9uZCIsInR5cGUiOiJ1NjQifV19LHsibmFtZSI6Im9uX3JlcG9ydCIsImRvY3MiOlsiQ2hhaW5saW5rIENSRSByZWNlaXZlci4gVGhlIEtleXN0b25lIEZvcndhcmRlciB2ZXJpZmllcyB0aGUgRE9OJ3Mgc2lnbmF0dXJlcywgdGhlbiBjYWxscyIsInRoaXMgd2l0aCBpdHMgcGVyLXJlY2VpdmVyIFBEQSBhcyBzaWduZXIuIFRoYXQgUERBIGlzIHJlZ2lzdGVyZWQgYXMgb25lIHJlcG9ydGVyLCBzbyBhIiwiQ1JFIHdvcmtmbG93J3Mgdm90ZSBjb3VudHMgZXhhY3RseSBsaWtlIGFueSBvdGhlciByZXBvcnRlcidzLiIsImByZXBvcnRgID0gYm9yc2goQ3JlVm90ZSB7IG91dGNvbWU6IHU2NCB9KTsgYWNjb3VudHMgYWZ0ZXIgdGhlIHR3byBmb3J3YXJkZXIgYWNjb3VudHM6IiwiY29uZmlnLCBxdWVzdGlvbiwgZGlzcHV0ZXIsIHRyZWFzdXJ5LiJdLCJkaXNjcmltaW5hdG9yIjpbMjE0LDE3MywxOCwyMjEsMTczLDE0OCwxNTEsMjA4XSwiYWNjb3VudHMiOlt7Im5hbWUiOiJzdGF0ZSJ9LHsibmFtZSI6ImZvcndhcmRlcl9hdXRob3JpdHkiLCJkb2NzIjpbIlBEQSBbXCJmb3J3YXJkZXJcIiwgc3RhdGUsIHRoaXMgcHJvZ3JhbV0gb2YgdGhlIGZvcndhcmRlciBwcm9ncmFtLCBzaWduZWQgYnkgaXRzIENQSS4iXSwic2lnbmVyIjp0cnVlfSx7Im5hbWUiOiJjb25maWciLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6InF1ZXN0aW9uIiwid3JpdGFibGUiOnRydWUsInBkYSI6eyJzZWVkcyI6W3sia2luZCI6ImNvbnN0IiwidmFsdWUiOlsxMTMsMTE3LDEwMSwxMTUsMTE2LDEwNSwxMTEsMTEwXX0seyJraW5kIjoiYWNjb3VudCIsInBhdGgiOiJxdWVzdGlvbi5pZCIsImFjY291bnQiOiJRdWVzdGlvbiJ9XX19LHsibmFtZSI6ImRpc3B1dGVyIiwid3JpdGFibGUiOnRydWV9LHsibmFtZSI6InRyZWFzdXJ5Iiwid3JpdGFibGUiOnRydWV9XSwiYXJncyI6W3sibmFtZSI6Il9tZXRhZGF0YSIsInR5cGUiOiJieXRlcyJ9LHsibmFtZSI6InJlcG9ydCIsInR5cGUiOiJieXRlcyJ9XX0seyJuYW1lIjoic2V0X3BhcmFtcyIsImRpc2NyaW1pbmF0b3IiOlsyNywyMzQsMTc4LDUyLDE0NywyLDE4NywxNDFdLCJhY2NvdW50cyI6W3sibmFtZSI6ImNvbmZpZyIsIndyaXRhYmxlIjp0cnVlLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6ImFkbWluIiwic2lnbmVyIjp0cnVlLCJyZWxhdGlvbnMiOlsiY29uZmlnIl19XSwiYXJncyI6W3sibmFtZSI6ImRpc3B1dGVfd2luZG93IiwidHlwZSI6Imk2NCJ9LHsibmFtZSI6ImRpc3B1dGVfYm9uZCIsInR5cGUiOiJ1NjQifSx7Im5hbWUiOiJ0cmVhc3VyeSIsInR5cGUiOiJwdWJrZXkifV19LHsibmFtZSI6InNldF9yZXBvcnRlcnMiLCJkaXNjcmltaW5hdG9yIjpbMTUsMTQsNzEsMTA2LDQ1LDQyLDI0NCwyMzhdLCJhY2NvdW50cyI6W3sibmFtZSI6ImNvbmZpZyIsIndyaXRhYmxlIjp0cnVlLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6ImFkbWluIiwic2lnbmVyIjp0cnVlLCJyZWxhdGlvbnMiOlsiY29uZmlnIl19XSwiYXJncyI6W3sibmFtZSI6InJlcG9ydGVycyIsInR5cGUiOnsidmVjIjoicHVia2V5In19LHsibmFtZSI6InF1b3J1bSIsInR5cGUiOiJ1OCJ9XX0seyJuYW1lIjoidXBzZXJ0X2ZpeHR1cmUiLCJkaXNjcmltaW5hdG9yIjpbNjMsOTcsMjA3LDIwNCw2LDIzNiwxMDMsMTYzXSwiYWNjb3VudHMiOlt7Im5hbWUiOiJjb25maWciLCJwZGEiOnsic2VlZHMiOlt7ImtpbmQiOiJjb25zdCIsInZhbHVlIjpbOTksMTExLDExMCwxMDIsMTA1LDEwM119XX19LHsibmFtZSI6ImZpeHR1cmUiLCJ3cml0YWJsZSI6dHJ1ZSwicGRhIjp7InNlZWRzIjpbeyJraW5kIjoiY29uc3QiLCJ2YWx1ZSI6WzEwMiwxMDUsMTIwLDExNiwxMTcsMTE0LDEwMV19LHsia2luZCI6ImFyZyIsInBhdGgiOiJmaXh0dXJlX2lkIn1dfX0seyJuYW1lIjoicmVwb3J0ZXIiLCJ3cml0YWJsZSI6dHJ1ZSwic2lnbmVyIjp0cnVlfSx7Im5hbWUiOiJzeXN0ZW1fcHJvZ3JhbSIsImFkZHJlc3MiOiIxMTExMTExMTExMTExMTExMTExMTExMTExMTExMTExMSJ9XSwiYXJncyI6W3sibmFtZSI6ImZpeHR1cmVfaWQiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoibGVhZ3VlIiwidHlwZSI6InUzMiJ9LHsibmFtZSI6InNlYXNvbiIsInR5cGUiOiJ1MTYifSx7Im5hbWUiOiJob21lIiwidHlwZSI6InUzMiJ9LHsibmFtZSI6ImF3YXkiLCJ0eXBlIjoidTMyIn0seyJuYW1lIjoia2lja29mZiIsInR5cGUiOiJpNjQifV19LHsibmFtZSI6InZvdGUiLCJkaXNjcmltaW5hdG9yIjpbMjI3LDExMCwxNTUsMjMsMTM2LDEyNiwxNzIsMjVdLCJhY2NvdW50cyI6W3sibmFtZSI6ImNvbmZpZyIsInBkYSI6eyJzZWVkcyI6W3sia2luZCI6ImNvbnN0IiwidmFsdWUiOls5OSwxMTEsMTEwLDEwMiwxMDUsMTAzXX1dfX0seyJuYW1lIjoicXVlc3Rpb24iLCJ3cml0YWJsZSI6dHJ1ZSwicGRhIjp7InNlZWRzIjpbeyJraW5kIjoiY29uc3QiLCJ2YWx1ZSI6WzExMywxMTcsMTAxLDExNSwxMTYsMTA1LDExMSwxMTBdfSx7ImtpbmQiOiJhY2NvdW50IiwicGF0aCI6InF1ZXN0aW9uLmlkIiwiYWNjb3VudCI6IlF1ZXN0aW9uIn1dfX0seyJuYW1lIjoicmVwb3J0ZXIiLCJzaWduZXIiOnRydWV9LHsibmFtZSI6ImRpc3B1dGVyIiwid3JpdGFibGUiOnRydWV9LHsibmFtZSI6InRyZWFzdXJ5Iiwid3JpdGFibGUiOnRydWV9XSwiYXJncyI6W3sibmFtZSI6Im91dGNvbWUiLCJ0eXBlIjoidTY0In1dfV0sImFjY291bnRzIjpbeyJuYW1lIjoiRml4dHVyZSIsImRpc2NyaW1pbmF0b3IiOls0NiwyNTQsMjQsNDMsNDAsNDQsMTQxLDE5N119LHsibmFtZSI6IlF1ZXN0aW9uIiwiZGlzY3JpbWluYXRvciI6WzExMSwyMiwxNTAsMjIwLDE4MSwxMjIsMTE4LDEyN119LHsibmFtZSI6IlJlc29sdmVyQ29uZmlnIiwiZGlzY3JpbWluYXRvciI6WzIwNCw2MywxNjEsMjE0LDE1NSw2MSwxODgsMTc2XX1dLCJldmVudHMiOlt7Im5hbWUiOiJEaXNwdXRlZCIsImRpc2NyaW1pbmF0b3IiOlsxODYsMjM1LDkxLDIwOSwxNDgsOTMsMTUyLDIxN119LHsibmFtZSI6IkZpbmFsaXplZCIsImRpc2NyaW1pbmF0b3IiOls0LDc3LDI0Miw4MCwyMCwxNTIsMjQ3LDI1Ml19LHsibmFtZSI6IkZpeHR1cmVVcHNlcnRlZCIsImRpc2NyaW1pbmF0b3IiOlsyLDIyNSwyNSwyNDUsMTMyLDE2MSw5MSw0Ml19LHsibmFtZSI6IlByb3Bvc2VkIiwiZGlzY3JpbWluYXRvciI6WzIxNiwzNywxMzgsMTQxLDEzMCwyMDgsMTgwLDE1M119LHsibmFtZSI6IlF1ZXN0aW9uQ3JlYXRlZCIsImRpc2NyaW1pbmF0b3IiOlszNCwxMjcsMTY3LDIxNywyMTYsMTQxLDE1MSwyMDVdfSx7Im5hbWUiOiJSZXBvcnRlcnNTZXQiLCJkaXNjcmltaW5hdG9yIjpbMTAwLDIwMywyMTMsMTY3LDIwNiwyMjEsMjI5LDExXX0seyJuYW1lIjoiVm90ZWQiLCJkaXNjcmltaW5hdG9yIjpbMTg5LDc0LDEwMSwxMjcsMTA5LDIxNCw5NSwxMzBdfV0sImVycm9ycyI6W3siY29kZSI6NjAwMCwibmFtZSI6Ik5vdFJlcG9ydGVyIiwibXNnIjoiTm90IGEgcmVwb3J0ZXIifSx7ImNvZGUiOjYwMDEsIm5hbWUiOiJCYWRQYXJhbXMiLCJtc2ciOiJCYWQgcGFyYW1ldGVycyJ9LHsiY29kZSI6NjAwMiwibmFtZSI6IlJ1bGVUb29Mb25nIiwibXNnIjoiUnVsZSB0b28gbG9uZyJ9LHsiY29kZSI6NjAwMywibmFtZSI6Ik5vdFZvdGluZyIsIm1zZyI6IlF1ZXN0aW9uIGlzIG5vdCB0YWtpbmcgdm90ZXMifSx7ImNvZGUiOjYwMDQsIm5hbWUiOiJUb29FYXJseSIsIm1zZyI6IlRvbyBlYXJseSB0byByZXNvbHZlIn0seyJjb2RlIjo2MDA1LCJuYW1lIjoiQmFkT3V0Y29tZSIsIm1zZyI6Ik91dGNvbWUgbm90IHZhbGlkIGZvciB0aGlzIHF1ZXN0aW9uIGtpbmQifSx7ImNvZGUiOjYwMDYsIm5hbWUiOiJOb3RQcm9wb3NlZCIsIm1zZyI6IlF1ZXN0aW9uIGhhcyBubyBwcm9wb3NlZCBvdXRjb21lIn0seyJjb2RlIjo2MDA3LCJuYW1lIjoiV2luZG93Q2xvc2VkIiwibXNnIjoiRGlzcHV0ZSB3aW5kb3cgaGFzIGNsb3NlZCJ9LHsiY29kZSI6NjAwOCwibmFtZSI6IldpbmRvd09wZW4iLCJtc2ciOiJEaXNwdXRlIHdpbmRvdyBpcyBzdGlsbCBvcGVuIn1dLCJ0eXBlcyI6W3sibmFtZSI6IkRpc3B1dGVkIiwidHlwZSI6eyJraW5kIjoic3RydWN0IiwiZmllbGRzIjpbeyJuYW1lIjoicXVlc3Rpb24iLCJ0eXBlIjoicHVia2V5In0seyJuYW1lIjoiZGlzcHV0ZXIiLCJ0eXBlIjoicHVia2V5In0seyJuYW1lIjoicHJvcG9zZWQiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoiYm9uZCIsInR5cGUiOiJ1NjQifV19fSx7Im5hbWUiOiJGaW5hbGl6ZWQiLCJ0eXBlIjp7ImtpbmQiOiJzdHJ1Y3QiLCJmaWVsZHMiOlt7Im5hbWUiOiJxdWVzdGlvbiIsInR5cGUiOiJwdWJrZXkifSx7Im5hbWUiOiJvdXRjb21lIiwidHlwZSI6InU2NCJ9LHsibmFtZSI6ImRpc3B1dGVkIiwidHlwZSI6ImJvb2wifV19fSx7Im5hbWUiOiJGaXh0dXJlIiwidHlwZSI6eyJraW5kIjoic3RydWN0IiwiZmllbGRzIjpbeyJuYW1lIjoiZml4dHVyZV9pZCIsInR5cGUiOiJ1NjQifSx7Im5hbWUiOiJsZWFndWUiLCJ0eXBlIjoidTMyIn0seyJuYW1lIjoic2Vhc29uIiwidHlwZSI6InUxNiJ9LHsibmFtZSI6ImhvbWUiLCJ0eXBlIjoidTMyIn0seyJuYW1lIjoiYXdheSIsInR5cGUiOiJ1MzIifSx7Im5hbWUiOiJraWNrb2ZmIiwidHlwZSI6Imk2NCJ9LHsibmFtZSI6InVwZGF0ZWRfYXQiLCJ0eXBlIjoiaTY0In0seyJuYW1lIjoiYnVtcCIsInR5cGUiOiJ1OCJ9XX19LHsibmFtZSI6IkZpeHR1cmVVcHNlcnRlZCIsInR5cGUiOnsia2luZCI6InN0cnVjdCIsImZpZWxkcyI6W3sibmFtZSI6ImZpeHR1cmVfaWQiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoia2lja29mZiIsInR5cGUiOiJpNjQifV19fSx7Im5hbWUiOiJQcm9wb3NlZCIsInR5cGUiOnsia2luZCI6InN0cnVjdCIsImZpZWxkcyI6W3sibmFtZSI6InF1ZXN0aW9uIiwidHlwZSI6InB1YmtleSJ9LHsibmFtZSI6Im91dGNvbWUiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoiY2xvc2VzX2F0IiwidHlwZSI6Imk2NCJ9XX19LHsibmFtZSI6IlF1ZXN0aW9uIiwidHlwZSI6eyJraW5kIjoic3RydWN0IiwiZmllbGRzIjpbeyJuYW1lIjoiaWQiLCJ0eXBlIjp7ImFycmF5IjpbInU4IiwzMl19fSx7Im5hbWUiOiJjcmVhdG9yIiwidHlwZSI6InB1YmtleSJ9LHsibmFtZSI6ImtpbmQiLCJ0eXBlIjoidTgifSx7Im5hbWUiOiJmaXh0dXJlX2lkIiwidHlwZSI6InU2NCJ9LHsibmFtZSI6Im5vdF9iZWZvcmUiLCJ0eXBlIjoiaTY0In0seyJuYW1lIjoiY3JlYXRlZF9hdCIsInR5cGUiOiJpNjQifSx7Im5hbWUiOiJzdGF0ZSIsInR5cGUiOiJ1OCJ9LHsibmFtZSI6InJvdW5kIiwidHlwZSI6InU4In0seyJuYW1lIjoib3V0Y29tZSIsInR5cGUiOiJ1NjQifSx7Im5hbWUiOiJwcm9wb3NlZF9hdCIsInR5cGUiOiJpNjQifSx7Im5hbWUiOiJmaW5hbGl6ZWRfYXQiLCJ0eXBlIjoiaTY0In0seyJuYW1lIjoiZGlzcHV0ZXIiLCJ0eXBlIjoicHVia2V5In0seyJuYW1lIjoiYm9uZCIsInR5cGUiOiJ1NjQifSx7Im5hbWUiOiJidW1wIiwidHlwZSI6InU4In0seyJuYW1lIjoidm90ZXMiLCJ0eXBlIjp7InZlYyI6eyJkZWZpbmVkIjp7Im5hbWUiOiJWb3RlUmVjb3JkIn19fX0seyJuYW1lIjoicnVsZSIsInR5cGUiOiJzdHJpbmcifV19fSx7Im5hbWUiOiJRdWVzdGlvbkNyZWF0ZWQiLCJ0eXBlIjp7ImtpbmQiOiJzdHJ1Y3QiLCJmaWVsZHMiOlt7Im5hbWUiOiJxdWVzdGlvbiIsInR5cGUiOiJwdWJrZXkifSx7Im5hbWUiOiJpZCIsInR5cGUiOnsiYXJyYXkiOlsidTgiLDMyXX19LHsibmFtZSI6ImtpbmQiLCJ0eXBlIjoidTgifSx7Im5hbWUiOiJmaXh0dXJlX2lkIiwidHlwZSI6InU2NCJ9LHsibmFtZSI6Im5vdF9iZWZvcmUiLCJ0eXBlIjoiaTY0In1dfX0seyJuYW1lIjoiUmVwb3J0ZXJzU2V0IiwidHlwZSI6eyJraW5kIjoic3RydWN0IiwiZmllbGRzIjpbeyJuYW1lIjoicmVwb3J0ZXJzIiwidHlwZSI6eyJ2ZWMiOiJwdWJrZXkifX0seyJuYW1lIjoicXVvcnVtIiwidHlwZSI6InU4In1dfX0seyJuYW1lIjoiUmVzb2x2ZXJDb25maWciLCJ0eXBlIjp7ImtpbmQiOiJzdHJ1Y3QiLCJmaWVsZHMiOlt7Im5hbWUiOiJhZG1pbiIsInR5cGUiOiJwdWJrZXkifSx7Im5hbWUiOiJyZXBvcnRlcnMiLCJ0eXBlIjp7InZlYyI6InB1YmtleSJ9fSx7Im5hbWUiOiJxdW9ydW0iLCJ0eXBlIjoidTgifSx7Im5hbWUiOiJkaXNwdXRlX3dpbmRvdyIsInR5cGUiOiJpNjQifSx7Im5hbWUiOiJkaXNwdXRlX2JvbmQiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoidHJlYXN1cnkiLCJ0eXBlIjoicHVia2V5In0seyJuYW1lIjoicXVlc3Rpb25fY291bnQiLCJ0eXBlIjoidTY0In0seyJuYW1lIjoiYnVtcCIsInR5cGUiOiJ1OCJ9XX19LHsibmFtZSI6IlZvdGVSZWNvcmQiLCJ0eXBlIjp7ImtpbmQiOiJzdHJ1Y3QiLCJmaWVsZHMiOlt7Im5hbWUiOiJyZXBvcnRlciIsInR5cGUiOiJwdWJrZXkifSx7Im5hbWUiOiJvdXRjb21lIiwidHlwZSI6InU2NCJ9XX19LHsibmFtZSI6IlZvdGVkIiwidHlwZSI6eyJraW5kIjoic3RydWN0IiwiZmllbGRzIjpbeyJuYW1lIjoicXVlc3Rpb24iLCJ0eXBlIjoicHVia2V5In0seyJuYW1lIjoicmVwb3J0ZXIiLCJ0eXBlIjoicHVia2V5In0seyJuYW1lIjoib3V0Y29tZSIsInR5cGUiOiJ1NjQifSx7Im5hbWUiOiJyb3VuZCIsInR5cGUiOiJ1OCJ9XX19LHsibmFtZSI6IkNyZVZvdGUiLCJkb2NzIjpbIlJlcG9ydCBwYXlsb2FkIG9mIG9uX3JlcG9ydDogYm9yc2goQ3JlVm90ZSkuIl0sInR5cGUiOnsia2luZCI6InN0cnVjdCIsImZpZWxkcyI6W3sibmFtZSI6Im91dGNvbWUiLCJ0eXBlIjoidTY0In1dfX1dfQ=='

const DISCRIMINATOR_SIZE = 8

const expectDiscriminator = (label: string, expected: Uint8Array, data: Uint8Array): Uint8Array => {
  if (data.length < DISCRIMINATOR_SIZE) {
    throw new Error(`${label}: data too short for discriminator (${data.length} bytes)`)
  }
  for (let i = 0; i < DISCRIMINATOR_SIZE; i++) {
    if (data[i] !== expected[i]) {
      throw new Error(`${label}: discriminator mismatch`)
    }
  }
  return data.subarray(DISCRIMINATOR_SIZE)
}

export type Disputed = {
  question: Address
  disputer: Address
  proposed: bigint
  bond: bigint
}

export const disputedCodec = getStructCodec([
  ['question', getAddressCodec()],
  ['disputer', getAddressCodec()],
  ['proposed', getU64Codec()],
  ['bond', getU64Codec()],
])

export type Finalized = {
  question: Address
  outcome: bigint
  disputed: boolean
}

export const finalizedCodec = getStructCodec([
  ['question', getAddressCodec()],
  ['outcome', getU64Codec()],
  ['disputed', getBooleanCodec()],
])

export type Fixture = {
  fixtureId: bigint
  league: number
  season: number
  home: number
  away: number
  kickoff: bigint
  updatedAt: bigint
  bump: number
}

export const fixtureCodec = getStructCodec([
  ['fixtureId', getU64Codec()],
  ['league', getU32Codec()],
  ['season', getU16Codec()],
  ['home', getU32Codec()],
  ['away', getU32Codec()],
  ['kickoff', getI64Codec()],
  ['updatedAt', getI64Codec()],
  ['bump', getU8Codec()],
])

export type FixtureUpserted = {
  fixtureId: bigint
  kickoff: bigint
}

export const fixtureUpsertedCodec = getStructCodec([
  ['fixtureId', getU64Codec()],
  ['kickoff', getI64Codec()],
])

export type Proposed = {
  question: Address
  outcome: bigint
  closesAt: bigint
}

export const proposedCodec = getStructCodec([
  ['question', getAddressCodec()],
  ['outcome', getU64Codec()],
  ['closesAt', getI64Codec()],
])

export type VoteRecord = {
  reporter: Address
  outcome: bigint
}

export const voteRecordCodec = getStructCodec([
  ['reporter', getAddressCodec()],
  ['outcome', getU64Codec()],
])

export type Question = {
  id: number[]
  creator: Address
  kind: number
  fixtureId: bigint
  notBefore: bigint
  createdAt: bigint
  state: number
  round: number
  outcome: bigint
  proposedAt: bigint
  finalizedAt: bigint
  disputer: Address
  bond: bigint
  bump: number
  votes: VoteRecord[]
  rule: string
}

export const questionCodec = getStructCodec([
  ['id', getArrayCodec(getU8Codec(), { size: 32 })],
  ['creator', getAddressCodec()],
  ['kind', getU8Codec()],
  ['fixtureId', getU64Codec()],
  ['notBefore', getI64Codec()],
  ['createdAt', getI64Codec()],
  ['state', getU8Codec()],
  ['round', getU8Codec()],
  ['outcome', getU64Codec()],
  ['proposedAt', getI64Codec()],
  ['finalizedAt', getI64Codec()],
  ['disputer', getAddressCodec()],
  ['bond', getU64Codec()],
  ['bump', getU8Codec()],
  ['votes', getArrayCodec(voteRecordCodec, { size: getU32Codec() })],
  ['rule', addCodecSizePrefix(getUtf8Codec(), getU32Codec())],
])

export type QuestionCreated = {
  question: Address
  id: number[]
  kind: number
  fixtureId: bigint
  notBefore: bigint
}

export const questionCreatedCodec = getStructCodec([
  ['question', getAddressCodec()],
  ['id', getArrayCodec(getU8Codec(), { size: 32 })],
  ['kind', getU8Codec()],
  ['fixtureId', getU64Codec()],
  ['notBefore', getI64Codec()],
])

export type ReportersSet = {
  reporters: Address[]
  quorum: number
}

export const reportersSetCodec = getStructCodec([
  ['reporters', getArrayCodec(getAddressCodec(), { size: getU32Codec() })],
  ['quorum', getU8Codec()],
])

export type ResolverConfig = {
  admin: Address
  reporters: Address[]
  quorum: number
  disputeWindow: bigint
  disputeBond: bigint
  treasury: Address
  questionCount: bigint
  bump: number
}

export const resolverConfigCodec = getStructCodec([
  ['admin', getAddressCodec()],
  ['reporters', getArrayCodec(getAddressCodec(), { size: getU32Codec() })],
  ['quorum', getU8Codec()],
  ['disputeWindow', getI64Codec()],
  ['disputeBond', getU64Codec()],
  ['treasury', getAddressCodec()],
  ['questionCount', getU64Codec()],
  ['bump', getU8Codec()],
])

export type Voted = {
  question: Address
  reporter: Address
  outcome: bigint
  round: number
}

export const votedCodec = getStructCodec([
  ['question', getAddressCodec()],
  ['reporter', getAddressCodec()],
  ['outcome', getU64Codec()],
  ['round', getU8Codec()],
])

export type CreVote = {
  outcome: bigint
}

export const creVoteCodec = getStructCodec([
  ['outcome', getU64Codec()],
])

export const ACCOUNT_FIXTURE_DISCRIMINATOR = new Uint8Array([46, 254, 24, 43, 40, 44, 141, 197])

/**
 * Decodes raw Fixture account data (with its 8-byte discriminator) into Fixture.
 * Pure helper — there is no read capability; obtain the account bytes elsewhere.
 */
export const decodeFixtureAccount = (data: Uint8Array): Fixture =>
  fixtureCodec.decode(expectDiscriminator('account Fixture', ACCOUNT_FIXTURE_DISCRIMINATOR, data)) as Fixture

export const ACCOUNT_QUESTION_DISCRIMINATOR = new Uint8Array([111, 22, 150, 220, 181, 122, 118, 127])

/**
 * Decodes raw Question account data (with its 8-byte discriminator) into Question.
 * Pure helper — there is no read capability; obtain the account bytes elsewhere.
 */
export const decodeQuestionAccount = (data: Uint8Array): Question =>
  questionCodec.decode(expectDiscriminator('account Question', ACCOUNT_QUESTION_DISCRIMINATOR, data)) as Question

export const ACCOUNT_RESOLVER_CONFIG_DISCRIMINATOR = new Uint8Array([204, 63, 161, 214, 155, 61, 188, 176])

/**
 * Decodes raw ResolverConfig account data (with its 8-byte discriminator) into ResolverConfig.
 * Pure helper — there is no read capability; obtain the account bytes elsewhere.
 */
export const decodeResolverConfigAccount = (data: Uint8Array): ResolverConfig =>
  resolverConfigCodec.decode(expectDiscriminator('account ResolverConfig', ACCOUNT_RESOLVER_CONFIG_DISCRIMINATOR, data)) as ResolverConfig

export const EVENT_DISPUTED_DISCRIMINATOR = new Uint8Array([186, 235, 91, 209, 148, 93, 152, 217])

/**
 * Decodes raw Disputed event data (with its 8-byte discriminator) into Disputed.
 */
export const decodeDisputedEvent = (data: Uint8Array): Disputed =>
  disputedCodec.decode(expectDiscriminator('event Disputed', EVENT_DISPUTED_DISCRIMINATOR, data)) as Disputed

export const EVENT_FINALIZED_DISCRIMINATOR = new Uint8Array([4, 77, 242, 80, 20, 152, 247, 252])

/**
 * Decodes raw Finalized event data (with its 8-byte discriminator) into Finalized.
 */
export const decodeFinalizedEvent = (data: Uint8Array): Finalized =>
  finalizedCodec.decode(expectDiscriminator('event Finalized', EVENT_FINALIZED_DISCRIMINATOR, data)) as Finalized

export const EVENT_FIXTURE_UPSERTED_DISCRIMINATOR = new Uint8Array([2, 225, 25, 245, 132, 161, 91, 42])

/**
 * Decodes raw FixtureUpserted event data (with its 8-byte discriminator) into FixtureUpserted.
 */
export const decodeFixtureUpsertedEvent = (data: Uint8Array): FixtureUpserted =>
  fixtureUpsertedCodec.decode(expectDiscriminator('event FixtureUpserted', EVENT_FIXTURE_UPSERTED_DISCRIMINATOR, data)) as FixtureUpserted

export const EVENT_PROPOSED_DISCRIMINATOR = new Uint8Array([216, 37, 138, 141, 130, 208, 180, 153])

/**
 * Decodes raw Proposed event data (with its 8-byte discriminator) into Proposed.
 */
export const decodeProposedEvent = (data: Uint8Array): Proposed =>
  proposedCodec.decode(expectDiscriminator('event Proposed', EVENT_PROPOSED_DISCRIMINATOR, data)) as Proposed

export const EVENT_QUESTION_CREATED_DISCRIMINATOR = new Uint8Array([34, 127, 167, 217, 216, 141, 151, 205])

/**
 * Decodes raw QuestionCreated event data (with its 8-byte discriminator) into QuestionCreated.
 */
export const decodeQuestionCreatedEvent = (data: Uint8Array): QuestionCreated =>
  questionCreatedCodec.decode(expectDiscriminator('event QuestionCreated', EVENT_QUESTION_CREATED_DISCRIMINATOR, data)) as QuestionCreated

export const EVENT_REPORTERS_SET_DISCRIMINATOR = new Uint8Array([100, 203, 213, 167, 206, 221, 229, 11])

/**
 * Decodes raw ReportersSet event data (with its 8-byte discriminator) into ReportersSet.
 */
export const decodeReportersSetEvent = (data: Uint8Array): ReportersSet =>
  reportersSetCodec.decode(expectDiscriminator('event ReportersSet', EVENT_REPORTERS_SET_DISCRIMINATOR, data)) as ReportersSet

export const EVENT_VOTED_DISCRIMINATOR = new Uint8Array([189, 74, 101, 127, 109, 214, 95, 130])

/**
 * Decodes raw Voted event data (with its 8-byte discriminator) into Voted.
 */
export const decodeVotedEvent = (data: Uint8Array): Voted =>
  votedCodec.decode(expectDiscriminator('event Voted', EVENT_VOTED_DISCRIMINATOR, data)) as Voted

export const parseAnyAccount = (data: Uint8Array): Fixture | Question | ResolverConfig => {
  const disc = data.subarray(0, DISCRIMINATOR_SIZE)
  const matches = (expected: Uint8Array) => expected.every((b, i) => disc[i] === b)
  if (matches(ACCOUNT_FIXTURE_DISCRIMINATOR)) return decodeFixtureAccount(data)
  if (matches(ACCOUNT_QUESTION_DISCRIMINATOR)) return decodeQuestionAccount(data)
  if (matches(ACCOUNT_RESOLVER_CONFIG_DISCRIMINATOR)) return decodeResolverConfigAccount(data)
  throw new Error(`unknown account discriminator: [${Array.from(disc).join(', ')}]`)
}

export const parseAnyEvent = (data: Uint8Array): Disputed | Finalized | FixtureUpserted | Proposed | QuestionCreated | ReportersSet | Voted => {
  const disc = data.subarray(0, DISCRIMINATOR_SIZE)
  const matches = (expected: Uint8Array) => expected.every((b, i) => disc[i] === b)
  if (matches(EVENT_DISPUTED_DISCRIMINATOR)) return decodeDisputedEvent(data)
  if (matches(EVENT_FINALIZED_DISCRIMINATOR)) return decodeFinalizedEvent(data)
  if (matches(EVENT_FIXTURE_UPSERTED_DISCRIMINATOR)) return decodeFixtureUpsertedEvent(data)
  if (matches(EVENT_PROPOSED_DISCRIMINATOR)) return decodeProposedEvent(data)
  if (matches(EVENT_QUESTION_CREATED_DISCRIMINATOR)) return decodeQuestionCreatedEvent(data)
  if (matches(EVENT_REPORTERS_SET_DISCRIMINATOR)) return decodeReportersSetEvent(data)
  if (matches(EVENT_VOTED_DISCRIMINATOR)) return decodeVotedEvent(data)
  throw new Error(`unknown event discriminator: [${Array.from(disc).join(', ')}]`)
}

/**
 * Optional filter values for Disputed log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type DisputedFilters = {
  question?: Address | null
  disputer?: Address | null
  proposed?: bigint | null
  bond?: bigint | null
}

export const encodeDisputedSubkeys = (filters: DisputedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for Disputed; provide a single filter row')
  }
  const questionComparers: SolanaValueComparatorJson[] = []
  const disputerComparers: SolanaValueComparatorJson[] = []
  const proposedComparers: SolanaValueComparatorJson[] = []
  const bondComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.question != null) {
      questionComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.question)),
      })
    }
    if (f.disputer != null) {
      disputerComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.disputer)),
      })
    }
    if (f.proposed != null) {
      proposedComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.proposed)),
      })
    }
    if (f.bond != null) {
      bondComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.bond)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (questionComparers.length > 0) {
    subkeys.push({ path: ['Question'], comparers: questionComparers })
  }
  if (disputerComparers.length > 0) {
    subkeys.push({ path: ['Disputer'], comparers: disputerComparers })
  }
  if (proposedComparers.length > 0) {
    subkeys.push({ path: ['Proposed'], comparers: proposedComparers })
  }
  if (bondComparers.length > 0) {
    subkeys.push({ path: ['Bond'], comparers: bondComparers })
  }
  return subkeys
}

/**
 * Optional filter values for Finalized log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type FinalizedFilters = {
  question?: Address | null
  outcome?: bigint | null
}

export const encodeFinalizedSubkeys = (filters: FinalizedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for Finalized; provide a single filter row')
  }
  const questionComparers: SolanaValueComparatorJson[] = []
  const outcomeComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.question != null) {
      questionComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.question)),
      })
    }
    if (f.outcome != null) {
      outcomeComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.outcome)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (questionComparers.length > 0) {
    subkeys.push({ path: ['Question'], comparers: questionComparers })
  }
  if (outcomeComparers.length > 0) {
    subkeys.push({ path: ['Outcome'], comparers: outcomeComparers })
  }
  return subkeys
}

/**
 * Optional filter values for FixtureUpserted log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type FixtureUpsertedFilters = {
  fixtureId?: bigint | null
  kickoff?: bigint | null
}

export const encodeFixtureUpsertedSubkeys = (filters: FixtureUpsertedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for FixtureUpserted; provide a single filter row')
  }
  const fixtureIdComparers: SolanaValueComparatorJson[] = []
  const kickoffComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.fixtureId != null) {
      fixtureIdComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.fixtureId)),
      })
    }
    if (f.kickoff != null) {
      kickoffComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.kickoff)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (fixtureIdComparers.length > 0) {
    subkeys.push({ path: ['FixtureId'], comparers: fixtureIdComparers })
  }
  if (kickoffComparers.length > 0) {
    subkeys.push({ path: ['Kickoff'], comparers: kickoffComparers })
  }
  return subkeys
}

/**
 * Optional filter values for Proposed log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type ProposedFilters = {
  question?: Address | null
  outcome?: bigint | null
  closesAt?: bigint | null
}

export const encodeProposedSubkeys = (filters: ProposedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for Proposed; provide a single filter row')
  }
  const questionComparers: SolanaValueComparatorJson[] = []
  const outcomeComparers: SolanaValueComparatorJson[] = []
  const closesAtComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.question != null) {
      questionComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.question)),
      })
    }
    if (f.outcome != null) {
      outcomeComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.outcome)),
      })
    }
    if (f.closesAt != null) {
      closesAtComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.closesAt)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (questionComparers.length > 0) {
    subkeys.push({ path: ['Question'], comparers: questionComparers })
  }
  if (outcomeComparers.length > 0) {
    subkeys.push({ path: ['Outcome'], comparers: outcomeComparers })
  }
  if (closesAtComparers.length > 0) {
    subkeys.push({ path: ['ClosesAt'], comparers: closesAtComparers })
  }
  return subkeys
}

/**
 * Optional filter values for QuestionCreated log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type QuestionCreatedFilters = {
  question?: Address | null
  kind?: number | null
  fixtureId?: bigint | null
  notBefore?: bigint | null
}

export const encodeQuestionCreatedSubkeys = (filters: QuestionCreatedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for QuestionCreated; provide a single filter row')
  }
  const questionComparers: SolanaValueComparatorJson[] = []
  const kindComparers: SolanaValueComparatorJson[] = []
  const fixtureIdComparers: SolanaValueComparatorJson[] = []
  const notBeforeComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.question != null) {
      questionComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.question)),
      })
    }
    if (f.kind != null) {
      kindComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.kind)),
      })
    }
    if (f.fixtureId != null) {
      fixtureIdComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.fixtureId)),
      })
    }
    if (f.notBefore != null) {
      notBeforeComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.notBefore)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (questionComparers.length > 0) {
    subkeys.push({ path: ['Question'], comparers: questionComparers })
  }
  if (kindComparers.length > 0) {
    subkeys.push({ path: ['Kind'], comparers: kindComparers })
  }
  if (fixtureIdComparers.length > 0) {
    subkeys.push({ path: ['FixtureId'], comparers: fixtureIdComparers })
  }
  if (notBeforeComparers.length > 0) {
    subkeys.push({ path: ['NotBefore'], comparers: notBeforeComparers })
  }
  return subkeys
}

/**
 * Optional filter values for ReportersSet log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type ReportersSetFilters = {
  quorum?: number | null
}

export const encodeReportersSetSubkeys = (filters: ReportersSetFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for ReportersSet; provide a single filter row')
  }
  const quorumComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.quorum != null) {
      quorumComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.quorum)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (quorumComparers.length > 0) {
    subkeys.push({ path: ['Quorum'], comparers: quorumComparers })
  }
  return subkeys
}

/**
 * Optional filter values for Voted log triggers. Set fields in one row to
 * AND those predicates. Multiple rows are OR alternatives, but current trigger
 * configuration supports only a single row. Leave unset for wildcard. Only top-level
 * scalar fields with supported subkey encodings are auto-filterable — nested
 * structs, vecs, arrays, bool, u128, and i128 need a manual SubkeyConfig.
 */
export type VotedFilters = {
  question?: Address | null
  reporter?: Address | null
  outcome?: bigint | null
  round?: number | null
}

export const encodeVotedSubkeys = (filters: VotedFilters[]): SolanaSubkeyConfigJson[] => {
  if (filters.length > 1) {
    throw new Error('multiple filter rows are not supported for Voted; provide a single filter row')
  }
  const questionComparers: SolanaValueComparatorJson[] = []
  const reporterComparers: SolanaValueComparatorJson[] = []
  const outcomeComparers: SolanaValueComparatorJson[] = []
  const roundComparers: SolanaValueComparatorJson[] = []
  for (const f of filters) {
    if (f.question != null) {
      questionComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.question)),
      })
    }
    if (f.reporter != null) {
      reporterComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(solanaAddressToBytes(f.reporter)),
      })
    }
    if (f.outcome != null) {
      outcomeComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.outcome)),
      })
    }
    if (f.round != null) {
      roundComparers.push({
        operator: 'COMPARISON_OPERATOR_EQ',
        value: bytesToBase64(prepareSubkeyValue(f.round)),
      })
    }
  }
  const subkeys: SolanaSubkeyConfigJson[] = []
  if (questionComparers.length > 0) {
    subkeys.push({ path: ['Question'], comparers: questionComparers })
  }
  if (reporterComparers.length > 0) {
    subkeys.push({ path: ['Reporter'], comparers: reporterComparers })
  }
  if (outcomeComparers.length > 0) {
    subkeys.push({ path: ['Outcome'], comparers: outcomeComparers })
  }
  if (roundComparers.length > 0) {
    subkeys.push({ path: ['Round'], comparers: roundComparers })
  }
  return subkeys
}

export class TerraceResolver {
  readonly programId: Uint8Array

  // The program ID is baked into the IDL, so it defaults to the generated
  // const — unlike EVM bindings where the address is a runtime value.
  constructor(
    private readonly client: SolanaClient,
    programId: string | Uint8Array = TERRACE_RESOLVER_PROGRAM_ID,
  ) {
    this.programId = typeof programId === 'string' ? solanaAddressToBytes(programId) : programId
  }

  /**
   * Publishes a pre-encoded Borsh payload through the CRE signer to this
   * program's on_report entrypoint via the keystone-forwarder.
   *
   * remainingAccounts must follow the keystone-forwarder account layout:
   *   - Index 0: forwarderState – the forwarder program's state account.
   *   - Index 1: forwarderAuthority – PDA derived from seeds
   *     ["forwarder", forwarderState, receiverProgram] under the forwarder program ID.
   *   - Index 2+: receiver-specific accounts required by the target program.
   *
   * The full account list is hashed (via calculateAccountsHash) into the report.
   * The on-chain forwarder strips indices 0 and 1 before CPI-ing into the
   * receiver, so they must be present and correctly ordered.
   */
  writeReport(
    runtime: Runtime<unknown>,
    payload: Uint8Array,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    const report = runtime
      .report(
        prepareSolanaReportRequest(
          encodeForwarderReport({
            accountHash: calculateAccountsHash(remainingAccounts),
            payload,
          }),
        ),
      )
      .result()

    return this.client
      .writeReport(runtime, {
        remainingAccounts: solanaAccountMetasToJson(remainingAccounts),
        receiver: bytesToHex(this.programId),
        computeConfig,
        report,
      })
      .result()
  }

  /**
   * Publishes a Borsh Vec of pre-encoded element payloads (mirrors Go's
   * WriteReportFromBorshEncodedVec). Each element must already be fully
   * serialized for one Vec item on the wire.
   */
  writeReportFromBorshEncodedVec(
    runtime: Runtime<unknown>,
    elementPayloads: Uint8Array[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, encodeBorshVecU32(elementPayloads), remainingAccounts, computeConfig)
  }

  writeReportFromDisputed(
    runtime: Runtime<unknown>,
    input: Disputed,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(disputedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromDisputeds(
    runtime: Runtime<unknown>,
    inputs: Disputed[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(disputedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromFinalized(
    runtime: Runtime<unknown>,
    input: Finalized,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(finalizedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromFinalizeds(
    runtime: Runtime<unknown>,
    inputs: Finalized[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(finalizedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromFixture(
    runtime: Runtime<unknown>,
    input: Fixture,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(fixtureCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromFixtures(
    runtime: Runtime<unknown>,
    inputs: Fixture[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(fixtureCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromFixtureUpserted(
    runtime: Runtime<unknown>,
    input: FixtureUpserted,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(fixtureUpsertedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromFixtureUpserteds(
    runtime: Runtime<unknown>,
    inputs: FixtureUpserted[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(fixtureUpsertedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromProposed(
    runtime: Runtime<unknown>,
    input: Proposed,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(proposedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromProposeds(
    runtime: Runtime<unknown>,
    inputs: Proposed[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(proposedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromVoteRecord(
    runtime: Runtime<unknown>,
    input: VoteRecord,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(voteRecordCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromVoteRecords(
    runtime: Runtime<unknown>,
    inputs: VoteRecord[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(voteRecordCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromQuestion(
    runtime: Runtime<unknown>,
    input: Question,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(questionCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromQuestions(
    runtime: Runtime<unknown>,
    inputs: Question[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(questionCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromQuestionCreated(
    runtime: Runtime<unknown>,
    input: QuestionCreated,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(questionCreatedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromQuestionCreateds(
    runtime: Runtime<unknown>,
    inputs: QuestionCreated[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(questionCreatedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromReportersSet(
    runtime: Runtime<unknown>,
    input: ReportersSet,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(reportersSetCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromReportersSets(
    runtime: Runtime<unknown>,
    inputs: ReportersSet[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(reportersSetCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromResolverConfig(
    runtime: Runtime<unknown>,
    input: ResolverConfig,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(resolverConfigCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromResolverConfigs(
    runtime: Runtime<unknown>,
    inputs: ResolverConfig[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(resolverConfigCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromVoted(
    runtime: Runtime<unknown>,
    input: Voted,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(votedCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromVoteds(
    runtime: Runtime<unknown>,
    inputs: Voted[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(votedCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  writeReportFromCreVote(
    runtime: Runtime<unknown>,
    input: CreVote,
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReport(runtime, new Uint8Array(creVoteCodec.encode(input)), remainingAccounts, computeConfig)
  }

  writeReportFromCreVotes(
    runtime: Runtime<unknown>,
    inputs: CreVote[],
    remainingAccounts: SolanaAccountMeta[],
    computeConfig?: SolanaComputeConfig,
  ) {
    return this.writeReportFromBorshEncodedVec(
      runtime,
      inputs.map((input) => new Uint8Array(creVoteCodec.encode(input))),
      remainingAccounts,
      computeConfig,
    )
  }

  /**
   * Registers a typed log trigger for Disputed events. The trigger
   * output is adapted to the decoded Disputed data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerDisputedLog(
    filterName: string,
    filters: DisputedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<Disputed>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'Disputed',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeDisputedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeDisputedEvent(log.data),
    }))
  }

  /**
   * Registers a typed log trigger for Finalized events. The trigger
   * output is adapted to the decoded Finalized data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerFinalizedLog(
    filterName: string,
    filters: FinalizedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<Finalized>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'Finalized',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeFinalizedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeFinalizedEvent(log.data),
    }))
  }

  /**
   * Registers a typed log trigger for FixtureUpserted events. The trigger
   * output is adapted to the decoded FixtureUpserted data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerFixtureUpsertedLog(
    filterName: string,
    filters: FixtureUpsertedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<FixtureUpserted>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'FixtureUpserted',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeFixtureUpsertedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeFixtureUpsertedEvent(log.data),
    }))
  }

  /**
   * Registers a typed log trigger for Proposed events. The trigger
   * output is adapted to the decoded Proposed data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerProposedLog(
    filterName: string,
    filters: ProposedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<Proposed>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'Proposed',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeProposedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeProposedEvent(log.data),
    }))
  }

  /**
   * Registers a typed log trigger for QuestionCreated events. The trigger
   * output is adapted to the decoded QuestionCreated data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerQuestionCreatedLog(
    filterName: string,
    filters: QuestionCreatedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<QuestionCreated>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'QuestionCreated',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeQuestionCreatedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeQuestionCreatedEvent(log.data),
    }))
  }

  /**
   * Registers a typed log trigger for ReportersSet events. The trigger
   * output is adapted to the decoded ReportersSet data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerReportersSetLog(
    filterName: string,
    filters: ReportersSetFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<ReportersSet>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'ReportersSet',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeReportersSetSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeReportersSetEvent(log.data),
    }))
  }

  /**
   * Registers a typed log trigger for Voted events. The trigger
   * output is adapted to the decoded Voted data alongside the raw log.
   * Pass opts.cpi for events emitted via Anchor's emit_cpi!.
   */
  logTriggerVotedLog(
    filterName: string,
    filters: VotedFilters[] = [],
    opts?: SolanaLogTriggerOptions,
  ): Trigger<SolanaLog, SolanaDecodedLog<Voted>> {
    const config: SolanaFilterLogTriggerRequestJson = {
      name: filterName,
      address: bytesToBase64(this.programId),
      eventName: 'Voted',
      contractIdlJson: TERRACE_RESOLVER_IDL_BASE64,
      subkeys: encodeVotedSubkeys(filters),
    }
    if (opts?.cpi) {
      config.cpiFilterConfig = anchorCPILogTriggerConfig(this.programId)
    }
    return adaptTrigger(this.client.logTrigger(config), (log) => ({
      log,
      data: decodeVotedEvent(log.data),
    }))
  }
}
