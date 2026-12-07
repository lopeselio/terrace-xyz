#!/usr/bin/env bash
# Deploys both programs to devnet from ~/.config/solana/id.json, funds the service keys
# with devnet SOL, and writes the configs. Safe to rerun (upgrades in place, skips init).
set -euo pipefail
cd "$(dirname "$0")/.."
URL=${SOLANA_RPC_URL:-https://api.devnet.solana.com}
solana program deploy --url "$URL" --program-id target/deploy/terrace_resolver-keypair.json target/deploy/terrace_resolver.so --with-compute-unit-price 1000
solana program deploy --url "$URL" --program-id target/deploy/terrace-keypair.json target/deploy/terrace.so --with-compute-unit-price 1000
for k in onboarding reporter-1 reporter-2 reporter-3 gaffer house; do
  addr=$(solana-keygen pubkey .keys/$k.json)
  bal=$(solana balance --url "$URL" "$addr" | awk '{print $1}')
  if awk "BEGIN{exit !($bal < 1)}"; then solana transfer --url "$URL" --allow-unfunded-recipient "$addr" 2 >/dev/null && echo "funded $k $addr"; fi
done
cd tests && SOLANA_RPC_URL="$URL" bun init-devnet.ts
