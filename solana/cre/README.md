# Terrace Resolver: Chainlink CRE reporter (Solana)

A Chainlink CRE workflow that is one reporter of the Terrace Resolver
(`Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja`). Every 5 minutes it:

1. reads the resolver config and every fixture `Question` in state Open or Disputed through the Solana read
   capability (`getProgramAccounts` with memcmp filters on discriminator, kind and state), plus any
   `fixtureIds` listed in config;
2. keeps the questions that are due (`not_before` passed) and that this workflow hasn't voted on this round;
3. fetches their results from API-Football. Each node fetches on its own, and the DON must agree on an
   identical answer;
4. writes one report per finished or called-off match through the Keystone Forwarder, which CPIs
   `on_report` with `borsh(CreVote { outcome })`.

The forwarder's per-receiver PDA, `["forwarder", forwarderState, resolver]` under the forwarder program,
is registered as a reporter by `solana/tests/init-devnet.ts`. Its vote counts like any other reporter's.

Outcomes: `1<<32 | home<<8 | away` (90-minute score, so extra time and penalties aren't counted), or
VOID (`2^64-1`) for CANC/AWD/WO. PST and ABD matches wait.

## Layout

| Path | What |
| --- | --- |
| `project.yaml`, `secrets.yaml` | Solana devnet RPC per target, and the `RESULTS_API_KEY` secret |
| `settlement/main.ts` | the workflow |
| `settlement/resolver.ts` | PDAs, question id, outcome encoding, API-Football summary (wasm-safe) |
| `settlement/contracts/solana/src/idl/terrace_resolver.json` | the resolver IDL, plus a `CreVote` type so the generator emits `writeReportFromCreVote` (Anchor leaves it out because `on_report` takes raw bytes) |
| `settlement/contracts/solana/ts/generated/` | `cre generate-bindings solana` output |
| `settlement/recorded.json` | a recorded API-Football response (fixture 1208021, Man Utd 1-0 Fulham) |
| `settlement/config.staging.json` | mock forwarder, `resultsSource: "recorded"`, fixture 1208021 |
| `settlement/config.production.json` | Keystone Forwarder (devnet), `resultsSource: "api"` |

`resultsSource: "recorded"` reads `recorded.json` instead of calling the API, for when API-Football is down
or the daily quota is spent. Set it to `"api"` to fetch live. `assumeOpen` only applies while the resolver
config isn't on chain (program not deployed). It votes for the listed `fixtureIds` anyway, so you can
dry-run the write path.

## Run

```bash
cd solana/cre
bun install
bun run typecheck && bun test settlement      # helpers vs the SDK, handler vs mocked Solana reads/writes
cre login                                     # or export CRE_API_KEY=... (simulate needs a CRE session)
(cd settlement && cre generate-bindings solana)   # after changing the IDL

# dry run: reads devnet, simulates the write, sends nothing
cre workflow simulate settlement --target staging-settings --non-interactive --trigger-index 0

# real vote on devnet through the mock forwarder (the transmitter pays the fee)
cre workflow simulate settlement --target staging-settings --non-interactive --trigger-index 0 --broadcast
```

`.env` (gitignored) contains:

- `CRE_ETH_PRIVATE_KEY`: workflow owner derivation only. The CLI requires it even for Solana.
- `CRE_SOLANA_PRIVATE_KEY`: the transmitter, `solana/.keys/cre-transmitter.json` as a 64-byte base58
  keypair. It must exist and be funded on devnet, even for a dry run.
- `CRE_SECRET_RESULTS_API_KEY`: the API-Football key.

Before you run `--broadcast`:

1. Deploy the resolver to devnet.
2. Run `bun tests/init-devnet.ts` so the forwarder PDA becomes a reporter.
3. Create the fixture question.
4. Fund the transmitter: `solana transfer 3RvgsX3PrSEcbZPn9mnWgGAqk7m1ojgYaFQXVDr16Gws 0.2 --url devnet --allow-unfunded-recipient`.

## Deploy (DON)

`config.production.json` points at the live devnet Keystone Forwarder
(`CXsKEJcs25TQEYU2e5jZ8QTPE3ffMLZhH6BWHrdcCCB5`, state `8QoomCQyPSkJ8WopJbX9B4HyvrFzziwvJdU8hZE6DCr9`). Its
forwarder PDA is a different reporter from the mock's. Register it with
`CRE_FORWARDER=CXsK... CRE_FORWARDER_STATE=8Qoo... bun tests/init-devnet.ts`, then run:

```bash
cre secrets create secrets.yaml --target production-settings
cre workflow deploy settlement --target production-settings
```
