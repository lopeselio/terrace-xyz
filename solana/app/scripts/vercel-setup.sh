#!/usr/bin/env bash
# One-time: creates the Vercel project "terrace-solana", copies every variable from .env.local
# into Production (sensitive), and attaches solana.terrace.social. Values are never printed.
set -euo pipefail
cd "$(dirname "$0")/.."
vercel link --yes --project terrace-solana --scope lopeselios-projects
python3 - <<'PY' | while IFS=$'\t' read -r k v; do
import re
env = dict(re.findall(r'^([A-Z_]+)=(.*)$', open('.env.local').read(), re.M))
env['NEXT_PUBLIC_SITE_URL'] = 'https://solana.terrace.social'
for k, v in env.items():
    v = v.strip().strip('"')
    if v and k != 'VERCEL_OIDC_TOKEN':
        print(f"{k}\t{v}")
PY
  vercel env rm "$k" production --yes >/dev/null 2>&1 || true
  printf '%s' "$v" | vercel env add "$k" production --sensitive >/dev/null && echo "set $k"
done
vercel domains add solana.terrace.social terrace-solana || true
echo
echo "DNS: in Namecheap add  CNAME  solana  ->  cname.vercel-dns.com"
