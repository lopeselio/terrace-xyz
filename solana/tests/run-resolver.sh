#!/usr/bin/env bash
# Throwaway local validator with only the resolver loaded; runs tests/resolver.ts.
set -euo pipefail
cd "$(dirname "$0")/.."
LEDGER=$(mktemp -d)
solana-test-validator --reset --quiet --ledger "$LEDGER" \
  --bpf-program Fwtgo5pu1frt6Yac2NmQTD3BtQcJVZ3PSUFaxDXLM7ja target/deploy/terrace_resolver.so &
VAL=$!
trap 'kill $VAL 2>/dev/null; rm -rf "$LEDGER"' EXIT
for _ in $(seq 1 60); do solana -u localhost cluster-version >/dev/null 2>&1 && break; sleep 1; done
cd tests && bun resolver.ts
