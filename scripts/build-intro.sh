#!/usr/bin/env bash
# Build a self-contained intro/ directory for the existing gh-pages branch.
set -euo pipefail
cd "$(dirname "$0")/.."
out=dist/intro
mkdir -p "$out"
cp intro/{lab.woff2,LICENSE.txt,logo.svg,site.css,site.js,molecules.js} "$out/"
cp docs/images/usage/{water-gw-bse,molecule-result,h3plus-ehrenfest}.png "$out/"
sed 's|\.\./docs/images/usage/||g' intro/index.html > "$out/index.html"
