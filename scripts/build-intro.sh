#!/usr/bin/env bash
# Build the landing page. Its trial links use the guide at the parent URL.
set -euo pipefail
cd "$(dirname "$0")/.."
out=${1:-dist/intro}
mkdir -p "$out"
cp intro/{lab.woff2,LICENSE.txt,logo.svg,site.css,site.js,molecules.js} "$out/"
cp docs/images/usage/{water-gw-bse,molecule-start,molecule-result,h3plus-ehrenfest}.png "$out/"
sed 's|\.\./docs/images/usage/||g' intro/index.html > "$out/index.html"
