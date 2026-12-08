# Terrace Solana indexer (Envio HyperIndex)

Indexes Terrace on Solana devnet straight from HyperSync (no RPC):

| Program | What lands in the index |
| --- | --- |
| Terrace (`G6yy…nB7`) | every game instruction as a `TerraceAction` (bets, 1v1s, parlays, leagues, picks) and running totals per `Fan` |
| Terrace Resolver (`Fwtg…7ja`) | each question's life as `ResolverEvent`s: create, reporter vote, Chainlink CRE report (`cre_report`, actor = CRE forwarder PDA), dispute, finalize |
| PREDICT pm-AMM (`GV1F…16y`) | every `PmMarket` (Terrace's are named `#<fixtureId> …`) and every swap as a `PmTrade` with its exact USDC and share legs, from token balance deltas |

The app reads trades from here for the live price card (`SOLANA_INDEXER_URL`).

```sh
pnpm install
cp .env.example .env   # ENVIO_API_TOKEN for HyperSync
pnpm envio dev         # Hasura at http://localhost:8080 (admin secret: testing)
```

Hosted on Envio Cloud: pushes to the `envio-solana` branch deploy it (root `solana/indexer`).
