# 외부 코드·데이터 출처와 배포 조건

이 문서는 기술적인 출처 관리 안내다. 프로젝트 자체 소스의 배포 라이선스는 아직 정하지 않았으며, 의존성의 라이선스가 자동으로 프로젝트 전체의 라이선스가 되지는 않는다. 배포 전에 고정된 버전의 실제 LICENSE와 하위 의존성을 확인해야 한다.

## 실행·개발 의존성

| 구성요소 | 역할 | 공식 출처·대표 라이선스 |
| --- | --- | --- |
| PySCF | 분자·주기계 전자구조, ddCOSMO 에너지·기울기, 진동·RRHO와 유한 전기장 계산 | [소스와 LICENSE](https://github.com/pyscf/pyscf), Apache-2.0 |
| pyscf-properties 0.1.0 | GIAO 핵 자기 차폐 텐서 | [PySCF properties](https://github.com/pyscf/properties), Apache-2.0 |
| NumPy / SciPy | 수치 배열·선형대수 | [NumPy](https://github.com/numpy/numpy), [SciPy](https://github.com/scipy/scipy), BSD 계열 |
| ASE | 구조 입력·결정·밴드 경로 | [ASE 공식 저장소](https://gitlab.com/ase/ase), LGPL 계열; 설치 버전 확인 |
| geomeTRIC | 구조 최적화와 거리·결합각·이면각 구속 최적화 | [공식 저장소](https://github.com/leeping/geomeTRIC), BSD-3-Clause |
| RDKit | 분자 그래프·ETKDG·힘장 초기 구조 | [RDKit 소스와 라이선스](https://github.com/rdkit/rdkit), BSD-3-Clause |
| s-dftd3 | 분자 단일점과 구조 최적화의 D3(BJ) 에너지·해석적 기울기 | [s-dftd3 소스와 라이선스](https://github.com/dftd3/simple-dftd3), LGPL-3.0-or-later |
| block2 0.5.4 | 선택형 DMRG의 SU(2) 행렬곱 상태 계산 | [공식 저장소](https://github.com/block-hczhai/block2-preview), [PyPI 배포본](https://pypi.org/project/block2/0.5.4/), GPL-3.0-only |
| Intel oneMKL, Intel OpenMP, Intel 컴파일러 런타임, TBB | Linux x86-64용 block2 바이너리의 실행 의존성 | [oneMKL](https://pypi.org/project/mkl/2024.2.2/)과 패키지별 라이선스·재배포 조건 확인 |
| Basis Set Exchange | 기저 정의·메타데이터·참고문헌 | [공식 저장소](https://github.com/MolSSI-BSE/basis_set_exchange), BSD-3-Clause 코드; 개별 자료의 출처도 보존 |
| FastAPI / Pydantic / Uvicorn | API·검증·서버 | [FastAPI](https://github.com/fastapi/fastapi), [Pydantic](https://github.com/pydantic/pydantic), [Uvicorn](https://github.com/encode/uvicorn), 각 저장소 LICENSE 확인 |
| React / TypeScript / Vite | 브라우저 화면·빌드 | [React](https://github.com/facebook/react), [TypeScript](https://github.com/microsoft/TypeScript), [Vite](https://github.com/vitejs/vite), 각 저장소 LICENSE 확인 |
| 3Dmol.js | 분자·결정·CUBE 등가면 | [공식 저장소](https://github.com/3dmol/3Dmol.js), BSD-3-Clause와 포함 구성요소 고지 |
| Plotly.js | 과학 차트 | [공식 저장소](https://github.com/plotly/plotly.js), MIT |
| Lucide React | 설치판과 브라우저 실험의 기능 아이콘 | [Lucide](https://lucide.dev/license), ISC와 Feather 기반 부분의 MIT 고지 |
| Pretendard Variable 1.3.9 | 필요한 글자를 추출해 LabIntroSans와 QuantumLabSans로 이름을 바꾼 로컬 글꼴 | [원본](https://github.com/orioncactus/pretendard), SIL OFL 1.1. [소개 페이지 고지](../intro/LICENSE.txt)와 [설치판 고지](../frontend/public/FONT-LICENSE.txt)를 유지한다. |
| Noto Serif CJK KR Bold | 소개 페이지 제목과 프로그램 이름에 필요한 글자를 추출한 LabPlateSerif | [원본](https://github.com/notofonts/noto-cjk/tree/main/Serif), SIL OFL 1.1. [소개 페이지 고지](../intro/LICENSE.txt)와 [설치판 고지](../frontend/public/FONT-LICENSE.txt)를 유지한다. |
| STO-3G | [브라우저 계산의 수소부터 네온까지의 지수와 수축 계수](../frontend/src/browserLab/integrals.ts) | Hehre, Stewart, Pople, J. Chem. Phys. 51, 2657 (1969). [PySCF 기저 데이터](https://github.com/pyscf/pyscf/blob/v2.15.0/pyscf/gto/basis/sto-3g.dat)의 자릿수를 사용했다. |

독립 HTML은 [빌드 스크립트](../frontend/scripts/build-guide.mjs)가 React, React DOM, Scheduler, Lucide React와 글꼴의 고지를 문서에 넣는다.

PySCF의 Apache 라이선스만 확인하고 Libxc, libcint, BLAS 등 실제 바이너리에 들어 있는 구성요소의 조건을 생략하지 않는다. Python·npm 잠금 파일은 버전 재현성 자료이며 모든 저작권 고지를 대신하지 않는다.

DMRG 그룹은 기본 설치에서 제외합니다. v0.9.0부터 설치 ZIP에는 선택용 의존성 잠금 파일이 들어 있습니다. block2와 Intel 바이너리는 설치할 때 별도로 가져옵니다. 선택 구성을 포함한 결합 프로그램이나 바이너리를 재배포하려면 GPL-3.0-only와 각 제공자의 조건을 검토해야 합니다.

## 조사 대상의 배포 경계

| 프로그램 | 공개 저장소에서 확인할 조건 | 현재 처리 |
| --- | --- | --- |
| Psi4 | 설치한 conda 패키지 메타데이터: LGPL-3.0-only AND BSD-3-Clause AND MIT | 별도 환경의 선택적 수치 검증에 사용. 앱 wheel에는 포함하지 않음 |
| Quantum ESPRESSO | GPL-2.0-or-later 및 하위 구성요소 | 사용자 설치 `pw.x`와 원소별 UPF로 PBE 계산·공선 자성·유한변위 포논 실행. 독립 Γ점 주파수 비교에 `ph.x`와 `dynmat.x` 사용 |
| GPAW | GPL-3.0-or-later | 조사만 수행 |
| CP2K | GPL 계열과 파일·의존성별 조건 | 조사만 수행 |
| NWChem | Educational Community License 2.0 | 조사만 수행 |
| xTB | LGPL-3.0-or-later 및 포함 자료 | 조사만 수행 |
| ORCA·Gaussian | 공급자의 라이선스·사용·배포 조건 | 자동 설치·재배포하지 않음 |

프로그램을 별도 프로세스로 실행한다는 사실만으로 재배포 의무나 사용 조건이 사라지지는 않는다. 사용자 설치본을 연결하는 기능을 추가할 때도 해당 엔진과 입력·출력 자료의 조건을 확인한다.

## 과학 자료의 출처

기저·ECP·가상퍼텐셜은 이름과 실제 수치 정의, 원문 참고문헌, 제공 엔진·데이터베이스 버전을 함께 기록한다. 계산 결과를 논문에 사용하면 사용한 프로그램뿐 아니라 방법론, 기저, 함수형, 가상퍼텐셜, 보정에 필요한 인용도 확인한다.

Γ점 포논과 공선 스핀 수치 비교에는 ONCV PBE Si·Fe UPF를 사용했다. 버전과 해시가 같은 파일을 사용하면 비교 조건을 재현할 수 있다. Quantum ESPRESSO 실행 파일과 이 UPF들은 앱 패키지와 별도로 설치한다. [검증에 사용한 PBE UPF 원본](https://github.com/MaxGrossmann/mbpt_benchmark/tree/1f1af6474ecb7b8c3d3bd8318d067022bb5b3019/g0w0_benchmark/pseudo/PBE)

예제 구조는 구조·단위·생성 방법을 명시한다. 다이아몬드 예제의 격자상수와 기본 셀은 [PySCF 공식 밴드 예제](https://github.com/pyscf/pyscf/blob/master/examples/pbc/09-band_ase.py)에 근거한다. 예제는 수치 재현·학습용 입력이며 실험 구조의 불확실성이나 모든 연구 조건을 대표하지 않는다.
