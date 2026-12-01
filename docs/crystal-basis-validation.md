# 다이아몬드 기저 민감도와 MgO 실행 확인

2026-12-02(한국 시간), Quantum Lab v0.3.1의 공개 CLI로 다이아몬드의 지원 기저 두
개를 비교하고, 구조가 다른 소형 비금속 결정으로 암염형 MgO를 실행했다. 다이아몬드
GTH-DZVP 기준은 앞선 세분 실험의 완료 기록을 재사용했다. 새 계산 두 개와 기준의
Python 소스 해시 및 주요 패키지 버전이 모두 일치했다.
[입력·결과·출처](crystal-basis-validation.json) · [앞선 k점 세분](diamond-kmesh-refinement.json)

## 계산 조건과 측정값

세 작업은 PBE/GTH-PBE, SCF k점 4×4×4, FFT 33×33×33, 10⁻⁹ Eh SCF 에너지 허용오차,
ASE 고대칭 경로 100점, 한 스레드와 엔진 메모리 설정 6000 MB를 사용했다.
다이아몬드 두 계산은 같은 2원자 기본 셀과 동일한 SCF·밴드 경로 k점을 사용했다.
MgO는 명목 격자 상수 4.21 Å의 이상적 암염형 2원자 기본 셀을 사용했다.

| 결정과 기저 | SCF 격자 전용 간접 KS 갭 / eV | SCF 격자+경로 간접 KS 갭 / eV | SCF 격자+경로 직접 KS 갭 / eV | 작업 시간 / s | 최대 RSS / MiB |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 다이아몬드 / GTH-DZVP (기존 기준) | 4.496770 | 4.187655 | 5.625843 | 311.5 | 5,738.7 |
| 다이아몬드 / GTH-SZV | 6.252388 | 6.230322 | 6.339991 | 122.4 | 2,874.7 |
| 암염형 MgO / GTH-DZVP | 4.670895 | 4.670889 | 4.670891 | 348.4 | 5,718.9 |

다이아몬드에서 SZV→DZVP로 바꿨을 때 SCF 격자 전용 간접 갭은 -1.755618 eV,
SCF 격자와 경로를 합한 간접 갭은 -2.042667 eV 변했다. 단위격자 총에너지
차이(DZVP − SZV)는 -0.065973246 Eh였다. 이번 수치는 허용된 두 기저 사이의
민감도를 보여준다. 두 기저 각각의 k점 수렴과 더 큰 기저에서의 변화는 추가 확인
대상이다.

세 작업에서 최종 SCF 수렴과 밴드 계산 완료를 확인했다. 다이아몬드 두 실행에서
DOS의 보존 상태 수 및 단위격자당 가전자 8개 적분이 기대값과 일치했다. 다이아몬드
DZVP의 SCF 격자에서는 64점 중 3점에서 명목 26개 중 24개 궤도 방향이 남았고,
나머지 61점에서는 26개가 남았다. 겹침행렬 처리와 밴드 가장자리 좌표는 결과 파일에
기록했다.

MgO는 이 고정 조건에서의 CLI 완료·밴드와 자원 사용량을 확인한 단일 사례다.
DOS를 검사 항목에 포함했으나, SCF에서 보존된 전체 궤도 에너지 범위를 기본 Gaussian
폭으로 표시하려면 102,365개 표본이 필요해 표시 한도 100,001점을 넘었다. 작업은
이 안내를 남기고 밴드 계산을 완료했으며, MgO의 DOS 적분은 이번에 확인하지 못했다.
갭의 실험 비교, 구조 최적화, MgO의 k점·FFT·기저 수렴은 별도 과제다. 시간과
메모리는 16 GiB 제한이 있는 Cloud Linux의 단일 작업별 관측값이다.

## 같은 MgO 입력의 DOS 재검증

기본 Gaussian σ 0.1 eV에서 균일 표시 격자 상한을 125,001점으로 높이고 궤도 계산
블록을 줄여 기존 임시 행렬 크기 한도 안에 뒀다. 위와 같은 입력을 공개 CLI에서
새로 실행해 102,365점 DOS를 얻었다. 보존 상태와 64개 k점 가중치 및 Gaussian 폭을
그대로 사용했다. 표본 간격은 약 0.0125 eV였다.

전체 DOS 적분은 셀당 54개 상태였고 점유 DOS 적분은 16전자였다. 저장된 밴드갭은
4.6708891873 eV였다. 작업 시간은 355.3초, 최대 RSS는 5,729.1 MiB였다. 새 결과
파일의 SHA-256은 `c1afc3b95cbc81cae40a0ccf71ce250c7237a341015a79c61827e8f0d418aab4`다.

## 재현

잠금 환경에서 JSON의 `cases[].input`을 원하는 파일에 저장한 뒤 아래와 같이 새
작업 폴더에서 계산한다. `case_index`는 0이 다이아몬드 DZVP, 1이 다이아몬드 SZV,
2가 MgO DZVP다. 입력·환경·결과는 생성된 작업 폴더에 저장된다.

```bash
trial=$(mktemp -d)
case_index=1
python3 - "$case_index" > "$trial/input.json" <<'PY'
import json
import sys
from pathlib import Path

report = json.loads(Path('docs/crystal-basis-validation.json').read_text())
print(json.dumps(report['cases'][int(sys.argv[1])]['input']))
PY
OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 uv run --frozen quantum-lab run \
  "$trial/input.json" --data-dir "$trial/job-data" --json-events
```
