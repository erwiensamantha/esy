#!/usr/bin/env bash
set -euo pipefail

# Build a fresh Fire TV Vega OS Release .vpkg in the cloud (or locally) and push to GitHub.
# When your local computer is running 'npm run tv:watch', your Fire TV will automatically
# pull and launch this build within ~10 seconds.

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

if [ -f "$HOME/vega/env" ]; then
  # shellcheck disable=SC1091
  source "$HOME/vega/env"
fi

COMMIT_MSG="${1:-chore(release): rebuild Fire TV Vega OS package}"

echo "==> Running unit tests..."
npm test

echo "==> Building Release .vpkg..."
npm run build:release

mkdir -p "$REPO_ROOT/dist"
cp "$REPO_ROOT/build/armv7-release/vegahelloworld_armv7.vpkg" "$REPO_ROOT/dist/vegahelloworld_armv7.vpkg"

echo "==> Syncing with GitHub..."
git add -A
if git diff --cached --quiet; then
  echo "No changes to commit."
  exit 0
fi

git commit -m "$COMMIT_MSG"
git push origin HEAD:main
echo "==> Published to GitHub! If 'npm run tv:watch' is running locally, your Fire TV will update automatically."
