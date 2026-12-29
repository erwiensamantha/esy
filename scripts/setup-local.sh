#!/usr/bin/env bash
set -euo pipefail

# One-command local environment setup for macOS and Ubuntu.
# Installs Vega CLI/SDK 2.0 prerequisites, Vega SDK, project dependencies,
# and initializes .env.local for direct deployment to your Fire TV.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEFAULT_TV_IP="${1:-192.168.1.63}"

echo "==> Detecting operating system..."
OS="$(uname -s)"
ARCH="$(uname -m)"
echo "    OS=$OS ARCH=$ARCH"

case "$OS" in
  Darwin)
    echo "==> Setting up macOS prerequisites..."
    if [ "$ARCH" = "arm64" ] && ! /usr/bin/pgrep -q oahd; then
      echo "    Installing Rosetta 2 (required by some Vega tools)..."
      softwareupdate --install-rosetta --agree-to-license || true
    fi
    if ! command -v brew >/dev/null 2>&1; then
      echo "ERROR: Homebrew is not installed. Install it from https://brew.sh and re-run this script."
      exit 1
    fi
    brew update
    brew install binutils coreutils gawk findutils grep jq lz4 gnu-sed watchman || true
    ;;
  Linux)
    if grep -qi microsoft /proc/version 2>/dev/null; then
      echo "ERROR: WSL is not supported by Amazon's Vega SDK. Please run on native Ubuntu (20.04/22.04/24.04) or macOS."
      exit 1
    fi
    echo "==> Setting up Ubuntu prerequisites..."
    if command -v curl >/dev/null 2>&1 && [[ "$(command -v curl)" == /snap/* ]]; then
      echo "ERROR: Snap version of curl detected. Remove snap curl and install native curl via: sudo snap remove curl && sudo apt install -y curl"
      exit 1
    fi
    sudo apt-get update -qq
    sudo apt-get install -y curl jq build-essential lz4 git dbus-x11 gnome-keyring libsecret-tools
    ;;
  *)
    echo "ERROR: Unsupported OS '$OS'. Amazon Vega SDK supports macOS and native Ubuntu."
    exit 1
    ;;
esac

echo "==> Checking Node.js (v20+ required, v22.14+ recommended)..."
if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js is not installed. Install Node.js 22 LTS from https://nodejs.org (or via nvm/brew) and re-run."
  exit 1
fi
echo "    Found Node $(node -v), npm $(npm -v)"

echo "==> Checking Amazon Fire TV Vega CLI & SDK..."
if [ -f "$HOME/vega/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/vega/env"
fi

if ! command -v vega >/dev/null 2>&1; then
  echo "    Installing Amazon Vega CLI & SDK 2.0 (this may take 10-15 minutes)..."
  NONINTERACTIVE=true curl -fsSL https://sdk-installer.vega.labcollab.net/get_vvm.sh | NONINTERACTIVE=true bash
  # shellcheck disable=SC1091
  [ -f "$HOME/vega/env" ] && source "$HOME/vega/env"
else
  echo "    Vega CLI already installed:"
fi
vega --version

echo "==> Installing project npm dependencies..."
cd "$REPO_ROOT"
npm install

ENV_FILE="$REPO_ROOT/.env.local"
if [ ! -f "$ENV_FILE" ]; then
  cat <<EOF > "$ENV_FILE"
# Local Fire TV deployment configuration (gitignored)
FIRE_TV_IP=${DEFAULT_TV_IP}
FIRE_TV_PORT=5555
APP_ID=com.erwiensamantha.vegahelloworld.main
VPKG_PATH=dist/vegahelloworld_armv7.vpkg
SYNC_BRANCH=main
POLL_INTERVAL_SECONDS=10
EOF
  echo "==> Created $ENV_FILE (FIRE_TV_IP=${DEFAULT_TV_IP})"
else
  echo "==> Keeping existing $ENV_FILE"
fi

echo ""
echo "Local setup complete! Next steps:"
echo "  1. On your Fire TV, enable TCP/IP Debugging under Settings -> My Fire TV -> Developer Options."
echo "  2. Deploy once right now:        npm run tv:deploy"
echo "  3. Or run cloud auto-sync mode:  npm run tv:watch"
echo "     (Automatically pulls new builds pushed from cloud/GitHub and deploys them straight to your TV!)"
