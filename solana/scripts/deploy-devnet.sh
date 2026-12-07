#!/usr/bin/env bash
# Deploys both programs to devnet from ~/.config/solana/id.json, funds the service keys
# with devnet SOL, and writes the configs. Safe to rerun (upgrades in place, skips init).
set -euo pipefail
cd "$(dirname "$0")/.."
URL=${SOLANA_RPC_URL:-https://api.devnet.solana.com}
# Reclaim SOL from any half-finished upload, then build as SBPF v3 (devnet rejects older formats for new deploys).
solana program close --buffers --url "$URL" >/dev/null 2>&1 || true
echo "building (log: target/build.log)..."
scripts/build.sh > target/build.log 2>&1 || { tail -30 target/build.log; exit 1; }
echo "deploying resolver..."
solana program deploy --url "$URL" --program-id target/deploy/terrace_resolver-keypair.json target/deploy/terrace_resolver.so --with-compute-unit-price 1000
echo "deploying terrace..."
solana program deploy --url "$URL" --program-id target/deploy/terrace-keypair.json target/deploy/terrace.so --with-compute-unit-price 1000
echo "funding service keys..."
for k in onboarding reporter-1 reporter-2 reporter-3 gaffer house cre-transmitter; do
  addr=$(solana-keygen pubkey .keys/$k.json)
  bal=$(solana balance --url "$URL" "$addr" | awk '{print $1}')
  want=1; [ "$k" = reporter-1 ] && want=4
  if awk "BEGIN{exit !($bal < $want)}"; then solana transfer --url "$URL" --allow-unfunded-recipient "$addr" $want >/dev/null && echo "funded $k $addr with $want SOL"; fi
done
cd tests && SOLANA_RPC_URL="$URL" bun init-devnet.ts
