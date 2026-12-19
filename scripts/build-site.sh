#!/usr/bin/env bash
# Bundle only the public trial and introduction. Never serve the release directory.
set -euo pipefail
cd "$(dirname "$0")/.."
npm --prefix frontend run build:guide
out=dist/site
mkdir -p "$out/intro"
cp frontend/dist/guide.html "$out/index.html"
bash scripts/build-intro.sh "$out/intro"
touch "$out/.nojekyll"
printf 'Public site ready at %s and %s/intro/\n' "$out" "$out"
