#!/usr/bin/env bash
# Build the landing page. Its trial links use the guide at the parent URL.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-dist/intro}
mkdir -p "$out"
cp intro/{lab.woff2,LICENSE.txt,logo.svg,site.js,molecules.js} "$out/"
cp docs/images/usage/{water-gw-bse,molecule-start,molecule-result,h3plus-ehrenfest}.png "$out/"
cp frontend/src/assets/plate.woff2 "$out/"
for file in index.html site.css; do
  sed -e 's|\.\./docs/images/usage/||g' -e 's|\.\./frontend/src/assets/plate\.woff2|plate.woff2|g' \
    "intro/$file" > "$out/$file"
done
