#!/usr/bin/env bash
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
if ! command -v uv >/dev/null; then
  echo '설치에 필요한 uv를 먼저 설치하세요: https://docs.astral.sh/uv/getting-started/installation/' >&2
  exit 1
fi
if [[ $# -gt 1 || ( $# -eq 1 && $1 != --dmrg ) ]]; then
  echo '사용법: bash install-linux.sh [--dmrg]' >&2
  exit 2
fi
requirements=requirements.lock.txt
if [[ ${1:-} == --dmrg ]]; then
  requirements=requirements-dmrg.lock.txt
fi
sha256sum --check SHA256SUMS
wheels=(quantum_lab-*.whl)
if [[ ${#wheels[@]} -ne 1 || ! -f "${wheels[0]}" ]]; then
  echo '압축을 새 폴더에 푼 뒤 다시 실행하세요.' >&2
  exit 1
fi
if [[ ! -x .quantum-lab-venv/bin/python ]]; then
  uv venv --python 3.12 .quantum-lab-venv
fi
uv pip sync --python .quantum-lab-venv/bin/python --require-hashes "$requirements"
uv pip install --python .quantum-lab-venv/bin/python --no-deps "./${wheels[0]}"
echo '설치 완료. 이 폴더에서 .quantum-lab-venv/bin/quantum-lab serve 를 실행하고 http://127.0.0.1:8000/ 을 여세요.'
