#!/usr/bin/env bash
# Install the public Linux distribution in an isolated WSL/Linux directory.
set -euo pipefail

if [[ $# -ne 1 || $1 != /* ]]; then
    printf '%s\n' 'Usage: bash install-release.sh /absolute/linux/work-directory' >&2
    exit 2
fi

workspace=${1%/}
if [[ -z "$workspace" || -e "$workspace/release" || -e "$workspace/data" ]]; then
    printf '%s\n' 'Choose an isolated directory without an existing release or data subdirectory.' >&2
    exit 2
fi
if [[ $(uname -sm) != "Linux x86_64" ]]; then
    printf '%s\n' 'This published package targets Linux x86-64.' >&2
    exit 2
fi

asset="quantum-lab-0.5.0-linux.zip"
asset_sha256="e475f2472647008681d658ef32b7951a076a2c4078dfbc8506ccf261695d84e3"
release_url="https://github.com/JMH-Chem/Computer_science_quantum/releases/download/v0.5.0"
mkdir -p -- "$workspace"
export UV_CACHE_DIR="${UV_CACHE_DIR:-$workspace/uv-cache}"
export UV_PYTHON_INSTALL_DIR="${UV_PYTHON_INSTALL_DIR:-$workspace/uv-python}"

check_sha256() (
    cd -- "$workspace"
    printf '%s  %s\n' "$1" "$2" | sha256sum --check --strict
)

if ! command -v uv >/dev/null; then
    uv_archive="uv-x86_64-unknown-linux-gnu.tar.gz"
    curl --fail --silent --show-error --location --retry 2 \
        "https://github.com/astral-sh/uv/releases/download/0.13.6/$uv_archive" \
        --output "$workspace/$uv_archive"
    check_sha256 "f29c3e94ffabd7e6f3ba521dba169a9b7ec12100bf3257087f0f24f6123f3645" "$uv_archive"
    mkdir -- "$workspace/tools"
    tar -xzf "$workspace/$uv_archive" --strip-components=1 -C "$workspace/tools"
    export PATH="$workspace/tools:$PATH"
fi

curl --fail --silent --show-error --location --retry 2 \
    "$release_url/$asset" --output "$workspace/$asset"
check_sha256 "$asset_sha256" "$asset"
mkdir -- "$workspace/release"
unzip -q -- "$workspace/$asset" -d "$workspace/release"
bash "$workspace/release/install-linux.sh"

installed="$workspace/release/.quantum-lab-venv/bin"
"$installed/python" -I -c '
from importlib.metadata import version
from quantum_lab import __version__

if version("quantum-lab") != "0.5.0" or __version__ != "0.5.0":
    raise SystemExit("Expected the installed Quantum Lab v0.5.0 release")
'
env -u PYTHONPATH -u PYTHONHOME "$installed/quantum-lab" doctor --json | tee "$workspace/doctor.json"
