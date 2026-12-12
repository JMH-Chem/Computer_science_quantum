#!/usr/bin/env bash
# Install the public Linux distribution in an isolated WSL/Linux directory.
set -euo pipefail

if [[ $# -lt 1 || $# -gt 4 || $1 != /* ]]; then
    printf '%s\n' 'Usage: bash install-release.sh /absolute/linux/work-directory [version [sha256 [local-zip]]]' >&2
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

version=${2:-0.7.0}
if [[ ! $version =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
    printf '%s\n' 'Expected a stable Quantum Lab version (for example, 0.7.0).' >&2
    exit 2
fi
asset="quantum-lab-$version-linux.zip"
release_url="https://github.com/JMH-Chem/Computer_science_quantum/releases/download/v$version"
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

if [[ $# == 4 ]]; then
    [[ $3 =~ ^[a-f0-9]{64}$ && -f $4 ]]
    asset_sha256=$3
    cp -- "$4" "$workspace/$asset"
else
    curl --fail --silent --show-error --location --retry 2 \
        "$release_url/SHA256SUMS" --output "$workspace/release-checksums.txt"
    asset_sha256=$(awk -v asset="$asset" '$2 == asset && NF == 2 {print $1}' "$workspace/release-checksums.txt")
    if [[ ! $asset_sha256 =~ ^[a-f0-9]{64}$ || ( $# == 3 && $asset_sha256 != "$3" ) ]]; then
        printf '%s\n' "Missing or inconsistent release digest for $asset." >&2
        exit 1
    fi
    curl --fail --silent --show-error --location --retry 2 \
        "$release_url/$asset" --output "$workspace/$asset"
fi
check_sha256 "$asset_sha256" "$asset"
mkdir -- "$workspace/release"
unzip -q -- "$workspace/$asset" -d "$workspace/release"
install_args=()
if [[ ${QUANTUM_LAB_REAL_DMRG:-0} == 1 ]]; then
    install_args+=(--dmrg)
fi
bash "$workspace/release/install-linux.sh" "${install_args[@]}"
uv pip check --python "$workspace/release/.quantum-lab-venv/bin/python"

installed="$workspace/release/.quantum-lab-venv/bin"
"$installed/python" -I -c '
import sys
from importlib.metadata import version
from quantum_lab import __version__

if version("quantum-lab") != sys.argv[1] or __version__ != sys.argv[1]:
    raise SystemExit(f"Expected the installed Quantum Lab v{sys.argv[1]} release")
' "$version"
env -u PYTHONPATH -u PYTHONHOME "$installed/quantum-lab" doctor --json | tee "$workspace/doctor.json"
