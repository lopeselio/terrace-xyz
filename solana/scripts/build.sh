#!/usr/bin/env bash
# Builds each program on its own (so the resolver keeps its entrypoint) as SBPF v3: devnet now only
# accepts new deployments in v3. Calls the real cargo-build-sbf (a local wrapper pins old tools).
set -euo pipefail
cd "$(dirname "$0")/.."
SBF=${SBF:-$HOME/.local/share/solana/install/active_release/bin/cargo-build-sbf}
for p in terrace_resolver terrace; do
  "$SBF" --arch v3 --tools-version v1.54 --manifest-path programs/$p/Cargo.toml --sbf-out-dir target/deploy
done
anchor idl build -p terrace_resolver -o target/idl/terrace_resolver.json -t target/types/terrace_resolver.ts >/dev/null
anchor idl build -p terrace -o target/idl/terrace.json -t target/types/terrace.ts >/dev/null
ls -la target/deploy/*.so
