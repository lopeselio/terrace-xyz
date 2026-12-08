# Sources: any API as a reporter

A source is JSON, not code: where to fetch, which header holds the key (`"$ENV_NAME"`, read from
the environment), when the answer is ready, when the event is off (VOID), and how fields become an
outcome (`score`, `yesno`, `compare`, `numeric`). See `src/sources.ts` for the full shape.

```bash
# read both football APIs for one match; vote only if they agree
bun src/attest.ts check sources/football.json <question> fixture=1557424 match=537785
# same, then sign with ATTEST_KEY (needs no SOL) and relay it (RELAYER_KEY pays)
bun src/attest.ts sign  sources/football.json <question> fixture=1557424 match=537785
# a signature made somewhere else (your API server, an HSM, a TEE, another oracle network)
bun src/attest.ts relay <question> <outcome> <signer> <signature>
```

To plug in another oracle network or data provider, register its ed25519 key as a reporter
(`set_reporters`), then either point a source file at its API, or have it sign
`attestationMessage(question, round, outcome)` itself and relay the signature. Settlement
feeds from exchanges, sports data vendors, election results, price APIs and other oracles all
fit; the resolver's quorum and dispute window apply to every reporter the same way.
