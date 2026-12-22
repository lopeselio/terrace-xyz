#!/usr/bin/env bash
# Run the Solana matchday runner, the Chainlink CRE runner, The Gaffer and Terrace House 24/7 on the Azure VM
# (the same box as the Monad runners), as systemd services terrace-sol-*.
# Copies code, env files and only the six keys the runners sign with. Re-run to ship changes.
set -euo pipefail
cd "$(dirname "$0")/.."
VM=terrace@4.223.115.27
SSH="ssh -i $HOME/.ssh/terrace_azure"
D=terrace-solana

$SSH $VM "mkdir -p $D/.keys $D/target && chmod 700 $D/.keys"
rsync -az --delete -e "$SSH" --exclude node_modules --exclude bun.lock --exclude .house-state.json --exclude "*.wasm" --exclude config.live.json --exclude .cre_build_tmp.js sdk resolver-node agents cre deployments $VM:$D/
# House spend state goes over once, so a re-deploy never rewinds its daily cap.
rsync -az --ignore-existing -e "$SSH" agents/.house-state.json $VM:$D/agents/ 2>/dev/null || true
rsync -az -e "$SSH" target/types target/idl $VM:$D/target/
rsync -az -e "$SSH" .keys/reporter-1.json .keys/reporter-2.json .keys/reporter-3.json \
  .keys/gaffer.json .keys/house.json .keys/onboarding.json .keys/pmamm.json $VM:$D/.keys/

# Envio's Development plan shuts a deployment down after 7 days with no requests. The app only queries the
# indexer when a pm-AMM match page is open, so a daily query keeps it alive. Update this after an Envio redeploy.
INDEXER_URL=${SOLANA_INDEXER_URL:-https://indexer.dev.hyperindex.xyz/a5410ef/v1/graphql}
printf 'INDEXER_URL=%s\n' "$INDEXER_URL" | $SSH $VM "cat > $D/.indexer.env"

# Push alerts: a timer pokes the app's /api/push/run with its cron key (from app/.env.local, never printed).
grep -E '^PUSH_CRON_KEY=' app/.env.local | tr -d '"' | $SSH $VM "umask 077; cat > $D/.push.env"

$SSH $VM bash -s <<'REMOTE'
set -e
D=$HOME/terrace-solana
chmod 600 $D/.keys/* $D/resolver-node/.env $D/agents/.env $D/cre/.env
(cd $D/sdk && ~/.bun/bin/bun install --silent) && (cd $D/resolver-node && ~/.bun/bin/bun install --silent) && (cd $D/agents && ~/.bun/bin/bun install --silent) && (cd $D/cre && ~/.bun/bin/bun install --silent)
unit() { # name dir command [memory]
  sudo tee /etc/systemd/system/terrace-sol-$1.service >/dev/null <<UNIT
[Unit]
Description=Terrace Solana $1
After=network-online.target
[Service]
User=terrace
WorkingDirectory=$D/$2
ExecStart=$HOME/.bun/bin/bun $3
Restart=always
RestartSec=20
MemoryMax=${4:-700M}
Environment=CRE_BIN=$HOME/.cre/bin/cre
Environment=PATH=$HOME/.bun/bin:$HOME/.cre/bin:/usr/local/bin:/usr/bin:/bin
[Install]
WantedBy=multi-user.target
UNIT
}
unit matchday resolver-node src/matchday.ts
unit gaffer agents gaffer.ts
unit house agents house.ts
unit cre cre scripts/runner.ts 1500M
sudo tee /etc/systemd/system/terrace-sol-push.service >/dev/null <<UNIT
[Unit]
Description=Terrace Solana push alerts
[Service]
Type=oneshot
User=terrace
EnvironmentFile=$D/.push.env
ExecStart=/usr/bin/curl -fsS --max-time 55 -X POST -H "Authorization: Bearer \${PUSH_CRON_KEY}" https://solana.terrace.social/api/push/run
UNIT
sudo tee /etc/systemd/system/terrace-sol-push.timer >/dev/null <<UNIT
[Unit]
Description=Terrace Solana push alerts every minute
[Timer]
OnBootSec=60
OnUnitActiveSec=60
[Install]
WantedBy=timers.target
UNIT
sudo tee /etc/systemd/system/terrace-sol-indexer-ping.service >/dev/null <<UNIT
[Unit]
Description=Keep the Solana Envio indexer from idling out
[Service]
Type=oneshot
User=terrace
EnvironmentFile=$D/.indexer.env
ExecStart=/usr/bin/curl -fsS --max-time 30 -H "content-type: application/json" -d '{"query":"{ _meta { progressBlock isReady } }"}' \${INDEXER_URL}
UNIT
sudo tee /etc/systemd/system/terrace-sol-indexer-ping.timer >/dev/null <<UNIT
[Unit]
Description=Query the Solana Envio indexer every 12 hours
[Timer]
OnBootSec=5min
OnUnitActiveSec=12h
Persistent=true
[Install]
WantedBy=timers.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now terrace-sol-indexer-ping.timer
sudo systemctl enable --now terrace-sol-push.timer
sudo systemctl enable --now terrace-sol-matchday terrace-sol-cre terrace-sol-gaffer terrace-sol-house
sudo systemctl restart terrace-sol-matchday terrace-sol-cre terrace-sol-gaffer terrace-sol-house
sleep 8; systemctl --no-pager --lines=0 status terrace-sol-matchday terrace-sol-cre terrace-sol-gaffer terrace-sol-house | grep -E "●|Active"
REMOTE
# The Mac copies must stop, or takes get posted and markets seeded twice.
pkill -f "bun src/matchday.ts" || true; pkill -f "bun gaffer.ts" || true; pkill -f "bun house.ts" || true
echo "Logs: $SSH $VM 'journalctl -u terrace-sol-matchday -f'   (or -gaffer / -house)"
