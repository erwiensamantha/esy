#!/usr/bin/env bash
set -euo pipefail

# Cloud-to-Fire-TV Auto-Sync Watcher.
# Polls GitHub (origin/main) and automatically pulls & deploys to your Fire TV
# whenever a new build is pushed from your cloud workspace or GitHub.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [ -f "$HOME/vega/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/vega/env"
fi

if [ -f "$REPO_ROOT/.env.local" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$REPO_ROOT/.env.local"
  set +a
fi

SYNC_BRANCH="${SYNC_BRANCH:-main}"
POLL_INTERVAL_SECONDS="${POLL_INTERVAL_SECONDS:-10}"
FIRE_TV_IP="${FIRE_TV_IP:-192.168.1.63}"

echo "==> Cloud-to-Fire-TV Auto-Sync started"
echo "    Repo:      $REPO_ROOT (origin/$SYNC_BRANCH)"
echo "    Fire TV:   $FIRE_TV_IP"
echo "    Interval:  ${POLL_INTERVAL_SECONDS}s (Press Ctrl+C to stop)"
echo ""

# Initial deploy on startup so TV immediately gets the latest build
"$REPO_ROOT/scripts/deploy-tv.sh" || echo "WARN: Initial deploy failed; will retry on next push."

LAST_DEPLOYED_SHA="$(git rev-parse HEAD)"

while true; do
  sleep "$POLL_INTERVAL_SECONDS"
  if ! git fetch -q origin "$SYNC_BRANCH"; then
    echo "[$(date +%H:%M:%S)] WARN: git fetch failed (check internet), retrying..."
    continue
  fi

  REMOTE_SHA="$(git rev-parse "origin/$SYNC_BRANCH")"
  if [ "$REMOTE_SHA" != "$LAST_DEPLOYED_SHA" ]; then
    echo ""
    echo "[$(date +%H:%M:%S)] New commit detected on origin/$SYNC_BRANCH: ${REMOTE_SHA:0:7}"
    if "$REPO_ROOT/scripts/deploy-tv.sh"; then
      LAST_DEPLOYED_SHA="$(git rev-parse HEAD)"
      echo "[$(date +%H:%M:%S)] Watching for next push..."
    else
      echo "[$(date +%H:%M:%S)] WARN: Deploy failed for ${REMOTE_SHA:0:7}; will retry on next loop."
    fi
  fi
done
