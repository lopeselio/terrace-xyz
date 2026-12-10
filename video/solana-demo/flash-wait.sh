#!/bin/bash
# Wait for Al-Gharafa v Al-Nassr to go live with Flash markets, then record the Flash scene.
cd "$(dirname "$0")"
until [ "$(date -u +%H%M)" -ge 1603 ]; do sleep 30; done
for i in $(seq 1 40); do
  n=$(curl -s "https://solana.terrace.social/api/matches" | python3 -c 'import json,sys
try:
  d=json.load(sys.stdin); d=d if isinstance(d,list) else d.get("matches",[])
  print(sum(1 for m in d if m.get("status") in ("1H","2H","HT","LIVE","ET")))
except Exception: print(0)')
  [ "${n:-0}" -gt 0 ] && break
  sleep 30
done
sleep 60   # give the Flash job a minute to open markets
.venv/bin/python live.py run flash
