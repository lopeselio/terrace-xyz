#!/usr/bin/env bash
# Starts a throwaway local validator with both programs loaded and runs the e2e loop.
set -euo pipefail
cd "$(dirname "$0")/.."
LEDGER=$(mktemp -d)
solana-test-validator --reset --quiet --ledger "$LEDGER" \
  --bpf-program Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja target/deploy/terrace_resolver.so \
  --bpf-program G6yy4Uc9cMuao7LGaUtxYXWwhWim7eBg6Vz4eccwWnB7 target/deploy/terrace.so &
VAL=$!
trap 'kill $VAL 2>/dev/null; rm -rf "$LEDGER"' EXIT
for _ in $(seq 1 60); do solana -u localhost cluster-version >/dev/null 2>&1 && break; sleep 1; done
cd tests && bun e2e.ts
