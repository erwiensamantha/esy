#!/usr/bin/env bash
set -euo pipefail

# Sync latest build from GitHub (or build locally with --build) and deploy directly to your Fire TV.
# Usage:
#   ./scripts/deploy-tv.sh [--build] [--no-pull] [--ip 192.168.1.63] [--vpkg path/to/app.vpkg]

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

# Load Vega SDK environment if present
if [ -f "$HOME/vega/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/vega/env"
fi

# Load local configuration overrides if present
if [ -f "$REPO_ROOT/.env.local" ]; then
  set -a
  # shellcheck disable=SC1091
  source "$REPO_ROOT/.env.local"
  set +a
fi

FIRE_TV_IP="${FIRE_TV_IP:-192.168.1.63}"
FIRE_TV_PORT="${FIRE_TV_PORT:-5555}"
APP_ID="${APP_ID:-com.erwiensamantha.vegahelloworld.main}"
VPKG_PATH="${VPKG_PATH:-dist/vegahelloworld_armv7.vpkg}"
SYNC_BRANCH="${SYNC_BRANCH:-main}"
DO_BUILD=false
DO_PULL=true

while [[ $# -gt 0 ]]; do
  case "$1" in
    --build)
      DO_BUILD=true
      shift
      ;;
    --no-pull)
      DO_PULL=false
      shift
      ;;
    --ip)
      FIRE_TV_IP="$2"
      shift 2
      ;;
    --vpkg)
      VPKG_PATH="$2"
      shift 2
      ;;
    -h|--help)
      echo "Usage: $0 [--build] [--no-pull] [--ip <FIRE_TV_IP>] [--vpkg <path.vpkg>]"
      exit 0
      ;;
    *)
      echo "Unknown option: $1"
      exit 1
      ;;
  esac
done

if ! command -v vega >/dev/null 2>&1; then
  echo "ERROR: 'vega' CLI not found. Run ./scripts/setup-local.sh first (or 'source ~/vega/env')."
  exit 1
fi

if [ "$DO_PULL" = true ]; then
  echo "==> Syncing latest changes from GitHub (origin/$SYNC_BRANCH)..."
  git pull --ff-only origin "$SYNC_BRANCH"
fi

if [ "$DO_BUILD" = true ]; then
  echo "==> Building Release .vpkg locally..."
  npm run build:release
  VPKG_PATH="build/armv7-release/vegahelloworld_armv7.vpkg"
fi

if [ ! -f "$VPKG_PATH" ]; then
  echo "ERROR: VPKG file not found at '$VPKG_PATH'. Try running with --build or check git pull."
  exit 1
fi

TARGET="${FIRE_TV_IP}:${FIRE_TV_PORT}"
CONNECT_TIMEOUT="${CONNECT_TIMEOUT_SECONDS:-8}"
TIMEOUT_CMD=""
if command -v timeout >/dev/null 2>&1; then
  TIMEOUT_CMD="timeout ${CONNECT_TIMEOUT}"
elif command -v gtimeout >/dev/null 2>&1; then
  TIMEOUT_CMD="gtimeout ${CONNECT_TIMEOUT}"
fi

echo "==> Connecting to Fire TV at $TARGET (timeout ${CONNECT_TIMEOUT}s)..."
${TIMEOUT_CMD} vega exec vda connect "$TARGET" || true

echo "==> Checking connected Vega devices..."
DEVICES_OUT="$(vega exec vda devices)"
echo "$DEVICES_OUT"

# Prefer matching IP:PORT, otherwise fall back to first online 'device' (e.g. USB Fire TV)
DEVICE_ID="$(printf '%s\n' "$DEVICES_OUT" | awk -v ip="$FIRE_TV_IP" '$2 == "device" && index($1, ip) == 1 { print $1; exit }')"
if [ -z "$DEVICE_ID" ]; then
  DEVICE_ID="$(printf '%s\n' "$DEVICES_OUT" | awk '$2 == "device" { print $1; exit }')"
fi

if [ -z "$DEVICE_ID" ]; then
  echo ""
  echo "ERROR: Could not find an online Fire TV device."
  echo "Checklist:"
  echo "  1. Confirm this computer and your Fire TV are on the same Wi-Fi network."
  echo "  2. On Fire TV, verify Settings -> My Fire TV -> Developer Options -> TCP/IP Debugging is ON."
  echo "  3. Confirm Fire TV IP is still $FIRE_TV_IP (update FIRE_TV_IP in .env.local if it changed)."
  echo "  4. Accept any debugging authorization prompt shown on the TV screen."
  exit 1
fi

echo "==> Deploying $VPKG_PATH ($APP_ID) to $DEVICE_ID..."
vega run-app "$VPKG_PATH" "$APP_ID" --deviceId "$DEVICE_ID"
echo "==> Deployed and launched on Fire TV ($DEVICE_ID)!"
