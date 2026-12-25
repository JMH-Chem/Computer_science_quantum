# Quantum Lab

분자와 작은 결정의 양자화학 계산을 실행하고, 수렴 과정과 전자구조를 브라우저에서 탐색하는 로컬 연구·학습 프로그램입니다. Python/PySCF 계산부와 React 화면을 사용합니다. 외부 AI 서비스나 GPU가 필요하지 않습니다.

**[프로그램 소개와 사용법](https://jmh-chem.github.io/Computer_science_quantum/intro/)** · **[설치 없이 계산하기](https://jmh-chem.github.io/Computer_science_quantum/)** · [내 컴퓨터에 설치하기](#설치와-실행) · [실제 화면으로 따라 하기](docs/usage.md)

**[v0.11.0 설치 ZIP](https://github.com/JMH-Chem/Computer_science_quantum/releases/download/v0.11.0/quantum-lab-0.11.0-linux.zip)** · [오프라인 체험 ZIP](https://github.com/JMH-Chem/Computer_science_quantum/releases/download/v0.11.0/hydrogen-guide.zip) · [릴리즈와 체크섬](https://github.com/JMH-Chem/Computer_science_quantum/releases/tag/v0.11.0)

처음이라면 [수소 분자](https://jmh-chem.github.io/Computer_science_quantum/#hydrogen)의 거리를 **0.95 Å**로 바꿔 보세요. [분자 계산](https://jmh-chem.github.io/Computer_science_quantum/#molecule)에서는 XYZ 좌표를 입력해 전체 에너지와 쌍극자 모멘트를 구할 수 있습니다. [빛과 파장](https://jmh-chem.github.io/Computer_science_quantum/#spectrum)에서는 수소 원자가 방출하는 빛을 계산합니다. 세 체험은 모두 브라우저에서 실행됩니다. [계산 범위와 오프라인 사용법](docs/hydrogen-guide.md)

**물을 일자로 펴면 어떻게 될까요?** [물 분자 체험](https://jmh-chem.github.io/Computer_science_quantum/intro/#try-water)에서 **분자 에너지 계산하기**를 누른 뒤 **180°로 펴서 비교 계산**을 선택하세요. 결합 길이를 그대로 두고 전하의 치우침이 어떻게 달라지는지 확인합니다. 여덟 각도의 표와 그래프를 보고서로 저장하거나 [설치판에서 다시 계산](docs/usage.md#물의-결합각-여덟-개를-한-번에-비교하기)할 수 있습니다.

[다섯 역할의 모의 평가와 개선 결과](docs/persona-review.md) · [수치와 회귀 검사](docs/validation.md) · [다이아몬드의 밴드 끝점 확인하기](docs/usage.md#다이아몬드의-밴드-끝점-확인하기)

[![Quantum Lab에서 H₂ 계산을 마친 화면. 전체 에너지 −1.11675931 Eh와 수렴 완료 상태, 분자 구조와 수렴 그래프가 보인다.](docs/images/usage/molecule-result.png)](docs/usage.md#수소-분자-계산하기)

*Linux v0.11.0 학습 모드에서 두 수소 원자를 0.74 Å 간격에 놓고 RHF/STO-3G로 계산한 결과입니다.*

[물 이합체의 보정 전후 비교 화면](docs/images/usage/water-counterpoise.png) · [작업 화면을 읽는 법](docs/design-refresh.md) · [이전 화면의 흡수 스펙트럼과 NTO](docs/images/workspace.png)

[현재 완성 범위와 다음 순서](docs/release-readiness.md) · [Psi4와 실제 8개 독립 비교](docs/independent-validation.md)

[v0.3.1 논문값 비교·수치 수정](docs/literature-validation.md) · [일반 사용자 이해도 검토](docs/layperson-review.md) · [계산·브라우저 검증 기록](docs/validation.md)

[이전 v0.3 전체 테스트: Python 315개·브라우저 18개·독립 비교 8개](docs/acceptance-2026-11-14.md)

**SCF 반복은 실제 시간이 아닙니다.** 화면은 계산 중 에너지 상승과 진동도 그대로 보여줍니다. TDDFT의 여기 에너지·전이 세기와 교육용 S1→S0 모식도는 실제 들뜬 상태 이완 궤적이나 수명 계산과 구분합니다.

## 목적에 맞는 화면 선택하기

| 하고 싶은 일 | 시작할 곳 |
| --- | --- |
| 기본값으로 첫 계산 실행 | **학습 → 계산 작업 → H₂ 첫 계산 시작**. 계산 전에는 H–H 거리를 조절할 수 있습니다. 낯선 용어는 **용어 사전**에서 찾아보세요. |
| 같은 분자로 계산 조건 비교 | **학습 실험**에서 한 조건씩 바꾸고 예측과 결과를 비교하세요. |
| 내 입력으로 정밀 계산 | **전문가 → 예제 찾기**에서 물질명이나 `GW`, `Raman`, `DFT` 등으로 찾고 기저·스핀·수렴 조건을 지정하세요. |
| 설치 전 가볍게 실험 | [브라우저 실험실](https://jmh-chem.github.io/Computer_science_quantum/intro/#try)에서 시작하세요. 설치판에서는 상단의 **빠른 체험**에서 같은 실험을 열 수 있습니다. |

## 새 계산 시작하기

**전문가 → 계산 작업 → 예제 선택**에서 시작합니다. 예제는 각각 작은 입력에서 계산의 의미를 확인할 수 있게 구성했습니다.

| 확인하고 싶은 것 | 시작할 예제 또는 메뉴 | 결과를 읽는 방법 |
| --- | --- | --- |
| 두 물 분자의 상호작용이 기저 크기에 얼마나 민감한가 | **물 이합체 · BSSE 보정** | [다섯 에너지와 보정 전후의 차이](docs/precision.md) |
| 수렴한 전자 상태가 안정한가 | **늘인 H₂ · SCF 안정성** | [내부·외부 안정성과 MP2 자연 점유수](docs/precision.md) |
| 기저를 바꿔도 물성이 유지되는가 | **물 · 쌍극자 수렴 검사** | [물성별 수렴 판정과 GIAO NMR](docs/precision.md) |
| 온도에 따라 어느 분자 형태가 우세한가 | **분자 구조 만들기 → 점유율 계산 준비** | [중복 제거·축퇴도·자유에너지](docs/populations.md) |
| 전자를 더하거나 뺄 때와 빛을 흡수할 때 필요한 에너지는 어떻게 다른가 | **물 · G₀W₀와 BSE** | [준입자 갭과 광학 여기 비교](docs/advanced-methods.md#물의-준입자-갭과-흡수) |
| 여러 전자 배치를 다루려면 어떤 설정이 필요한가 | **물 · DMRG 활성 공간** | [선택 설치와 수렴 확인](docs/advanced-methods.md#물의-활성-공간-dmrg) |
| 전기장 충격이나 핵 운동에 따라 전자가 어떻게 반응하는가 | **H₂ · 실시간 전자 응답**, **H₃⁺ · 비단열 핵 운동** | [시간 전파와 구조 탐색](docs/advanced-methods.md) |
| 빛을 흡수한 뒤 방출 에너지가 달라지는 이유는 무엇인가 | **LiH · 흡수와 방출**, **LiH · 두 상태 파동묶음 이동** | [들뜬상태 최적화·진동 구조·1차원 핵 운동](docs/emission.md) |
| 반응 경로와 속도를 어떻게 구하는가 | **암모니아 · 반응 경로 탐색**, **OH 라디칼 · 열린껍질 진동** | [CI-NEB](docs/precision.md) · [동위원소·qRRHO·Wigner 보정](docs/thermochemistry.md) |
| 용액에서 반응 평형과 전극 전위는 어떻게 달라지는가 | **계산 비교**에서 저장한 구조 선택 | [반응 자유에너지·표준상태·이분자 속도·반쪽 반응](docs/reaction-balance.md) |
| 결정의 진동·전자·광학 응답은 어떤가 | **Si · 포논 분산과 상태밀도**, **다이아몬드 · 결정과 밴드** | [포논 분산](docs/dispersion.md) · [PDOS·유전함수](docs/periodic-response.md) |
| 변형·결함·표면·스핀의 영향은 어떤가 | **재료 → 정밀 분석**, **계산 비교**, **평면파 전자구조 보정** | [탄성 행렬](docs/precision.md) · [재료 에너지](docs/material-balance.md) · [DFT+U와 SOC](docs/qe-relativistic.md) |

[![물의 기준 갭과 준입자 갭, 첫 단일항 여기 에너지를 비교하는 실제 계산 화면](docs/images/usage/water-gw-bse.png)](docs/advanced-methods.md)

*물의 PBE0/6-31G 예제에서 G₀W₀ 준입자 갭은 16.7823 eV이고, 전자와 정공의 상호작용을 고려한 BSE 첫 단일항 여기는 7.7666 eV입니다.*

## 기능과 지원 범위 — v0.11.0

| 대상 | 현재 계산과 탐색 |
| --- | --- |
| 분자 | RHF/UHF, RKS/UKS, 구조 최적화, 닫힌껍질 singlet TDA·TDDFT, SCF 이력, 밀도·오비탈, 여기 에너지·흡수 스펙트럼·NTO |
| 전자 상관 | 닫힌껍질 RHF 기준 MP2·CCSD·CCSD(T)·CISD·FCI·CASCI·CASSCF·CASCI 기준 NEVPT2, 동결 궤도·활성 공간 설정 |
| 다체 계산·시간 전파 | [분자 G₀W₀·BSE, 선택형 DMRG-CASCI, 실시간 TDHF·TDDFT, 다원자 FCI 에렌페스트](docs/advanced-methods.md) |
| 발광 | [흡수·방출과 0 K 내부전환 모형](docs/emission.md), 외부 비복사 속도 또는 모형 추정에 따른 수율·수명, LiH 1차원 핵 파동묶음 |
| 추가 응답·진동 | HF-TDA(CIS)·TDHF, singlet EOM-EE-CCSD 여기 에너지, 조화 진동·IR 세기·라만 활성도·정적 분극률·정상 모드 시각화·조건부 RRHO 열화학 |
| 분자 물성·구조 | Mulliken·Löwdin 전하, 쌍극자, 스핀 진단, 3D에서 원자 간 거리·결합각·이면각 측정, 실제 최종 구조로 새 계산 |
| 주기계 | 작은 중성 3차원 비금속 결정의 PBE, GTH 기저·가상퍼텐셜, k점, 가전자 밀도·밴드·DOS·표본 직접/간접 갭 |
| 자체 교육 계산기 | PySCF 원자 궤도 적분과 NumPy로 직접 구현한 RHF 반복, 행렬·수렴 과정 비교 |
| 학습 실험 | 기저·DFT 격자·함수형·H₂ 결합 거리·물의 결합각·결정 k점·FFT 격자·상관 방법의 8종 비교, 예측·그래프·해석·이력 |
| 공통 | XYZ/CIF 입력, 학습·전문가 보기, 조건 비교, 실행·취소·재접속, HTML 보고서·CSV·재현용 ZIP·명령행 실행 |
| 구조 준비 | 내장 분자 이름·SMILES·원자/결합 편집, RDKit 3D 후보 생성, SDF 컨포머 가져오기·계산 결과를 붙인 SDF 저장, 결정 표면·초격자·공공 구조 생성 |
| 연구 작업 | ddCOSMO·D3(BJ) 단일점·구조 최적화, 구속 최적화·완화 PES 스캔, 전이상태·양방향 IRC·기체 단분자 TST, Quantum ESPRESSO 결정 단일점·셀 최적화·고정 셀 MD·포논 분산·공선 자성·DFT+U·SOC |

첫 예제는 H₂, H₂O, 포름알데히드, 다이아몬드입니다. 기본 기저·격자·k점은 작은 예제를 빠르게 탐색하기 위한 값입니다. 연구에 사용할 때는 기저, 수치 격자, k점과 수렴 허용오차를 별도로 검증해야 합니다.

PySCF 결정 경로는 작은 중성 비금속의 고정 셀 PBE입니다. 금속 점유, 표면·결함의 주기 초격자, 셀 최적화와 짧은 동역학에는 사용자 설정 Quantum ESPRESSO 경로를 선택합니다. [설정과 작업 흐름](docs/research-workflows.md) · [방법론 안내](docs/methods.md)

상관 계산의 저장 오비탈·밀도·원자 전하는 **RHF 기준**이며 상관 에너지와 구분합니다. EOM-CCSD는 여기 에너지를 제공하고 전이 세기·NTO는 제공하지 않습니다. FCI/CAS에는 행렬식 수·메모리 추정 한계가 있고 NEVPT2는 활성 궤도 8개 이하로 제한합니다. 활성 공간을 자동으로 화학적으로 적절하게 선택했다고 주장하지 않습니다.

다이아몬드의 PBE 밴드갭은 같은 구조에서도 기저와 k점 표본에 따라 달라집니다. 두 엔진에 같은 100개 경로점을 주어 얻은 갭과 설정별 변화량을 함께 공개합니다. [PySCF·Quantum ESPRESSO 교차검증](docs/diamond-cross-engine.md)

v0.3.1에서는 낮은 여기 상태가 누락될 수 있는 응답 계산을 수정했습니다. 이전 버전의 EOM·TDA·TDHF·TDDFT 결과는 새 계산으로 상태 순서를 확인하세요. 과거 결과는 변경하지 않고 화면에 재계산 안내를 표시합니다. [재현 사례와 수정 근거](docs/literature-validation.md)를 참고하세요.

## 계산화학 연구 예제

프로그램의 **전문가 → 계산 작업 → 예제 선택**에서 다음 계산을 시작할 수 있습니다.

| 알아볼 질문 | 예제와 결과 |
| --- | --- |
| 뷰테인의 중앙 결합을 돌리려면 에너지가 얼마나 필요한가? | **뷰테인 · 회전 장벽**에서 이면각을 고정하고 나머지 구조를 최적화해 각도별 에너지와 장벽을 구합니다. |
| 온도가 올라가면 암모니아 반전 속도는 어떻게 변하는가? | **NH₃ · 온도별 우산 반전 속도**에서 양방향 IRC로 확인한 최소점과 전이상태의 자유에너지 차이로 단분자 속도상수(s⁻¹)를 구합니다. |
| 물 분자는 물속에서 어떤 구조로 안정해지는가? | **H₂O · 용액에서 구조 최적화**에서 ddCOSMO와 D3(BJ)를 적용해 구조와 에너지를 함께 구합니다. |
| CO₂의 IR과 라만 스펙트럼에는 어떤 진동이 나타나는가? | **CO₂ · IR과 Raman 선택 규칙**에서 같은 정상 모드의 IR 세기, 라만 활성도와 진동수를 비교합니다. |
| 결정의 격자는 어떻게 진동하고 전자 스핀은 어떻게 정렬되는가? | **Si · Γ점 포논**과 **bcc Fe · 공선 스핀 자성**에서 각각 Γ점 진동수와 셀의 자기 모멘트를 구합니다. Quantum ESPRESSO와 해당 원소의 PBE UPF가 필요합니다. |

[화면에서 연구 예제 실행하기](docs/usage.md#연구-예제로-직접-계산하기) · [조건·검증값·파일 안내](docs/research-workflows.md)

## 설치와 실행

Linux x86-64와 Windows WSL2 Ubuntu에서 [설치 ZIP](https://github.com/JMH-Chem/Computer_science_quantum/releases/download/v0.11.0/quantum-lab-0.11.0-linux.zip)을 새 폴더에 풀고 [uv](https://docs.astral.sh/uv/getting-started/installation/)를 설치한 뒤 해당 폴더에서 아래 두 명령을 실행합니다. 첫 설치에는 Python 3.12와 잠금 파일에 기록된 의존성을 내려받을 인터넷 연결 또는 해당 파일의 로컬 캐시가 필요합니다.

```bash
bash install-linux.sh
.quantum-lab-venv/bin/quantum-lab serve
```

브라우저에서 [내 컴퓨터의 Quantum Lab](http://127.0.0.1:8000/)을 열고 **H₂ 첫 계산 시작**을 누릅니다. 계산과 기록은 이 컴퓨터에 보관됩니다. 설치본 안의 `guide.html`은 브라우저로 열어 오프라인에서도 체험할 수 있습니다. [이전 설치판의 계산 기록 옮기기](docs/usage.md#이전-설치판의-계산-기록-옮기기)

### 소스에서 실행

새 기능은 저장소의 `work` 브랜치에서 사용합니다. [공식 저장소](https://github.com/JMH-Chem/Computer_science_quantum)

Python **3.12**, Node.js **24 LTS**, npm, [uv](https://docs.astral.sh/uv/)가 필요합니다. 저장소 루트에서 실행합니다.

```bash
git clone --branch work https://github.com/JMH-Chem/Computer_science_quantum.git
cd Computer_science_quantum
uv sync --frozen
npm --prefix frontend ci
npm --prefix frontend run build
uv run quantum-lab serve
```

**DMRG를 사용하는 Linux x86-64 사용자**는 위의 두 uv 명령을 각각 `uv sync --frozen --group dmrg`와 `uv run --frozen --group dmrg quantum-lab serve`로 바꾸세요. v0.11.0 설치 ZIP을 사용하는 경우에는 `bash install-linux.sh --dmrg`로 설치합니다. [설치 조건과 예제](docs/advanced-methods.md#물의-활성-공간-dmrg)

같은 절차를 묶은 `./scripts/setup.sh`와 실행용 `./scripts/start.sh`도 제공합니다. 예를 들어 `./scripts/start.sh --port 8001 --data-dir /path/to/data`로 포트와 저장 위치를 지정할 수 있습니다.

브라우저에서 로컬 서버의 8000 포트로 접속합니다. 계산과 데이터는 사용자 컴퓨터에 남습니다. 프런트엔드 자산도 로컬에서 제공하므로 매번 외부 CDN에서 시각화 코드를 가져오지 않습니다.

기본 데이터 폴더는 실행 위치 아래 `.quantum-lab/`입니다. 다른 위치에 보관하려면 실행 전에 지정합니다.

```bash
export QUANTUM_LAB_DATA="$HOME/quantum-lab-data"
uv run quantum-lab serve
```

같은 데이터 폴더에 서버를 여러 개 실행하지 마세요. 계산 자원은 작업당 스레드 수와 메모리 예산으로 조정합니다. PySCF 메모리 설정은 운영체제 수준의 강제 제한이 아니므로 실제 사용량은 설정값보다 클 수 있습니다.

### Windows WSL2

1. Windows PowerShell에서 `wsl -l -v`를 실행해 Ubuntu 행의 `VERSION`이 `2`인지 확인합니다. 처음 설치한다면 관리자 PowerShell에서 `wsl --install -d Ubuntu-24.04`를 실행하고 Windows의 안내에 따라 재시작한 뒤 Ubuntu 사용자 계정을 만듭니다. [Microsoft WSL 설치 안내](https://learn.microsoft.com/ko-kr/windows/wsl/install)
2. Ubuntu 홈 폴더에 ZIP을 풀고 **Ubuntu 터미널**에서 [설치와 실행](#설치와-실행)을 따라 하세요.
3. Ubuntu 터미널을 열어 둔 채 **Windows 브라우저**에서 [내 컴퓨터의 Quantum Lab](http://127.0.0.1:8000/)을 열고 **H₂ 첫 계산 시작**을 누릅니다. 다음에는 Ubuntu에서 설치 폴더로 이동한 후 같은 서버 명령을 실행하면 기존 기록을 다시 열 수 있습니다.

GitHub의 Windows Server 가상 머신에서 Ubuntu WSL2와 Windows용 Chrome으로 [v0.11.0 DMRG 선택 설치](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/50539666480)와 [공개 ZIP 기본 설치](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51826137613)를 검사했습니다. 16GB 실물 Windows 10·11 PC에서의 설치와 체감 성능은 아직 확인하지 못했습니다. [v0.7.0 Windows 검증](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46939791224) · [같은 검사를 다시 실행하는 방법](docs/validation.md#wsl2-확인표)

## 첫 계산

**빠른 체험**은 브라우저에서 입력한 조건으로 계산합니다. 기본 H₂ 예제에서는 **RHF**를 고르면 설치판의 기본값과 비교할 수 있습니다. 설치판은 별도의 PySCF 엔진으로 계산하고 입력 조건과 결과를 기록합니다. [브라우저 계산기와 검산 데이터](docs/hydrogen-guide.md)

1. 처음 화면에는 수소 분자가 준비되어 있습니다. **H₂ 첫 계산 시작**을 눌러 실행하고 **결과 보기**로 이동합니다. 다른 예제를 골랐거나 입력을 바꾸면 **계산 시작**으로 해당 조건을 실행합니다.
2. 계산을 실행하고 에너지와 수렴 지표를 확인합니다. 반복 번호는 계산 알고리즘의 단계입니다.
3. 수렴 후 결과를 열어 밀도나 특정 오비탈의 등가면을 생성합니다. 3D 격자는 요청 시 별도 계산하므로 생성 시간이 걸릴 수 있습니다.
4. 포름알데히드 TDA/TDDFT 예제로 여기 상태와 흡수 스펙트럼을 확인합니다. 스펙트럼의 폭을 바꾸는 것은 표시 설정이며 계산된 여기 에너지와 oscillator strength를 바꾸지 않습니다.
5. 다이아몬드 예제로 전환하여 단위격자, SCF, 밴드 구조를 확인합니다. Γ점 결과와 k점 격자 계산의 차이는 수렴 검토의 출발점입니다.
6. 계산 조건을 바꿔 새 작업으로 실행한 뒤 결과를 비교합니다. 각 작업의 입력과 결과가 독립적으로 보존됩니다.

분자 오비탈은 비제한 계산에서 α/β 성분을 선택합니다. NTO 등가면은 선택한 여기 상태의 가장 큰 가중치 쌍을 제공합니다. 주기계에서는 가상퍼텐셜로 제거된 핵심 전자를 포함하지 않는 가전자 밀도를 표시하며, 주기계 오비탈·NTO 등가면은 제공하지 않습니다.

파일에서 분자는 XYZ, 결정은 CIF를 가져올 수 있습니다. 좌표와 격자 길이의 단위는 Å입니다. 스핀 입력은 `Nα − Nβ`이며 다중도 자체가 아닙니다. 잘못된 전하·스핀이나 지원하지 않는 기저 조합은 오류 내용을 확인하고 수정해야 합니다.

학습 보기와 전문가 보기 사이를 오가도 계산 입력과 결과는 유지됩니다. 마지막 보기 설정은 이 브라우저에 남습니다. 원자 모형은 방향키로 돌리고 Home 키로 초기화할 수 있습니다. 표시 방식과 확대율은 계산을 바꾸지 않습니다.

## 학습 실험

상단 **학습 실험**에서 기저를 바꿀 때 에너지가 어떻게 달라질지 예상하고 **기저 3개 비교 시작**을 누릅니다. 같은 물 구조·RKS/PBE·적분 격자·SCF 기준에서 STO-3G, def2-SVP, def2-TZVP 계산을 차례로 실행합니다.

표와 그래프에서 전체 에너지, 바로 이전 기저와의 ΔE, 기저 함수 수, SCF 반복 수, 실행 시간과 최대 메모리를 확인합니다. **자세히**를 누르면 해당 계산의 SCF와 전자밀도를 탐색할 수 있습니다. 실험 이력은 다시 열 수 있고 JSON·CSV로 내보낼 수 있습니다. 응답이 끊긴 시작 요청을 재전송해도 같은 실험이 중복 생성되지 않습니다.

SCF 수렴은 기저 수렴이나 실험값의 정확도를 보증하지 않습니다. 비교에 필요한 조건과 최종 수렴이 확인되지 않은 에너지는 비워 두며, 중간 계산이 실패하면 그 앞뒤의 ΔE를 임의로 연결하지 않습니다.

[실제 실험 화면](docs/images/basis-experiment.png) · [구현 순서·과학적 규칙·검증 기록](docs/development-v02.md)

v0.3에서는 위 기저 실험 외에 물의 적분 격자·함수형·HF/MP2/CCSD 비교, H₂ 결합 거리 곡선, 다이아몬드 k점·FFT 격자 비교를 선택할 수 있습니다. 저장된 실험은 당시 조건과 설명을 그대로 복원합니다. 결정의 셀 전체 에너지와 원자당 에너지는 별도 지표입니다.

[H₂ 결합 거리 실험 화면](docs/images/experiment-scan.png) · [결정 격자 실험 화면](docs/images/experiment-crystal.png)

## 상관·진동·재료 물성 탐색

분자 단일점에서 MP2·CC·CI·CAS 등을 선택하면 **전자 상관** 탭에서 기준 에너지, 상관 에너지와 최종 수렴을 확인합니다. 원자 전하와 쌍극자는 **물성·전하** 탭에 있습니다. EOM-EE-CCSD는 CCSD 바닥상태 위 singlet 여기 에너지를 별도로 보여 줍니다.

진동·열화학은 먼저 HF 또는 지원 DFT로 구조를 최적화한 뒤 **최종 구조로 새 계산**을 눌러 조화 진동 작업을 선택하는 흐름이 유용합니다. IR을 요청하면 실제 변위 구조의 SCF 쌍극자를 계산하므로 시간이 더 걸립니다. 정상 모드의 이동은 임의 진폭의 모식도이며, 허수 모드는 음수 진동수로 표시합니다. 정지점이 아니거나 0 이하의 진동 모드가 있으면 RRHO 열화학 값은 제공하지 않습니다.

결정의 DOS는 균일 SCF k점 격자의 값이며, 밴드 경로에서 나온 점을 균일 가중치로 섞지 않습니다. 상태 수·전자 수 적분과 Gaussian 표시 폭을 함께 확인할 수 있습니다. 밴드의 에너지 기준과 DOS의 에너지 기준은 표시된 VBM 정의를 따릅니다.

기본 Gaussian 폭에서 넓은 에너지 범위가 필요한 경우 확장 DOS 격자를 사용합니다. 확장 결과에서는 **전체 범위**와 **밴드 가장자리** 보기를 전환할 수 있습니다. 적분과 DOS CSV는 전체 범위를 사용합니다.

전문가 보기에서는 4×4×4 k점 격자도 선택할 수 있습니다. 격자를 촘촘하게 하면 계산 시간과 메모리 사용량이 늘어납니다. [다이아몬드 k점 세분 측정값](docs/diamond-kmesh-refinement.json)

**계산 비교 → 결정 밴드갭**에서 SCF 격자 전용 간접 갭과 밴드 경로를 포함한 간접 갭을 나란히 볼 수 있습니다. 기준 계산과 구조·기저·FFT·SCF 설정·밴드 경로 표본이 일치하면 두 갭의 차이를 표시합니다. 표의 시간과 최대 RSS는 각 작업에서 측정한 값입니다. **밴드갭 비교 CSV**는 현재 표시된 행을 기준 계산, 원본 정밀도의 수치, 비교 진단과 함께 저장합니다.

계산의 **보고서**는 외부 서비스 없이 인쇄할 수 있는 HTML입니다. **재현 ZIP**에는 입력·결과·이벤트·기저·산출물과 SHA-256 목록이 들어갑니다. 실행 중인 작업의 파일 묶음은 종료 후 제공합니다.

## 브라우저 없이 실행

```bash
uv run quantum-lab examples
uv run quantum-lab example water_mp2 > water-mp2.json
uv run quantum-lab run water-mp2.json --json-events
uv run quantum-lab doctor --json
```

명령행 계산은 기본적으로 `.quantum-lab-cli/`에 보관합니다. `--data-dir`로 위치를 바꿀 수 있습니다. 같은 데이터 폴더를 사용하는 서버가 있거나 미완료 작업이 남아 있으면 임의로 재실행하지 않습니다. 종료 코드는 성공 0, 실패·잘못된 입력 1, 미수렴 2, 사용자 중단 130입니다.

### 화면을 포함한 설치 패키지

```bash
npm --prefix frontend run build
uv run python scripts/package_release.py
```

`dist/`에 새 버전 폴더를 만들고 Linux 설치 ZIP, wheel, 잠금 파일, 검증 매니페스트와 독립 실행 체험 HTML을 저장합니다. ZIP의 `install-linux.sh`는 파일 해시를 확인하고 패키지 전용 가상환경에 설치합니다. 수동 설치 시 Python 3.12 환경에서 아래 명령을 사용합니다.

```bash
uv venv --python 3.12 .venv
uv pip sync --python .venv/bin/python --require-hashes requirements.lock.txt
uv pip install --python .venv/bin/python --no-deps quantum_lab-0.11.0-py3-none-any.whl
.venv/bin/quantum-lab serve
```

wheel에는 화면 자산이 들어 있으므로 설치한 컴퓨터에서 Node.js로 다시 빌드할 필요가 없습니다. Python 의존성은 별도로 설치하며, 오프라인 설치는 해당 플랫폼의 의존성 파일이나 캐시도 필요합니다. [WSL2 검증 범위](docs/validation.md#wsl2-확인표)

## 내 입력으로 반복 계산하기

- **분자 구조 측정**은 3D 창에서 원자를 순서대로 선택해 거리(Å), 결합각(°), 이면각(°)을 읽습니다. [물 분자의 결합각 재기](docs/usage.md#물-분자의-결합각-재기)
- **분자 컨포머**는 전문가 보기의 **분자 구조 만들기**에서 생성하거나 SDF 파일로 가져옵니다. 같은 조건으로 계산한 뒤 구조에 에너지와 순위를 붙여 SDF로 저장하거나, 순위표를 CSV로 내보낼 수 있습니다. [예제 SDF로 따라 하기](docs/usage.md#내-sdf-파일로-비교하기)
- **평면파 수렴 비교**는 전문가 보기에서 Quantum ESPRESSO 고정 셀 단일점의 세 축 k점 또는 컷오프를 설정해 시작합니다. 변수 하나만 바꾼 계산들의 원자당 에너지 차이를 확인하고 CSV로 저장합니다.
- **계산 입력 복원**은 설정의 **XYZ / CIF / JSON**에서 결과 JSON 또는 재현 ZIP 안의 `input.json`을 선택합니다. 입력과 조건을 확인한 뒤 새 계산을 실행합니다. 명령행에서도 `quantum-lab run 파일명.json`으로 재실행할 수 있습니다.

[연구 작업별 설정과 해석](docs/research-workflows.md)

## 작업 기록과 재현성

- 브라우저를 닫았다가 다시 열어도 서버가 실행 중이면 작업 기록과 진행 상황을 다시 확인할 수 있습니다.
- 서버 종료와 컴퓨터 종료 후에는 실행 중 프로세스가 유지된다고 가정하지 않습니다. 중단 상태와 남아 있는 데이터로 판단합니다.
- `unconverged`는 성공과 다릅니다. 중간 그래프가 있어도 수렴한 물성값으로 사용하지 마세요.
- 작업별 입력 JSON, 엔진 버전, 기저 정의·출처, 최종 결과, 이벤트와 로그를 함께 보관합니다.
- v0.3의 새 작업은 시작 시점의 앱·Python·의존성 버전과 Python 소스 SHA-256을 `environment.json`에 보존합니다. 이미 계산한 과거 작업에는 나중의 버전을 소급 기입하지 않습니다.
- JSON은 입력·결과 보관, CSV는 수렴 이력 분석, XYZ/CIF는 구조, CUBE는 밀도·오비탈 등가면 재사용에 적합합니다.
- 결과 파일과 체크포인트는 현재 설치한 엔진 버전에 의존할 수 있습니다. 다른 버전에서 재계산할 때는 새 작업을 만들고 조건을 비교합니다.

로컬 서버는 루프백 주소를 기본으로 사용합니다. 사용자 계정·원격 인증·공유 서버 운영 기능을 갖춘 서비스는 아닙니다. 연구실 네트워크에 공개하려면 별도의 인증과 운영 설계가 필요합니다.

## 개발과 검증

백엔드와 개발용 화면은 별도 터미널에서 실행할 수 있습니다.

```bash
uv run quantum-lab serve
```

```bash
npm --prefix frontend run dev
```

개발 화면은 API 요청을 로컬 백엔드로 프록시합니다. 프로덕션 화면을 사용하려면 변경 후 다시 `npm --prefix frontend run build`를 실행합니다.

```bash
uv run pytest
npm --prefix frontend run build
```

실제 과학 계산 테스트는 CPU 시간이 필요합니다. 테스트 명령, 수치 허용오차, 브라우저 검증과 미검증 항목은 [검증 기록](docs/validation.md)을 기준으로 확인하세요.

별도의 Psi4 환경을 사용한 선택적 독립 비교는 [검증 환경 안내](validation/README.md)를
따릅니다. 앱의 필수 의존성은 늘리지 않으며, 같은 BSE 기저의 HF·MP2·CCSD와
서로 다른 격자를 명시한 PBE 비교를 재현할 수 있습니다.

## 설계와 참고 자료

- [기존 계산 프로그램 비교·설계 조사](docs/research.md)
- [방법론·기저·함수형 및 과학적 해석](docs/methods.md)
- [구조·API·엔진 추가 방법](docs/architecture.md)
- [검증 기록과 재현 절차](docs/validation.md)
- [v0.2 기저 비교 실험 개발 과정](docs/development-v02.md)
- [v0.3 확장·검증·남은 결정 사항](docs/development-v03.md)
- [의존성·데이터 출처와 배포 조건](docs/third-party.md)

프로젝트 자체 코드에는 별도의 라이선스를 지정하지 않았습니다. 사용한 라이브러리와 기저·가상퍼텐셜 자료의 출처 및 이용 조건은 [의존성·데이터 출처와 배포 조건](docs/third-party.md)에 정리했습니다.
