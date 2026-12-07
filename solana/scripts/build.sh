#!/usr/bin/env bash
# Builds each program on its own (so the resolver keeps its entrypoint) as SBPF v1, which devnet
# accepts (v0 deploys are rejected there), then regenerates the IDLs.
set -euo pipefail
cd "$(dirname "$0")/.."
for p in terrace_resolver terrace; do
  cargo build-sbf --arch v1 --manifest-path programs/$p/Cargo.toml --sbf-out-dir target/deploy
done
anchor idl build -p terrace_resolver -o target/idl/terrace_resolver.json -t target/types/terrace_resolver.ts >/dev/null
anchor idl build -p terrace -o target/idl/terrace.json -t target/types/terrace.ts >/dev/null
ls -la target/deploy/*.so
