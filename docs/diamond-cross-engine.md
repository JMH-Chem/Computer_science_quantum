# 다이아몬드 PBE 간접 밴드갭 교차검증

같은 다이아몬드 원시셀, 4³ SCF 격자와 100개 밴드점에서 PySCF PBC는 **4.187655 eV**, Quantum ESPRESSO PWscf는 **4.159934 eV**를 계산했다. 이 설정에서의 차이는 **0.027721 eV**였다.

2026-12-02에 다이아몬드 C₂ 원시셀의 고정 구조를 PySCF PBC와 독립적인 Quantum ESPRESSO PWscf로 다시 계산했다. 공통 표본은 ASE 3.29.0이 생성한 FCC 경로 `GXWKGLUWLK,UX`의 순서가 고정된 100개 k점이다. 비교값은 각 엔진의 자기일관 밀도로 그 100개 점에서 구한 다섯 번째 띠의 최솟값에서 네 번째 띠의 최댓값을 뺀 PBE Kohn–Sham 갭이다. 표준 입방 격자 상수는 3.5666060173 Å였으며 원시셀 FCC 벡터와 두 탄소 위치는 아래 입력에 기록했다. [공통 구조 입력](../validation/literature/diamond-k4.json)

두 엔진에 중성, 비분극, 셀당 가전자 8개와 고정 점유를 적용했다. SCF에 이동 없는 Γ 중심 격자를 썼고, PySCF는 전체 격자, PWscf는 대칭으로 축소한 점과 가중치를 사용했다. PWscf 각 단계의 XML 역격자 벡터로 출력 좌표를 분수 좌표로 변환했다. SCF 점이 지정 격자에 속하고 두 엔진의 100개 밴드점이 각각 공통 배열과 10⁻⁸ 이내에서 일치함을 확인했다. 경로만 사용한 갭, SCF 점만 사용한 갭, 두 표본을 합친 갭과 각 경계점은 자료에 모두 저장했다. Quantum Lab의 PySCF 화면에서 제공하는 값은 합친 표본의 갭이다.

## 엔진과 계산 조건

| 엔진 | 궤도 표현과 가상퍼텐셜 | 수치 설정 |
| --- | --- | --- |
| PySCF PBC 2.15.0 및 LibXC 7.1.2 | PySCF 배포본의 Gaussian GTH-DZVP와 GTH-PBE 탄소 가상퍼텐셜 | FFTDF, SCF 에너지 허용값 10⁻⁹ Eh, 최대 100회 |
| Quantum ESPRESSO PWscf 6.7MaX | 평면파와 SG15 `C_ONCV_PBE-1.2.upf`, 스칼라 상대론적 노름보존 탄소 가상퍼텐셜 | SCF `conv_thr=2e-9` Ry, 최대 100회, `nbnd=8`, `diago_thr_init=1e-10` Ry |

PySCF GTH-DZVP의 명목 궤도 기저는 26개다. 4³ 계산의 SCF와 경로 표본에서 일부 k점의 겹침 행렬에 있는 선형 종속 방향을 제거해 점별로 24~26개를 보존했다. 네 번째와 다섯 번째 띠는 모든 사용 점에 남아 있음을 확인했다. 두 엔진의 이온 퍼텐셜과 기저 표현이 모두 다르므로 갭 차이에는 이 차이와 남은 수치 오차가 함께 들어간다. PySCF의 FFTDF 격자 크기는 보조 적분 격자이고, PWscf의 파동함수 컷오프는 평면파 궤도 공간을 제어한다. [PySCF GTH-DZVP 정의](https://github.com/pyscf/pyscf/blob/v2.15.0/pyscf/pbc/gto/basis/gth-dzvp.dat) · [PySCF GTH-PBE 정의](https://github.com/pyscf/pyscf/blob/v2.15.0/pyscf/pbc/gto/pseudo/gth-pbe.dat) · [SG15 논문](https://doi.org/10.1016/j.cpc.2015.05.011) · [사용한 UPF 원본](https://raw.githubusercontent.com/MaxGrossmann/mbpt_benchmark/1f1af6474ecb7b8c3d3bd8318d067022bb5b3019/g0w0_benchmark/pseudo/PBE/C.upf)

## SCF 격자 변화

PySCF는 FFT 33³을, PWscf는 파동함수·밀도 컷오프 80·480 Ry를 고정했다. 표의 갭은 모두 같은 100개 경로점에서 계산했다.

| SCF 격자 | PySCF (eV) | PWscf (eV) | PySCF − PWscf (eV) |
| --- | ---: | ---: | ---: |
| 2³ | 4.011286 | 4.010120 | +0.001165 |
| 3³ | 4.156539 | 4.130705 | +0.025834 |
| 4³ | 4.187655 | 4.159934 | +0.027721 |
| 6³ | — | 4.171276 | — |
| 8³ | — | 4.172454 | — |

양쪽 모두 공통 경로에서 가전자대 꼭대기는 Γ, 전도대 바닥은 Γ–X 사이의 `(11/30, 0, 11/30)`였다. 좌표는 FCC 원시 역격자 성분이다. 4³에서 SCF 점만 사용하면 PySCF와 PWscf의 갭은 각각 4.496770 eV와 4.464181 eV였다. 경로점이 없으면 이 격자가 Γ–X의 전도대 바닥을 놓치는 것을 보여준다. 경로를 더 촘촘하게 하거나 브릴루앙 존 전체를 탐색했을 때의 최솟값은 이 비교 범위 밖이다.

PySCF의 마지막 3³ → 4³ 변화는 +0.031116 eV였다. PWscf의 4³ → 6³ → 8³ 인접 변화는 +0.011341, +0.001179 eV였다. PySCF 4³ 값과 PWscf 8³ 값의 차이는 0.015201 eV였다. 기존 문헌의 SG15 PWscf 7.1 값은 4.172481 eV였다. 검토한 공개 문헌 자료에는 실제 SCF 격자와 원래 ICSD 좌표가 기록되어 있지 않다. [문헌 데이터와 출처](../validation/literature/materials-reference.json) · [원 논문](https://doi.org/10.1038/s41524-025-01855-4)

PySCF의 4³ → 더 조밀한 격자 변화와 4³ 삼중제타 기저의 효과는 이 비교에서 측정하지 않았다. 앞선 4³ 연구에서는 GTH-SZV에서 GTH-DZVP로 바꿨을 때 SCF와 경로를 합친 표본 갭이 6.230322 → 4.187655 eV로 변했다. 이번 두 엔진 차이를 PySCF의 기저 수렴 오차 상한으로 사용할 수 없다. [이전 4³ 기저 민감도](crystal-basis-validation.md)

## PySCF의 보조 격자와 궤도 기저 변화

3³ SCF 격자와 GTH-DZVP를 고정하고 FFT 격자를 33³에서 41³으로 늘렸을 때 공통 경로 갭은 **4.156539130 → 4.156540284 eV**였다. 변화량 +0.000001154 eV는 이 SCF 격자와 기저에서 측정한 보조 격자 민감도다.

2³ SCF 격자와 FFT 33³을 고정하고 GTH-DZVP에서 GTH-TZVP로 바꿨을 때 공통 경로 갭은 **4.011285675 → 4.011219447 eV**였다. 변화량은 −0.000066228 eV였다. GTH-TZVP는 검증 스크립트에서 Quantum Lab과 동일한 셀 구성과 PySCF KRKS 설정으로 직접 실행했다. 엔진은 겹침 행렬의 특이성을 경고했으며, 명목 34개 중 SCF에서 30~32개, 경로에서 29~32개 궤도 방향을 보존했다. 네 번째와 다섯 번째 띠가 모두 남아 있음을 확인했다. 이 결과로 4³에서의 삼중제타 변화나 기저 완비 한계를 추정할 수는 없다. [PySCF GTH-TZVP 정의](https://github.com/pyscf/pyscf/blob/v2.15.0/pyscf/pbc/gto/basis/gth-tzvp.dat)

## PWscf 컷오프 변화

4³ SCF 격자에서 파동함수 컷오프와 밀도 컷오프를 한 번에 하나씩 바꿨다.

| 파동함수 컷오프 (Ry) | 밀도 컷오프 (Ry) | 공통 경로 간접갭 (eV) |
| ---: | ---: | ---: |
| 60 | 480 | 4.158618 |
| 80 | 480 | 4.159934 |
| 100 | 480 | 4.160042 |
| 80 | 320 | 4.159942 |

밀도 컷오프가 480 Ry일 때 파동함수 컷오프 60 → 80 → 100 Ry의 인접 변화는 +0.001316, +0.000108 eV였다. 파동함수 컷오프가 80 Ry일 때 밀도 컷오프 320 → 480 Ry의 변화는 −0.000008 eV였다. 이 수치는 이 구조, 가상퍼텐셜, 표본에서의 민감도다.

## 재현

Quantum Lab과 저장소의 Python 의존성이 설치된 환경에서 PWscf를 별도로 준비한다. 탄소 UPF는 저자의 고정 커밋에 있는 CC BY-SA 4.0 파일을 사용한다. 실행기는 이 파일의 SHA-256을 확인하고 각 작업 폴더에 복사한다. 결과 자료에는 궤도·가상퍼텐셜 정의와 실행 파일의 해시, 생성된 입력과 엔진 출력의 해시, 100개 경로 좌표, 네 번째와 다섯 번째 띠의 고유값, SCF 표본 좌표, PWscf의 축소 격자 가중치가 들어 있다. 다섯 번째 띠 열 전체의 최솟값과 네 번째 띠 열 전체의 최댓값의 차이로 표를 재계산할 수 있다. 출력 해시는 이번 실행 원본을 식별하며, 재실행 결과는 좌표와 갭 수치로 비교한다. [재현 스크립트](../validation/diamond_cross_engine.py) · [실행 자료](../validation/diamond-cross-engine-results.json)

```bash
mkdir -p .cache/diamond-cross-engine-replay
curl --fail --location \
  'https://raw.githubusercontent.com/MaxGrossmann/mbpt_benchmark/1f1af6474ecb7b8c3d3bd8318d067022bb5b3019/g0w0_benchmark/pseudo/PBE/C.upf' \
  --output .cache/diamond-cross-engine-replay/C.UPF
sha256sum .cache/diamond-cross-engine-replay/C.UPF
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 .venv/bin/python validation/diamond_cross_engine.py \
  --work-dir .cache/diamond-cross-engine-replay \
  --cli .venv/bin/quantum-lab \
  --pw "$(command -v pw.x)" \
  --carbon-upf .cache/diamond-cross-engine-replay/C.UPF \
  --output .cache/diamond-cross-engine-replay/observations.json
```

UPF의 SHA-256은 `1c674ec4fe19ee85db53e6b9ecf7cd40e70eda362cedd83f7c51c9c4081ea064`다. 실행에 쓴 Debian amd64 `quantum-espresso 6.7-3+b1`의 `pw.x`는 `bcd96679f8a8b77d1a26abe8cba9f34a17f8aef7ad2f6688c6d11fb8cf16ec6f`다. 일부 계산만 재현하려면 `--cases pyscf-k4 qe-k4`처럼 사례를 지정한다. 이미 완료한 작업은 `--replay-only`로 원본 결과를 다시 읽어 같은 정의로 갭을 추출할 수 있다. 이번 PySCF 4³ 한 건은 단일 스레드에서 약 410초가 걸렸고 작업 프로세스의 최대 RSS는 약 5.6 GiB였다.

PWscf 밴드 단계는 `calculation='bands'`, 고정 전하밀도 `startingpot='file'`, 명시적인 `K_POINTS crystal` 목록으로 네이티브 실행한다. 현재 Quantum Lab QE 경로에서 노출하는 도구는 단일점·격자 최적화·동역학이며 이 검증의 PWscf 밴드 단계는 재현 스크립트에서 실행된다. [연구 계산 지원 범위](research-workflows.md) · [PWscf 입력 문서](https://www.quantum-espresso.org/Doc/INPUT_PW.html)

## 학습용 원시셀에서 표본 바꾸기

[다이아몬드 실습](usage.md#다이아몬드의-밴드-끝점-확인하기)에서 쓰는 입방 격자 상수는 **3.5668 Å**다. 위의 두 엔진 교차검증에 쓴 3.5666060173 Å와 구분한다. 이 실습에서는 PySCF 2.15.0, PBE, GTH-PBE, SCF 기준 10⁻⁹ Eh에서 각각 계산했다. 각 행에서 SCF로 얻은 전자 밀도를 그대로 사용해 격자만 본 값과 고대칭 경로 `GXWKGLUWLK,UX`를 더한 값을 비교했다. 갭 단위는 eV다.

| SCF k점 | FFT 격자 | 경로 점 수 | 기저 | 격자 갭 | 격자 + 경로 갭 | 같은 k점에서의 최소 갭 | 전도대 끝의 t |
| ---: | ---: | ---: | --- | ---: | ---: | ---: | ---: |
| 1³ | 15³ | 40 | GTH-SZV | 6.153934 | 5.708548 | 6.153934 | 0.20000 |
| 1³ | 15³ | 40 | GTH-DZVP | 5.220882 | 3.219006 | 5.220882 | 0.40000 |
| 2³ | 15³ | 40 | GTH-SZV | 6.301128 | 6.154653 | 6.301128 | 0.20000 |
| 2³ | 15³ | 40 | GTH-DZVP | 4.619324 | 4.044358 | 5.528613 | 0.40000 |
| 2³ | 15³ | 100 | GTH-SZV | 6.301128 | 6.153097 | 6.301128 | 0.23333 |
| 2³ | 15³ | 100 | GTH-DZVP | 4.619324 | 4.009746 | 5.528613 | 0.36667 |
| 2³ | 21³ | 100 | GTH-SZV | 6.304133 | 6.153526 | 6.304133 | 0.23333 |
| 2³ | 21³ | 100 | GTH-DZVP | 4.621720 | 4.011332 | 5.530684 | 0.36667 |
| 3³ | 15³ | 100 | GTH-SZV | 6.329235 | 6.216161 | 6.329235 | 0.20000 |
| 3³ | 15³ | 100 | GTH-DZVP | 4.179130 | 4.155060 | 5.602131 | 0.36667 |

열 가지 계산에서 경로를 포함하면 가전자대 최고점은 Γ, 전도대 최저점은 역격자 분수 좌표 (t, 0, t)에 있었다. 예를 들어 3³, 15³, GTH-SZV에서 격자만 보면 Γ에서 6.329235 eV가 나오지만 두 표본을 합치면 t = 0.2에서 더 낮은 전도대를 찾아 갭이 6.216161 eV로 줄었다. Γ점만 계산한 행은 직접·간접을 판정할 수 없다.

격자와 경로를 고정하고 GTH-SZV에서 GTH-DZVP로 바꾸면 차이가 더 커질 수 있다. 이 표의 마지막 몇 자리는 재현 확인용이다. 별도의 k점과 기저 수렴 검사가 필요하며 이 고유값 차이를 관측한 광학 갭과 동일시할 수 없다.
