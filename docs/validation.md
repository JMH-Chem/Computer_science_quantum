# 검증 기록과 재현 절차

이 파일은 실행한 검증과 앞으로 실행할 항목을 구분한다. 테스트 코드가 존재하거나 설치 명령이 성공했다는 사실만으로 수치 계산과 화면 동작을 검증했다고 표시하지 않는다.

## v0.11.1 화면과 설치판 검증

[소스 6b4e471](https://github.com/JMH-Chem/Computer_science_quantum/commit/6b4e47107fd62fac11161d604f917cc98637c303) · [공개 파일](https://github.com/JMH-Chem/Computer_science_quantum/releases/tag/v0.11.1) · [실제 화면과 사용법](usage.md)

### 첫 화면과 계산 결과

- Linux에서 v0.11.0과 v0.11.1을 각각 설치 ZIP으로 준비했다. Chromium에서 기록과 캐시가 없는 새 브라우저 컨텍스트로 첫 수소 구조를 열고 자바스크립트 요청의 `decodedBodySize`를 더했다. 6,086,565바이트에서 1,245,544바이트로 약 79.5% 줄었다. 그래프를 그릴 때만 Plotly를 추가로 불러온다. 설치 ZIP에는 두 버전 모두 Plotly가 들어 있다.
- 로컬 서버에서 1440×972px, Chromium 156 헤드리스 모드로 두 버전의 실행 순서를 번갈아 가며 각 5회 측정했다. 매번 새 브라우저 컨텍스트를 사용했다. 첫 콘텐츠 표시 시간(First Contentful Paint)의 중앙값은 2.140초에서 0.424초로 줄었다. 이는 이 환경의 시작 화면 측정치다. 수치 계산 시간과 실물 PC에서의 속도는 별도로 측정해야 한다.
- [그래프 복구 검사](../frontend/e2e/workbench-design.spec.ts)에서 Plotly 요청만 차단하고 수소 계산을 끝냈다. 차단을 풀고 새로고침하자 같은 에너지와 수렴 그래프가 보였다. 계산 제출은 한 번이었다.
- [구조 검사](../frontend/e2e/geometry-measurement.spec.ts)는 기울어진 세 원자와 직선 배치에서 정면 투영 전후의 원자 간 거리를 비교하고 입력 좌표가 변하지 않았는지 확인한다. [브라우저 검사](../frontend/e2e/browser-lab.spec.ts)에서는 물의 104.5°와 180° 표시, 회전과 시점 복구를 확인한다.
- Chromium에서 320~1920px 사이 46가지 폭으로 소개·설치, 브라우저 계산, 설치판의 학습·전문가·결과 등 12가지 화면을 점검했다. 가로 넘침과 주요 버튼 겹침이 없었다. 별도로 12가지 화면에서 axe-core의 WCAG 2.0·2.1 A·AA와 권장 사항 검사를 실행했다. 자동 검사가 찾은 위반은 없었다. 실사용자 관찰과 보조기기 사용성은 이 검사의 범위 밖이다.

### 계산과 배포

브라우저에서 물의 결합각 여덟 개를 계산한 뒤 PySCF 내장 STO-3G와 비교했다. 최대 에너지 차이는 9.10×10⁻¹³ Eh 이내였다. 설치판의 Basis Set Exchange STO-3G와의 차이는 2.52×10⁻⁸ Eh 이내였다. 375px 터치 화면을 모사한 오프라인 체험에서 O–H 길이를 0.9600 Å로 바꿔 여덟 조건을 저장했다. 설치판에 옮긴 원자 좌표는 모두 일치했다. CSV 내보내기와 결과 복원, v0.10.0의 물 입력 불러오기도 확인했다.

| 검사 | 결과 |
| --- | --- |
| [GitHub Actions Linux](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51886236814) | Python 검사 710개, Chromium 시나리오 89개 통과. Chromium·Firefox·WebKit에서 체험을 열어 네트워크를 끊고 계산했다. 외부 Quantum ESPRESSO가 필요한 두 시나리오는 별도로 검사했다. |
| Linux x86-64 기본 설치 | 의존성 48개가 호환됐다. [별도 환경의 Psi4와 여덟 사례를 대조](independent-validation.md)해 모두 허용오차 이내였다. |
| Linux x86-64 DMRG 선택 설치 | 의존성 55개가 호환됐고 설치 ZIP에서 Chromium 시나리오 91개를 모두 통과했다. Quantum ESPRESSO로 실리콘 포논과 철의 자기 상태를 계산하고 알루미늄 표면 계산의 복구와 내보내기를 확인했다. |
| [Windows Server 2025의 WSL2 · 소스에서 만든 ZIP](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51886235771) | DMRG 선택 설치와 Windows Chrome 검사 18개 통과. [첫 실행](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51885393052)에서 카메라 계산 코드를 임시 검사 폴더에 복사하지 않아 중단된 문제를 [검사 스크립트](../validation/wsl2-smoke.ps1)에서 수정했다. |
| [Windows Server 2025의 WSL2 · 공개 ZIP](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51889787893) | GitHub에서 설치 ZIP을 내려받아 SHA-256을 대조했다. 기본 설치 후 Windows Chrome 검사 13개가 통과했다. 서버 재접속과 CUBE 파일 내용도 확인했다. |

실물 16GB Windows 10·11 PC에서의 설치와 사용성은 확인하지 못했다.

### 공개 파일 확인

2026년 12월 26일(한국 시간) [릴리즈 업로드](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51889731725) 후 공식 링크로 설치 ZIP, 오프라인 체험 ZIP, `SHA256SUMS`를 다시 받았다. 세 파일이 로컬에서 검사한 파일과 바이트 단위로 일치하고 설치 ZIP의 커밋 번호가 태그와 일치했다.

[GitHub Pages 배포](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51889805476)가 성공했다. 이 검증 환경의 프록시가 Pages 도메인 연결 단계에서 403을 반환해 공개 주소의 직접 응답은 확인하지 못했다. GitHub가 배포한 파일 35개를 내려받아 [배포 커밋](https://github.com/JMH-Chem/Computer_science_quantum/commit/255794196582c25b3a9e5efbb37dc50abd18e657)과 대조한 뒤, 그 파일로 [소개 화면과 체험 검사](../frontend/scripts/check-intro.mjs)를 통과했다.

웹 체험의 `index.html`과 두 ZIP에 들어 있는 `guide.html`은 같은 파일이었다. 공개 ZIP의 HTML을 오프라인 Chromium에 불러와 물의 104.5°와 180° 비교, 각도 8개 그래프, 수소 방출선 656.47 nm를 확인했다. 외부 HTTP 요청은 없었다. v0.11.0 공개 체험에서 저장한 물의 JSON도 새 설치판에 불러왔다. 파일을 열 때는 계산 요청이 없었으며 실행 후 원자 좌표가 일치했다.

## v0.11.0의 사용자 과제와 수치 검증

[다섯 역할의 모의 평가](persona-review.md) · [사용법과 화면](usage.md) · [검증 코드](../validation/browser_lab.py)

같은 좌표로 브라우저의 RHF와 PySCF 2.15.0을 비교했다. 15개 구조의 에너지 차이는 최대 9.24×10⁻¹³ Eh였다. 별도로 두 O–H 길이를 0.9572 Å로 고정한 여덟 각도에서 PySCF 내장 STO-3G와의 최대 차이는 9.10×10⁻¹³ Eh 이내였다. 설치판의 Basis Set Exchange STO-3G와 비교한 최대 차이는 2.52×10⁻⁸ Eh, 쌍극자 크기는 1.58×10⁻⁶ D 이내였다. 두 기저의 수치 표기가 다르다. H₂의 11개 거리에서 RHF와 FCI의 최대 차이는 각각 1.89×10⁻¹⁴, 2.07×10⁻¹⁴ Eh였다.

v0.10.0의 공개 오프라인 ZIP을 풀어 로컬 HTTP에서 물의 기본 구조를 계산하고 저장한 JSON을 v0.11.0에서 열었다. 입력만 열었을 때 작업을 제출하지 않았고, 직접 계산을 시작한 뒤 두 버전의 원소와 좌표가 일치했다. 에너지는 각각 −74.9629344612 Eh, −74.9629344856 Eh였다.

같은 수소 기저를 서로 다른 이름으로 요청한 경우, 실제로 푼 기저가 달라질 때까지 수렴 판정을 보류하는지 확인했다. [다이아몬드 10개 조건](diamond-cross-engine.md#학습용-원시셀에서-표본-바꾸기)에서 SCF 격자와 밴드 경로를 합친 결과를 각각 계산했다. 단일 k점 판정 보류, 역격자 방향의 동등점, 독립적으로 계산한 띠 끝점과의 일치는 [주기계 테스트](../tests/test_periodic_analysis.py)로 검사한다. 설치판에서 격자와 경로를 비교하는 표는 320·375·768px에서 [표 내부와 결과 패널의 너비를 모두 검사](../frontend/e2e/advanced.spec.ts)했다.

375px 터치 화면을 모사해 웹 체험을 불러온 뒤 브라우저의 네트워크를 끄고 O–H 길이를 0.9600 Å로 변경했다. 여덟 점의 표와 두 그래프, 좌표 여덟 세트가 HTML 보고서에 남았다. 그때 저장한 입력 JSON을 별도의 Linux 기본 설치판에서 열었다. 모든 좌표가 일치했고 한 번의 요청으로 여덟 조건을 계산했다. 웹의 소수점 여덟 자리 표시값과 설치판의 에너지 차이는 최대 2.90×10⁻⁸ Eh 이내였다. CSV 내보내기와 새로고침 후 결과 복원도 확인했다.

**방향이 바뀌는 격자 비교**　물 분자의 PBE/def2-SVP 적분 격자 1 → 3 → 5에서 −76.271975132 → −76.272014473 → −76.272014373 Eh를 얻었다. 다이아몬드의 Γ점, PBE/GTH-SZV에서 FFT 15³ → 21³ → 27³의 에너지는 단위격자당 −10.167721304 → −10.167863493 → −10.167769672 Eh였다. 두 예제 모두 에너지가 낮아졌다가 높아진다. 이 방향만으로 가장 정확한 격자를 결정할 수 없다.

### 공개 파일과 오프라인 체험

2026년 12월 26일(한국 시간) [v0.11.0 공개 파일](https://github.com/JMH-Chem/Computer_science_quantum/releases/tag/v0.11.0) 세 개를 다시 내려받았다. 두 ZIP과 `SHA256SUMS` 모두 [업로드](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51826093619) 전 파일과 바이트 단위로 일치했다. ZIP 안의 설치 정보가 가리키는 커밋도 릴리즈 태그와 일치했다.

[GitHub Pages 배포](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51826222860)에서 생성한 파일 31개를 `gh-pages`의 [`6d88fe6`](https://github.com/JMH-Chem/Computer_science_quantum/commit/6d88fe6)과 대조했다. 배포 파일을 로컬에서 열어 소개 페이지의 탭, 체험 진입, 설치 링크 세 곳, 오프라인 계산을 검사했다. 이 환경의 프록시가 공개 사이트 연결을 차단해 실제 도메인에서의 응답은 확인하지 못했다.

이 환경의 Chromium은 로컬 HTML 직접 열기도 제한했다. [오프라인 체험 ZIP을 로컬 서버에서 여는 절차](hydrogen-guide.md#html-파일이-바로-열리지-않을-때)로 375px 터치 화면을 모사하고 초기 로딩 뒤 네트워크를 차단했다. 물의 여덟 결합각을 계산하고 저장한 보고서에 그래프 두 개와 좌표 여덟 세트가 남았다. 외부 요청은 없었다. 공개 ZIP으로 새로 설치한 기본 환경에서도 배포본으로 만든 O–H 0.9600 Å 입력을 불러와 여덟 좌표 세트와 에너지를 대조했다. 104.5°에서 180°로 바꾸면 쌍극자는 1.7223 D에서 0.0000 D로 줄고 ΔE는 +296.142 kJ/mol이었다.

### 설치판과 이전 기록 확인

[공개 버전 v0.11.0](https://github.com/JMH-Chem/Computer_science_quantum/releases/tag/v0.11.0)의 소스는 [`e927bd6`](https://github.com/JMH-Chem/Computer_science_quantum/commit/e927bd64b0727ba3188e43f283250e77d22ceac7)이다. Linux x86-64에서 같은 ZIP을 새 폴더 두 곳에 풀고 기본 설치와 DMRG 선택 설치를 비교했다. `uv pip check`에서 각각 48개와 55개 패키지의 의존성이 맞았다. 오프라인 ZIP과 설치 ZIP 안의 `guide.html`은 웹 체험의 `index.html`과 바이트 단위로 일치했다.

| 검사 | 확인한 범위 |
| --- | --- |
| [GitHub Actions Linux](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/50539667246) | Python 테스트 710개와 Chromium 시나리오 87개가 통과했다. 외부 Quantum ESPRESSO가 필요한 두 시나리오는 이 환경에서 건너뛰었다. Chromium·Firefox·WebKit에서 브라우저 체험을 불러와 네트워크를 끈 뒤 계산했다. |
| 별도 Linux 설치판 | 실제 Quantum ESPRESSO와 DMRG를 사용해 Chromium 시나리오 89개를 모두 실행했다. [Psi4와 비교한 분자 계산 8개](independent-validation.md)도 허용오차 안에 들었다. |
| Windows Server 가상 머신 | Ubuntu 24.04의 WSL2와 Windows Chrome으로 [공개 ZIP 기본 설치](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/51826137613) 12개, [같은 소스의 DMRG 선택 설치](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/50539666480) 17개 시나리오가 통과했다. 실물 16GB Windows 10·11 PC의 속도와 설치 경험은 확인하지 않았다. |

[이전 설치판 기록 옮기기](usage.md#이전-설치판의-계산-기록-옮기기)에 따라 v0.10.0에서 생성한 기록 네 건을 별도 경로로 복사했다. H₂ 수렴 검사와 다이아몬드 Γ점 계산의 입력·결과, 물의 적분 격자와 함수형 실험의 정의·에너지가 원본과 일치했다. 새로 계산을 요청하지 않고 네 기록을 모두 열었다. 중복을 확인하지 않은 기저 검사에는 재검사 안내가, Γ점 단독 결과에는 판정 보류가 나타났다. 이전 함수형 실험의 에너지 예측이 맞았는지는 판정하지 않는다.

[학습 실험 재검사](../frontend/e2e/experiments-extended.spec.ts)에서 적분 격자 Level 3과 Level 5의 점을 실제로 가리켜 표와 소수점 아래 아홉 자리까지 대조했다. 함수형 비교는 저장 시점의 질문을 따른다. 이전 기록은 에너지, 새 실험은 쌍극자 크기로 열렸고 새로고침 뒤에도 같은 물성이 보였다.

## v0.10.0 브라우저 계산과 화면 검증

[실험별 방법과 한계](hydrogen-guide.md) · [설치판 안내](design-refresh.md) · [수치 대조 코드](../validation/browser_lab.py)

Node.js 24에서 브라우저와 같은 TypeScript 코드를 실행하고, 같은 좌표·STO-3G 조건에서 PySCF 2.15.0과 비교했다. 차이는 구현 간 일치도를 나타낸다. 실제 분자의 관측값을 예측하는 오차는 별도 문제다.

| 대상 | 확인한 결과 |
| --- | --- |
| 중성 닫힌껍질 RHF | H부터 Ne까지 포함한 구조 15개에서 전체 에너지의 최대 절대 차이는 9.24×10⁻¹³ Eh, 쌍극자 크기는 3.57×10⁻⁸ D였다. 오비탈 에너지 차이도 10⁻⁶ Eh 미만이었다. 회전·평행 이동한 물과 비대칭 물, N₂와 CO₂를 포함했다. |
| H₂ 거리 곡선 | 0.30–3.00 Å의 11개 거리에서 최대 절대 에너지 차이는 RHF 1.89×10⁻¹⁴ Eh, FCI 2.07×10⁻¹⁴ Eh였다. SciPy에서 별도로 구한 최저점 0.712229 Å, 0.734866 Å와 브라우저 결과가 각각 10⁻⁵ Å 이내에서 일치했다. |
| 수소 방출선 | 3→2, 2→1, 5→3 전이의 진공 파장을 각각 656.47, 121.57, 1282.17 nm와 0.02 nm 이내에서 대조하고 파장과 에너지의 곱을 확인했다. |
| 입력과 내보내기 | XYZ의 원자 수·좌표를 왕복 대조했다. 지원하지 않는 원소, 홀수 전자, 겹친 원자, 과도한 크기와 비정상 수치, 잘못된 전이·거리 입력이 거부되는지 확인했다. |

Python 검사 689개와 Linux에서 실제 계산 엔진을 연결한 Chromium 시나리오 78개가 통과했다. [학습·전문가 화면](../frontend/e2e/workbench-design.spec.ts), [브라우저 계산과 저장](../frontend/e2e/browser-lab.spec.ts), Quantum ESPRESSO 7.6의 Si·Fe, 선택 설치한 DMRG를 포함했다. Linux x86-64 ZIP을 새 경로에 풀어 `bash install-linux.sh --dmrg`로 설치해 패키지 55개의 의존성을 확인했다. 이 설치본에서 첫 계산, 구조 측정, 빠른 체험, 오프라인 HTML 등 11개 시나리오를 다시 통과했다.

[Windows Server 2025의 WSL2 가상 머신](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/50520421283)에서도 `5086e2e`의 설치 ZIP으로 DMRG 선택 설치와 Windows 브라우저 검사를 통과했다. 이후 H₂ 조건을 옮기는 기능을 추가하고 0.9531 Å와 FCI가 새 입력 및 실제 요청에 반영되는지 확인했다. 브라우저에서 −1.110732 Eh, 설치판에서 −1.11073182 Eh를 얻었다.

소개 페이지는 [저장소 이름이 포함된 로컬 HTTP 경로](../frontend/scripts/check-intro.mjs)에서 탭·뒤로 가기·화면 확대·내장 실험·다운로드를 확인했다. 320–1440 px의 가상 화면을 사용했다. 소개·설치·체험 3종·학습·전문가·검색창·학습 실험에서 axe-core 4.11.1로 검사한 항목의 위반은 0건이었다. 실제 기기의 터치 조작이나 화면 낭독기 사용성, 초보자 관찰은 별도로 확인해야 한다.

## v0.9.0 분자 응답과 설치 검증

[계산 설정과 실제 화면](advanced-methods.md) · [형광 수율 모형](emission.md) · [QE 7.6 검산](qe-relativistic.md)

`47326ce`에서 빌드한 Linux x86-64 ZIP을 새 경로에 풀고 `bash install-linux.sh --dmrg`를 실행했다. Python 3.12 환경에서 `uv pip check`가 패키지 55개의 의존성을 확인했다. 소스의 전체 Python 검사 689개가 통과했다. 설치본을 Chromium에서 열어 새 분자 작업 다섯 가지, Si 포논과 Fe 자성 대조, DFT+U와 SOC 설정 전환을 검사했다. 별도로 Ni와 Au에서 PWscf 7.6을 실행해 브라우저와 HTML 보고서의 출력도 확인했다.

| 대상 | 대조 방법과 확인한 범위 |
| --- | --- |
| 분자 G₀W₀·BSE | H₂/STO-3G의 단일 점유–비점유 쌍을 사용해 RPA 극, 선형화 준입자 갭과 BSE-TDA 해를 직접 계산했다. 프로그램과의 차이는 10⁻⁶ eV 이내였다. 물의 전체 BSE에서는 양의 단일항 여기 40개와 전이 세기를 확인했다. |
| DMRG | 물의 (4전자, 4궤도) 결과와 같은 기저의 CASCI가 10⁻⁸ Eh 이내로 일치했다. 1.3 Å 등간격 직선 H₆/STO-3G의 (6전자, 6궤도)에서 최대 결합 차원 64와 10스윕을 쓰면 차이가 약 2.1×10⁻¹³ Eh였다. |
| 고정 핵 실시간 전파 | H₂의 TDHF 피크를 선형응답 TDHF와 비교했다. PBE에서 충격을 두 배로 늘린 약한 장 응답과 직교축 응답도 검사했다. 아래 표는 추가 TDDFT 검산이다. |
| 에렌페스트 | H₃⁺의 0.4 fs 전파에서 시간 간격을 절반으로 줄이면 총에너지 변동 폭이 기존의 40% 미만으로 감소했다. 모든 원자에 같은 속도를 더해도 상대 좌표가 유지되는지 검사했다. |
| 내부전환 | 두 모드의 최종 진동 상태를 직접 열거한 황금률 계산과 교차항을 포함한 누적 계산을 대조했다. LiH에서 외부 속도 없이 수율과 선폭 의존성을 계산했다. 실제 형광 수율에 대한 정량 검증은 남아 있다. |

### 짧은 충격과 선형응답의 비교

H₂ 결합 길이 0.74 Å, STO-3G, 격자 수준 1, z축 충격 0.001 a.u., 시간 간격 0.1 a.u., 1024단계, 지수 감쇠 폭 0.5 eV를 사용했다. 선형응답은 같은 기저와 격자로 PySCF의 TDDFT 고유값 문제를 풀었다.

| 함수형 | 실시간 스펙트럼 최고점 / eV | 선형응답 첫 여기 / eV | 절대 차이 / eV |
| --- | ---: | ---: | ---: |
| PBE | 25.566818 | 25.519404 | 0.047414 |
| PBE0 | 25.566818 | 25.506745 | 0.060073 |
| B3LYP | 25.358109 | 25.307749 | 0.050360 |

이 최소 기저에는 하나의 허용 전이만 있다. 실제 시간 창의 분해능 h/T는 약 1.67 eV다. 푸리에 변환에서 영을 덧붙여 그래프 간격을 좁혀도 서로 가까운 두 피크를 분리하는 능력은 그대로다. 이 비교는 같은 모델의 수치 풀이를 확인하며 실험 스펙트럼의 예측 정확도를 보장하지 않는다.

```bash
export OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1 MKL_NUM_THREADS=1
uv sync --frozen --group dmrg
uv run --frozen --group dmrg pytest -q tests/test_many_body_dynamics.py tests/test_qe_relativistic.py
uv run --frozen --group dmrg python validation/molecular_response.py
```

### Windows에서의 설치 범위

GitHub의 [Windows Server 2025 기본 설치 검증](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/48999976603)은 메모리 17,174,360,064바이트인 가상 머신에서 Ubuntu 24.04 WSL2와 Windows 브라우저를 사용했다. 기본 설치에서 분자 새 작업 네 가지를 포함해 Playwright 16개가 통과했다. 저장된 H₂ 계산과 중단된 작업의 복구도 확인했다.

[DMRG 선택 설치 검증](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/49000662696)에서는 `47326ce`에서 빌드한 ZIP에 block2 0.5.4를 설치했다. 같은 메모리 용량의 Windows Server 2025 가상 머신에서 WSL2 커널 6.18.58.1과 Windows Chrome 158을 사용했다. 의존성 검사와 실제 DMRG를 포함한 브라우저 검사 17개가 통과했다.

16GB 실물 Windows 10·11 PC의 설치·메모리·그래픽 성능은 별도로 확인해야 한다. 같은 소스의 ZIP과 검증 폴더가 있는 Windows에서 PowerShell 7로 아래 명령을 실행할 수 있다. 설치 전 Ubuntu 24.04가 WSL2로 등록되어 있어야 한다. 검증은 임시 폴더에 별도 서버를 만들고 마지막에 제거한다. 기본 설치만 검사하려면 `-WithDmrg`를 생략한다.

```powershell
./validation/wsl2-smoke.ps1 -LocalZip ./quantum-lab-0.9.0-linux.zip -WithDmrg
```

## v0.8.0 검증 기록

| 대상 | 확인한 값과 검증 범위 |
| --- | --- |
| [물 이합체](precision.md) | 고정 구조 RHF/6-31G의 Counterpoise 보정 후 상호작용 에너지는 −6.450712 kcal/mol이었다. [Psi4 1.11 독립 계산](../validation/psi4_counterpoise.py)과 0.000001 kcal/mol 이내로 일치했다. |
| [진동·열화학](thermochemistry.md) | PBE/STO-3G N₂에서 거친 격자의 이동에 따른 기울기와 에너지 곡률을 대조했다. NH₃의 진동과 반응속도 계산에 같은 대칭수 판정을 적용했다. |
| [LiH 흡수와 방출](emission.md) | RHF/6-31G 단일항 TDA에서 4.09866 eV와 3.66177 eV를 얻었다. 별도의 두 상태 1차원 FCI 모형에서는 30 fs 동안 에너지 변동이 약 4 × 10⁻⁸ eV였다. |
| [실리콘 포논](dispersion.md) | 2³ 초격자의 진동 DOS 적분은 셀당 6.000000 모드였다. 같은 가상퍼텐셜을 쓴 독립 DFPT와 비교한 최대 차이는 Γ 0.476, X 1.725, L 2.769 cm⁻¹였다. |
| [상대론 및 Hubbard 보정](qe-relativistic.md) | PWscf 6.7MaX의 Ni 3d 유효 U와 Au 비자성 SOC 계산에서 출력 XML을 대조했다. v0.8.0 당시 QE 7.1 이상은 예시로만 검사했고, v0.9.0에서 7.6을 실제로 실행했다. |

검증한 예제 외의 구조에는 계산 조건별 수렴 검사가 필요하다. 공개판 v0.7.0의 설치 및 Windows 검증은 아래에 별도로 기록했다.

## v0.7.0 계산화학 수치 검증

| 검증 대상 | 같은 입력에서 확인한 결과 |
| --- | --- |
| 뷰테인 완화 스캔 | RHF/STO-3G로 중앙 이면각을 30° 간격으로 한 바퀴 돌렸다. 13점 모두 수렴했고, 같은 좌표에서 독립적으로 실행한 Psi4의 전자 에너지와 최대 3.57 × 10⁻⁹ Eh 차이였다. 구속 방향을 제외한 원자별 힘의 최대 크기는 6.25 × 10⁻⁵ Eh/bohr였다. |
| NH₃ 반전 속도 | 200, 298.15, 400 K에서 양쪽 최소점의 속도 6개를 회전·진동 분배함수 비로 재계산했다. 298.15 K에서 두 방향 모두 ΔG‡ 약 41.78 kJ/mol, k 약 2.97 × 10⁵ s⁻¹였다. |
| 용매·분산 최적화 | 비대칭 물의 9개 Cartesian 성분을 독립적인 에너지 중앙차분과 대조했다. HF/ddCOSMO, PBE/D3(BJ), PBE/ddCOSMO+D3(BJ)에서 기울기 차이가 모두 6 × 10⁻⁹ Eh/bohr 미만이었다. |
| CO₂ 비공명 라만 | RHF/STO-3G 대칭 신축 활성도는 7.87122 Å⁴/u, 같은 구조의 Psi4 CPHF 기준은 7.87106 Å⁴/u였다. 비대칭 신축에서는 IR 세기 342.14 km/mol와 수치상 거의 0인 라만 활성도를 얻었다. |
| 결정 격자 응답 | Si의 Γ 광학 진동수 520.18–520.21 cm⁻¹를 `ph.x`의 520.68 cm⁻¹와 비교했다. bcc Fe의 스핀 분극 해와 비분극 해는 각각 직접 실행한 PWscf 입력과 3 × 10⁻¹⁰ Eh 이내에서 일치했다. |

[연구 예제와 계산 조건](research-workflows.md) · [결정 비교 재실행](../validation/qe_lattice_response.py)

릴리스 소스의 Python 검사 502개가 통과했다. 공개 ZIP과 같은 SHA-256의 설치 파일을 새 Linux 환경에 설치한 뒤 실제 Quantum ESPRESSO Si·Fe 계산을 포함한 Chromium 시나리오 45개가 모두 통과했다. GitHub의 Windows Server 가상 머신에서도 공개 ZIP을 설치하고 WSL2에서 계산한 NH₃ 반전 속도와 CSV를 Windows 브라우저에서 확인했다. [공식 릴리스](https://github.com/JMH-Chem/Computer_science_quantum/releases/tag/v0.7.0) · [공개 파일 검증](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46939621251) · [Linux CI](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46938431142) · [Windows WSL2 검증](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46939791224)

## v0.6.0 재시도·구조 측정·SDF 내보내기

Linux에서 Python 검사 440개가 통과했다. 공개한 ZIP을 새 디렉터리에 풀어 설치하고 설치된 패키지의 서버에 Chromium을 연결했다. 실제 Quantum ESPRESSO를 사용한 알루미늄 계산을 포함해 브라우저 시나리오 38개가 모두 통과했다. 릴리스 파일의 SHA-256과 테스트한 ZIP의 해시가 일치했다. [공식 릴리스](https://github.com/JMH-Chem/Computer_science_quantum/releases/tag/v0.6.0) · [배포 파일 검증](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46915199461)

- 접수된 H₂ 계산의 응답을 끊고 새로고침한 뒤 같은 요청을 다시 보내 작업 ID가 유지되는지 확인했다. 입력을 고치거나 완료 후 다시 실행하면 새 ID가 생겼다. 예제 목록과 저장 작업 이력을 처음 읽을 때 일시적으로 오류를 일으켜 자동 복구도 확인했다. [브라우저 회귀 검사](../frontend/e2e/job-recovery.spec.ts)
- H₂ 그림에서 두 원자를 클릭해 0.740 Å를, 물에서 원자 번호를 골라 104.42°를 읽었다. 같은 원자 순서에서 마지막 좌표를 바꾼 예제는 이면각 +90°와 −90°를 구분했다. [측정 화면과 사용법](usage.md#물-분자의-결합각-재기)
- 뷰테인 SDF의 레코드 순서를 에너지 순위와 다르게 놓고 계산한 뒤 다운로드했다. 원래 레코드 순서·구조·기존 속성과 새 순위·에너지·작업 ID를 대조했다. Python 검사에서는 비교 제외 상태, 속성 이름 충돌, 기존 RDKit 배치의 입체화학과 좌표도 확인했다. [SDF 회귀 검사](../tests/test_sdf_conformers.py)

같은 소스의 GitHub Linux CI와, Windows Server에서 공개 ZIP을 설치하고 Windows용 Chrome으로 조작하는 WSL2 검증의 실행 기록도 공개한다. [Linux CI](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46914058723) · [v0.6.0 Windows WSL2](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46915292047)

## v0.5.0 SDF 컨포머와 결정 교차검증

Linux에서 전체 Python 검사 437개가 통과했다. Chromium에서는 실제 PWscf를 연결한 평면파 비교를 포함해 브라우저 시나리오 32개가 통과했다.

- Linux Chromium에서 예제 SDF의 두 레코드를 가져와 HF/STO-3G 단일점을 실행했다. 입력 순서, 원자별 좌표, 이름, CSV에 저장한 작업 ID, 새로고침 후 다시 연 작업을 대조했다. 뷰테인 anti의 전자 에너지는 −155.464907186 Eh, gauche는 −155.463715318 Eh였으며 차이는 0.747908495 kcal/mol였다. [예제 파일](../examples/butane-conformers.sdf) · [브라우저 회귀 검사](../frontend/e2e/sdf-conformer-batch.spec.ts)
- Python 회귀 검사에서는 원자 순서가 다른 동일 분자, V2000·V3000, UTF-8 제목, 파일 크기와 레코드 한도, 잘못된 구조·혼합 화학종, 이전 버전에서 생성한 RDKit 배치를 확인했다. H₂의 배치 입력과 파일 좌표는 정확히 대조했으며, 엔진의 단위 변환을 거친 출력 좌표는 10⁻¹² Å 허용오차로 대조했다. [SDF 회귀 검사](../tests/test_sdf_conformers.py)
- 같은 다이아몬드 구조와 100개 경로점에서 PySCF 및 PWscf의 밴드 가장자리를 독립적으로 계산했다. 사용한 기저, 가상퍼텐셜, 평면파 컷오프 및 k점 격자에 따른 변화는 [재현 입력과 수치 비교](diamond-cross-engine.md)에 기록했다.

## 2026-12-02 v0.4.0 사용자 흐름 검증

Linux의 전체 Python 검사 421개가 223.27초에 통과했다. 사용 중단 예정 경고 5개는 Starlette와 ASE에서 발생했다. 로컬에서 실제 PWscf를 연결해 Chromium 검사 31개를 한 번에 실행했고 3.7분에 모두 통과했다.

- GitHub Linux 환경에서는 포름알데히드 TDA의 직접 비교용 Davidson 계산에서 세 번째 상태가 10⁻¹² Eh 기준에 도달하지 못했다. 이 작은 계의 TDA 기준은 전체 응답 행렬의 직접 대각화와 전이 쌍극자로 검산한다. 계산 엔진의 수렴 기준은 그대로 사용한다.
- 모바일 320px에서 H₂ 첫 계산을 실행하고 키보드로 결과, 수소 분자의 결합 거리 체험, 실제 거리 실험으로 이동했다. 390px에서는 예제 좌표를 물로 바꿔 제출하고 쌍극자 해석을 확인했다.
- 실제 암모니아 IRC의 양방향 끝점을 골라 내보낸 좌표와 후속 계산 입력을 대조했다. Si 동역학에서 마지막 에너지 평가 시점은 1.0 fs, 마지막 적분 구조는 1.5 fs였다. 마지막 구조를 고르는 두 화면 경로에서 동일한 PWscf 단일점 에너지 −7.7864400606 Eh를 얻었다.
- 전문가 화면에서 부탄의 RDKit 후보 두 개를 PBE/def2-SVP로 계산했다. 고정 구조 간 차이는 0.463165 kcal/mol였다. CSV를 내려받고 표에서 선택한 작업을 다시 열었다.
- 실제 Al 표면을 2×2×1과 4×4×1로 계산했을 때 총에너지 차이는 +134.643 meV/원자였다. Si의 파동함수·밀도 컷오프도 각각 단독으로 바꿔 판정과 CSV를 확인했다.
- 기존 용매·분산, 전이상태, IRC, QE 금속·셀 최적화·동역학 작업 여섯 개로 HTML 보고서와 재현 ZIP을 생성했다. 보관된 입력·결과 및 ZIP 항목 해시를 대조했다.
- 새 Linux 환경에서 로컬 캐시와 설치 ZIP의 스크립트를 사용해 잠금 의존성 46개를 오프라인으로 설치했다. 설치된 CLI에서 H₂ −1.116759307507584 Eh를 재현했고, 설치된 서버에서도 부탄 후보 두 개의 실제 계산과 순위·내보내기를 확인했다.

## 2026-12-02 학습·구조 준비와 연구 작업 확장

Linux 전체 Python 검사 403개가 160.71초에 통과했다. 기존 Starlette 경고와 ASE의
NumPy 배열 형상 설정 사용 중단 예정 경고가 있었다. Ruff, TypeScript·Vite와
변경 파일의 Prettier 검사를 통과했다. 전체 Chromium 검사 24개가 2.6분에 통과했고,
정적 H₂ 체험과 기체·용액 전자 총에너지 비교를 각각 검사했다.

- 저장된 실제 H₂ 다섯 지점으로 독립 `guide.html`을 검증했다. Chromium의 320px 화면에서 키보드로 거리와 에너지 표시를 바꾸고 확인 질문에 답했다. 앱에서 기존 실시간 H₂ 학습 실험으로 이동하는 동작도 확인했다. [체험과 데이터 출처](hydrogen-guide.md)
- Chromium에서 RDKit의 물 구조, 뷰테인 컨포머 선택, 원자·결합 편집, Cu 표면과 초격자 공공의 입력 적용을 확인했다. 별도 실제 실행에서 물 ddCOSMO·D3(BJ), 암모니아 전이상태와 양방향 IRC를 검증했다.
- 실제 PWscf 6.7MaX를 선택해 고정 셀 Si, 금속 Na, Si 셀 최적화와 MD, Al 표면, Si 공공을 실행했다. 미수렴 결과는 `unconverged`로 저장됐고, 실행 중 취소에서 자식 프로세스와 임시 작업 파일이 정리됐다. [설정과 계산 범위](research-workflows.md)
- 새 Linux 환경에서 RDKit과 dftd3를 포함한 잠금 의존성 46개를 오프라인으로 설치했다. 설치 wheel의 H₂는 −1.116759307507584 Eh였으며 `/guide.html`과 연결 파일을 HTTP로 읽고 빌드 해시와 대조했다. wheel SHA-256은 `378524be2b9ec11ef1ae856a4d4da69eba1c8ca61e818171abc5b6fa311f0d12`다.

## 2026-12-02 확장 DOS와 밴드갭 CSV 검증

전체 Python 검사 **376개**와 Chromium 검사 **22개**가 각각 180.31초와 3.1분에
통과했다. TypeScript·Vite, Ruff, 변경 파일의 Prettier 검사도 통과했다. 실제
다이아몬드 비교 CSV의 두 갭과 변화량, 시간·최대 RSS는 저장 결과의 정밀도와
일치했다. 필터를 바꾸면 표시된 행만 내려받았고 비교 불가 행의 변화량은 비었다.

기존 암염형 MgO의 4³·FFT 33³ 입력을 새로 실행해 전체 DOS 102,365점을 얻었다.
Chromium에서 전체 범위와 밴드 가장자리 1,176점 사이를 전환했고, 가장자리 보기에서
내려받은 DOS CSV에도 전체 102,365점이 담겼다. 두 DOS 적분은 54개 상태와 16전자였다.
[수치와 재현 입력](crystal-basis-validation.md#같은-mgo-입력의-dos-재검증)

새 UI를 담은 wheel을 새 Linux 환경에 잠금 의존성 42개와 함께 오프라인 설치했다.
H₂ 계산은 −1.116759307507584 Eh에 수렴했다. wheel SHA-256은
`7ee7153e0808b5ff900c7b8255246d8aab5f1c7ff079f961dad5b4082f487a93`이다.

## 2026-12-02 결정 밴드갭 비교

전체 Chromium 검사 22개가 2.7분에 통과했고 TypeScript·Vite 빌드도 완료했다.
실제 다이아몬드 PBE/GTH-SZV, FFT 15³, 동일한 40점 밴드 경로에서 Γ와 2³을 비교했다.
2³에서 Γ를 뺀 변화량은 SCF 격자 전용 갭이 **0.147194 eV**, 경로를 포함한 갭이
**0.446105 eV**였다. 브라우저에서 두 갭과 변화량, 실측 소요 시간·최대 RSS가 저장
결과와 일치하고 비교 기준을 바꾸면 변화량의 부호가 바뀌는 것을 확인했다.

화면 검사는 기저·FFT·엔진 버전·실제 경로 좌표가 달라진 작업과 경로 기록이 빠진
작업을 포함한다. SCF 수렴 상태가 명시되지 않은 과거 결과는 저장된 측정값을 보여
주고 비교 진단에 이유를 표시한다. 최종 SCF가 수렴하지 않은 결과의 두 갭도 비운다.

비교 화면을 담은 wheel을 새 Linux 가상환경에 해시가 잠긴 의존성 42개와 함께
설치했다. 설치된 CLI의 H₂ 에너지는 −1.116759307507584 Eh였고, 번들 화면은 빌드
산출물과 바이트 단위로 일치했다. wheel SHA-256은
`8aef2f246f92ec3d72baef1b41b46898daceab16a645b0e03f0af71ee5250696`이다.

## 2026-12-02 v0.3.1 후속 검증

- Linux에서 전체 Python 검사 374개가 한 번의 실행에서 167.50초에 통과했다. Starlette의 `httpx` 사용 중단 예정 경고가 1개 있었다. Ruff, TypeScript·Vite, 변경 파일의 Prettier 검사도 통과했다.
- 독립 Psi4 1.11 비교 분자 8개와 두 엔진의 PBE 격자 세분 검사를 현재 Python 소스에서 다시 통과했다. 전체 에너지 차이의 최댓값은 2.75×10⁻⁸ Eh였다. [비교 기록](independent-validation.md#v031-재검증)
- 전문가 화면에 4³ k점 격자를 추가한 뒤 전체 Chromium 검사 20개가 2.6분에 통과했다. 격자 선택 유지, 새 H₂ 계산, 물 최적화→IR, 다이아몬드 DOS, 포름알데히드 TDA→NTO, 내보내기·재접속·취소를 확인했다. 별도 실제 Chromium 검사에서는 포름알데히드를 TDDFT로 바꿔 여기 상태 4개와 두 번째 상태의 NTO CUBE 두 개를 확인했다.
- 별도로 다이아몬드 기본 예제(GTH-SZV, FFT 15³)에서 전문가 화면의 4³을 선택해 실제 작업을 제출했다. 저장된 입력과 결과가 모두 4³이고 결과에 64개 SCF k점이 있었으며, 새로고침 후 격자 선택과 완료 상태가 복원됐다.
- 새 화면을 포함한 wheel을 빌드하고 새 Linux 가상환경에 잠금 의존성 42개와 함께 설치했다. H₂의 에너지는 −1.116759307507584 Eh였고, 설치된 JavaScript는 빌드와 일치했다. 로컬 wheel SHA-256은 `a98dd8025dc5e4f285d656c24fa7818b2cf5eb38193dad2de0534de72b7883df`다.
- 다이아몬드는 구조·기저·FFT를 고정해 4³·5³·6³ 모두 계산을 완료했다. 인접 격자의 표본 간접 KS 갭 변화는 0.01176 eV와 0.00294 eV였고, 두 값 모두 세분 진단 기준 0.025 eV 이내였다. [측정값과 출처](diamond-kmesh-refinement.json)

## v0.3.1 문헌 비교 후 재검증

2026-11-14(한국 시간), 문헌 비교에서 발견한 응답·주기계 오류를 수정하고 Linux에서
전체 Python **369개를 280.54초**, 실제 Chromium **19개를 281.68초**에 통과했다.
추가한 k점 비교 판정 검사 5개를 포함한 문헌 실행기 검사 **32개도 별도 실행에서
2.28초에 통과**했다. 최종 수집되는 서로 다른 Python 검사는 **374개**이며,
374개 전체를 한 번에 측정한 시간으로 합산하지 않는다. 실패·건너뜀은 없었다.
Starlette의 httpx deprecation 경고 1개가 있다.

- 물 EOM-CCSD의 출판값 재현, 포름알데히드·S22B·다이아몬드의 조건별 평가는
  [문헌 비교 보고서](literature-validation.md)에 실제 수치·출처·한계를 기록했다.
  공개 CLI 9개 모두 수렴 완료했지만, 다이아몬드의 3³→4³ k점 변화 0.0311 eV는
  선언한 0.025 eV 기준을 넘었다. SCF 완료와 물성의 k점 수렴을 구분한다.
- 회귀 검사는 대칭 영역에 따른 낮은 상태 누락, 작은 양의 응답 고유값 필터,
  실제 GTH-DZVP의 제거 슬롯·DOS 상태 수와 전자 수 보존을 포함한다.
- 브라우저 19개는 실제 분자·결정·응답·상관·진동·학습 실험·취소·재접속·내보내기와
  첫 H₂ 계산을 확인한다. 조건 불일치·실패 데이터 표시 등 일부 검사는 명시적으로
  UI 자료를 사용하며 수치 계산 검증으로 세지 않는다.
- 별도로 실제 GTH-DZVP k2 저장 결과를 읽기 전용 화면 자료로 사용해, 밴드 26개
  곡선의 제거 슬롯 13개가 원본과 같은 빈 구간으로 표시되는지 확인했다. DOS 적분
  50.5 상태·8전자와 안내도 확인했고 원본 해시·저장 데이터는 유지됐다. 이 표시는
  추가 수치 계산이나 20번째 자동 회귀 시나리오로 합산하지 않는다.
- TypeScript·Vite, Ruff, 변경 프런트엔드의 Prettier와 diff 검사가 통과했다.
  Vite의 상위 3Dmol 파일에 대한 eval 경고는 남아 있다.
- 화면을 포함한 **0.3.1 wheel**을 새 Linux 가상환경에 잠금 의존성 42개와 설치했다.
  저장소 밖 소스 23개의 해시, 실제 H₂·다이아몬드 계산과 HTTP 자산을 확인했다.
  [설치 검증 기록](package-validation-v031.json)의 wheel SHA-256은
  `f299bf08ff3bc3b13c2d0207ed547c9016d162cba0e53cb5be8e192930666429`다.
- [일반 사용자 검토](layperson-review.md)는 전문가의 인지적 점검과 자동 화면 확인이다.
  실제 사람의 이해도 측정, 실제 Windows WSL2·16GB PC 검증은 아직 남아 있다.

원본 실행 기록은 `.cache/literature-pytest.{log,xml}`과
`.cache/literature-browser.{log,xml}`에 있다. 이전 Psi4 8개 비교는 아래 기록을 유지하며,
이번 변경 후 그 8개를 다시 실행했다고 주장하지 않는다. 기존 사용자 계산이 없는 것을
확인한 뒤 로컬 미리보기 서버를 0.3.1로 재시작했다. 외부 게시·업로드는 하지 않았다.

## 이전 v0.3 전체 재검증

2026-11-14(한국 시간) 사용자 요청으로 **Python 315개, 브라우저 18개, Psi4 독립
비교 8개**를 다시 실행해 모두 통과했다. 최종 화면을 포함한 패키지를 새 Linux
가상환경에 설치해 H₂·다이아몬드 계산도 확인했다. 화면 확인 중 발견한 아이콘 404와
이전 테마 색상을 수정했다. 실행 순서·경고·실제 확인 범위·화면은
[전체 재검증 기록](acceptance-2026-11-14.md)에 구분했다.

## v0.3 후속 독립 수치 검증

별도 Psi4 1.11 환경과 앱의 PySCF 2.15.0을 사용해 분자 HF·MP2·CCSD·PBE
**8개 사례가 모두 사전 허용오차를 통과**했다. PBE의 엔진별 격자 세분 검사도
통과했다. 검증 실행기의 실패·불완전 입력·출처 검사 **30개가 1.09초에 통과**했다.
아래 기존 Python 285개와 브라우저 18개를 이번 작업에서 다시 실행한 것은 아니다.
[비교값·재현 절차·검증 한계](independent-validation.md)와
[화면 변경 후 브라우저 검사](design-refresh.md)를 별도로 기록했다.

## v0.3 검증 기록

2026-11-14(한국 시간), Linux에서 전체 Python **278개가 138.82초에 통과**했다.
이후 추가한 패키징 4개와 실행 환경 기록 3개를 별도 실행에서 확인해, 현재 서로 다른
테스트 **285개 모두의 통과 기록**이 있다. 최종 환경 기록·작업 관리·패키징 검사
12개는 3.65초, 보고서 검사 25개는 1.22초에 재통과했다. 서로 다른 실행 시간을
하나의 전체 실행 시간으로 합산하지 않는다. 실패·건너뜀은 없으며 Starlette의
httpx 사용 관련 deprecation 경고가 있다.

실제 Chromium에서는 학습 실험 8개, 고급 계산 6개, 기존 회귀 4개의 **총 18개
시나리오**를 확인했다. 학습 실험 8개는 1.4분에 통과했다. 고급 흐름에서 발견한
좌표 정밀도 손실과 비교·표시 문제를 수정하고 관련 3개를 재검증했다. 최종 빌드와
서버 재시작 후 H₂ 거리 실험과 기존 4개 회귀를 합친 **5개가 43.1초에 통과**했다.
개별 수정 후 재검증을 포함하는 기록이며 18개를 한 번에 측정한 시간은 아니다.

| 대상 | 검증 결과와 실제 범위 |
| --- | --- |
| 상관·다중배치 | MP2·CCSD·CCSD(T)·CISD·FCI·CASCI·CASSCF·NEVPT2, 직접 PySCF 에너지·활성/동결 처리·실패 검증 |
| 응답 | HF-TDA·TDHF·EOM-EE-CCSD, 직접 근·저장 벡터 잔차·실패 상태 검사 |
| 진동·IR·열화학 | 직접 Hessian·곡률, 질량 정규화, 실제 변위 쌍극자·단위, CPSCF 잔차·미수렴, 정지점·허수 모드 검사 |
| 결정 | Γ·2³ 직접 호출, 균일 k점 DOS의 상태/전자 수 적분, 실제 3³ k점·FFT 비교 큐 |
| 사용자 흐름 | 상관 계산·부분 전하·보고서·ZIP, 최적화→정밀도 보존→진동·IR·RRHO, DOS, NEVPT2→EOM, TDHF, 모바일·비교 제외 |
| 데이터 보존 | v0.2 실험 복원, 중복 요청·취소·부분 파일·재현 묶음 체크섬 |
| 정적 검사 | Ruff·TypeScript·Vite·diff 검사 통과 |
| 새 설치 환경 | 잠금 의존성 42개와 화면 포함 wheel을 새 Linux 가상환경에 오프라인 설치 |
| 설치 후 실행 | 저장소 밖의 site-packages 모듈 21개, 실제 HTTP·JS·12예제·7실험, doctor, H₂ CLI 확인 |
| 실제 Windows WSL2 | 미검증 |
| 독립 계산 엔진 | 후속 작업에서 Psi4 분자 8개 비교 통과. QE 등 주기계·독립 물성 비교는 미실행 |

최종 wheel의 SHA-256은
`8754e1cf54ce0f4763f83350823af148df75db0d8c477fcad81b97384669b65a`다.
설치 후 실제 H₂ RHF/STO-3G 결과는 **−1.116759307507584 Eh**, 실행 시간 1.355초였다.
기록된 `run_environment`와 `environment.json`이 일치하고, 소스 해시 21개가 wheel
manifest와 일치했다. 이 시간은 이 환경의 한 측정이며 다른 PC의 성능 보장이 아니다.
[설치 검증 원본 요약](package-validation-v03.json)에 버전·자원·HTTP 확인을 보존했다.

현재 호스트의 유효 메모리 제한은 32 GiB였다. 작업별 작은 입력과 메모리 예산으로
검사했지만, **실제 16GB PC에서 이 전체 기능을 검증한 것은 아니다.** 실행 전 자원
검사는 추정이며 OS 메모리 강제 제한이 아니다. 실제 수치·검증 방법·남은 결정 사항은
[v0.3 개발 기록](development-v03.md)을 참고한다.

GitHub CI에는 위 테스트와 로컬 wheel 빌드 명령을 추가했다. 이 문서의 결과는 현재
Linux 환경에서 실행한 결과이며 GitHub 호스팅 CI 실행이나 외부 게시를 뜻하지 않는다.

## v0.2 검증 기록

2026-11-14(한국 시간), Linux에서 전체 pytest **129개가 48.09초에 통과**했다. 실패·건너뜀은 없고 Starlette의 httpx 사용 관련 deprecation 경고가 있었다. 물의 기저 비교 실험, 기존 분자·주기계·RHF, 실행 관리 검사를 포함한다. 세 기저의 실제 큐 계산은 고정 입력의 직접 PySCF 호출과 에너지 `1e-8 Eh` 이내로 일치했다.

브라우저에서는 새 학습 실험의 서로 다른 시나리오 **5개**, 기존 회귀 **4개(32.0초)**의 통과를 확인했다. 신규 검사의 첫 실행에서 발견한 화면 전환 resize 오류를 수정하고 관련 2개 시나리오를 다시 실행했다. 아홉 검사를 한 번에 측정한 시간으로 합산하지 않는다. Ruff와 TypeScript·Vite 빌드도 통과했다. 처음 전체 검사에서 드러난 기존 TDA 종속성 기준 문제는 아래 응답 풀이기 항목에 수정 근거를 기록했다.

구현 순서와 세부 검사, 실제 계산값은 [v0.2 개발 기록](development-v02.md), 실제 화면은 [기저 비교 화면](images/basis-experiment.png)을 참고한다. 이번에 추가한 계산 엔진이나 외부 의존성은 없으며 앱 버전만 0.2.0으로 올렸다. 실제 Windows WSL2와 독립 엔진 비교는 여전히 미검증이다.

## v0.1 검증 기록

2026-11-14(한국 시간), Linux에서 pytest **73개가 33.70초에 통과**했고, 이후 추가한 포름알데히드 TDA 잔차 회귀 테스트 **1개가 별도 실행에서 13.19초에 통과**했다. 서로 다른 테스트 총 74개의 통과를 확인했으며, 74개를 한 번에 실행한 측정으로 합산하지 않는다. 실패·건너뜀은 없었고 Starlette의 httpx 사용 관련 deprecation 경고가 있었다. 수치 예제 5개와 수렴 비교 입력 14개는 각각 전부 SCF/요청 작업의 수렴 조건을 충족했다. 실제 Chromium 브라우저 테스트는 별도로 **4개가 35.8초에 통과**했다. 실제 Windows WSL2는 미검증이다.

현재 로컬 가상환경의 패키지 메타데이터로 확인한 구성은 Linux x86_64, Python 3.12.14, PySCF 2.15.0, NumPy 2.5.4, SciPy 1.18.1, ASE 3.29.0, geomeTRIC 1.1.1, Basis Set Exchange 0.12, FastAPI 0.162.6, Uvicorn 0.54.0, Pydantic 2.14.3, pytest 9.2.0이다. 이 목록은 설치 상태이며 테스트 통과를 의미하지 않는다. 재설치는 `uv.lock`과 `frontend/package-lock.json`을 기준으로 한다.

| 대상 | 상태 | 증거·조건 |
| --- | --- | --- |
| Python 고정 의존성 설치 | 통과 | 같은 Linux 호스트의 새 가상환경에 잠금 파일로 51개 의존성 설치 |
| 새 가상환경 실제 계산 | 3개 통과, 30.12초 | H₂ 작업 프로세스·CUBE, Γ·2×2×2 주기계 직접 엔진 비교 |
| 분자 HF·DFT·최적화·응답 | 통과 | 직접 PySCF 결과·전이 세기·NTO 비교, 추가 TDA 고유벡터 잔차 회귀 통과 |
| 주기계 에너지·밴드 | 통과 | 다이아몬드 Γ·2×2×2 직접 엔진 비교. 경로 단절 메타데이터 수정 후 관련 5개 테스트 재통과(22.68초) |
| 자체 RHF | 통과 | H₂·H₂O 에너지·밀도·정규직교성, 실패와 CUBE 경로 |
| 작업 상태·취소·재접속 | 통과 | SQLite·프로세스·API 검증, 실제 엔진 작업과 밀도 산출물 포함 |
| 예제 실행·측정 | 5/5 수렴 | [원본 수치와 전체 입력](benchmarks.json) |
| 기저·격자·k점 비교 | 14/14 수렴 | [원본 수치와 전체 입력](convergence.json); bulk 물성 수렴의 보증은 아님 |
| Python 정적 검사 | 통과 | `src`, `tests`, `scripts`의 Ruff 검사 |
| 프런트엔드 설치·빌드 | 통과 | `./scripts/setup.sh` 재실행: Python 잠금 설치, npm ci, TypeScript·Vite 빌드 성공 |
| 브라우저 흐름 | 4개 통과, 35.8초 | 실제 XYZ·CIF 입력, 분자·결정·TDA 계산, 3D·그래프·재접속·격자 캐시·내보내기·모바일 오류 표시. 브라우저 예외 없음 |
| 실제 Windows WSL2 | 미실행 | 현재 개발 환경은 Linux |
| 네이티브 Windows·macOS | 미실행 | 초기 지원 확인 범위 밖 |
| Psi4 등 독립 엔진 비교 | 미실행 | 현재 첫 엔진은 PySCF |

## 재현 명령

저장소 루트에서 잠금 파일의 의존성을 설치하고 실행한다.

```bash
uv sync --frozen
npm --prefix frontend ci
uv run pytest
npm --prefix frontend run build
```

브라우저 테스트는 별도 터미널에서 `./scripts/start.sh`로 서버를 실행한 뒤 수행한다.

```bash
npm --prefix frontend run test:e2e
```

현재 환경의 `/usr/bin/chromium`을 사용했다. 다른 Chromium 경로는 `CHROMIUM_PATH`로 지정한다. 시스템 Chromium이 없으면 frontend 폴더에서 `npx playwright install chromium`으로 설치한 브라우저를 사용한다. CI 워크플로에는 Chromium과 필요한 시스템 라이브러리 설치, 서버 준비 확인, 같은 브라우저 테스트 실행을 등록했다. GitHub의 실제 CI 실행 결과를 주장하는 것은 아니다.

브라우저 검증은 실제 계산을 실행하며 API 수치를 모킹하지 않는다. H₂는 XYZ 파일로, 결정은 CIF 파일로 가져왔고, 포름알데히드 TDA의 네 상태·스펙트럼·교육용 전이 애니메이션·NTO 격자를 확인했다. Vite 빌드는 성공했으나 상위 3Dmol 배포 파일의 `eval` 사용 경고가 출력되었다.

최종 설치 스크립트 재실행과 모식도·카탈로그 표시 조정 후에는 영향받은 여기 상태 브라우저 테스트를 다시 실행하여 1개가 14.3초에 통과했다. [최종 실제 화면](images/workspace.png)을 보존했다.

예제별 실제 실행 시간과 프로세스 최대 RSS를 기록하는 스크립트도 제공한다. 각 실행은 출력 폴더 아래 `runs/<UTC 시각-고유 ID>/`에 독립적으로 보존되고, 출력 폴더의 `report.json`은 최신 실행을 가리키는 보고서로 갱신된다.

```bash
uv run python scripts/baseline.py --output .quantum-lab/baselines
uv run python scripts/baseline.py --convergence --output .quantum-lab/convergence
```

각 사례는 **1스레드의 새 프로세스**에서 실행하며 `report.json`, 사례별 입력·결과·로그·측정값을 생성한다. 시간은 엔진의 `run()` 호출 구간으로, 인터프리터 시작과 엔진 모듈 import는 제외한다. 메모리 수치는 Python과 엔진 import를 포함한 프로세스 peak RSS이고 계산 배열만의 크기가 아니다. `--convergence`는 기저·격자·k점 변화에 대한 비교 입력을 실행하며, 설정 목록을 모두 실행했다고 물성의 수렴이 자동으로 증명되는 것은 아니다.

`examples/`에는 H₂·H₂O·포름알데히드 XYZ, 다이아몬드 CIF, 전체 예제 설정 JSON을 함께 제공한다. 화면에서 파일 가져오기를 시험하거나 동일한 입력을 API에서 실행할 수 있다.

## 측정한 예제 결과

아래는 이 Linux 환경의 한 번의 실행 측정이다. 다른 PC의 예상 실행 시간이나 성능 보장은 아니다. 각 사례의 전체 좌표·조건·버전은 [benchmarks.json](benchmarks.json)에 보존했다. 공유용 보고서에서는 실행 환경의 절대 경로와 호스트 식별자를 제외했다.

| 예제 | 조건 | 전체 에너지 (Eh) | 계산 시간 (초) | 프로세스 peak RSS (MiB) |
| --- | --- | ---: | ---: | ---: |
| H₂ | RHF / STO-3G | -1.116759307508 | 0.192 | 137.1 |
| H₂O | PBE / def2-SVP / grid level 2 | -76.272012525677 | 0.468 | 151.7 |
| 포름알데히드 | PBE0 / def2-SVP / TDA 4상태 | -114.283488639721 | 8.168 | 232.9 |
| 다이아몬드 | PBE / GTH-SZV / Γ / FFT 15³ / 밴드 | -10.167721304310 | 3.423 | 206.5 |
| 교육용 H₂O RHF | 자체 SCF / STO-3G / PySCF 적분 | -74.963063129729 | 0.012 | 114.0 |

포름알데히드의 네 여기 에너지는 각각 4.003583, 8.546478, 9.195778, 9.906554 eV였다. 다이아몬드 예제의 SCF 격자·밴드 경로에서 얻은 sampled KS gap은 5.708548 eV였다. 이 값은 유한 기저·거친 격자의 계산값이며 실험 흡수·방출 에너지 또는 수렴한 bulk gap과의 정확도 일치를 주장하지 않는다.

### 실행한 수렴 비교

아래 14개 작업은 모두 요청한 SCF 기준을 만족했다. **SCF 수렴과 기저·격자·k점 수렴은 다르다.** 예를 들어 다이아몬드는 Γ와 2×2×2의 전체 에너지 차이가 크며, 이 표만으로 충분한 k점 수렴을 확인할 수 없다. 에너지 전체는 원시 셀(탄소 2개) 기준이다.

| 사례 | 전체 에너지 (Eh) | 계산 시간 (초) | peak RSS (MiB) |
| --- | ---: | ---: | ---: |
| H₂O STO-3G / grid 1 | -75.225603610714 | 0.188 | 131.0 |
| H₂O STO-3G / grid 3 | -75.225639841118 | 0.375 | 142.6 |
| H₂O def2-SVP / grid 1 | -76.271975131752 | 0.222 | 138.5 |
| H₂O def2-SVP / grid 3 | -76.272014472667 | 0.429 | 163.7 |
| H₂O def2-TZVP / grid 1 | -76.376442776343 | 0.298 | 147.8 |
| H₂O def2-TZVP / grid 3 | -76.376449529676 | 0.761 | 192.7 |
| Diamond GTH-SZV / Γ / mesh 15³ | -10.167721304310 | 2.015 | 138.4 |
| Diamond GTH-SZV / Γ / mesh 21³ | -10.167863492744 | 4.976 | 149.3 |
| Diamond GTH-SZV / 2³ k / mesh 15³ | -11.192652522216 | 6.019 | 152.4 |
| Diamond GTH-SZV / 2³ k / mesh 21³ | -11.192660244414 | 19.079 | 180.6 |
| Diamond GTH-DZVP / Γ / mesh 15³ | -10.275022864967 | 5.012 | 191.2 |
| Diamond GTH-DZVP / Γ / mesh 21³ | -10.275040344387 | 12.400 | 288.6 |
| Diamond GTH-DZVP / 2³ k / mesh 15³ | -11.259614994759 | 19.172 | 187.0 |
| Diamond GTH-DZVP / 2³ k / mesh 21³ | -11.259559678672 | 35.240 | 273.5 |

전체 입력과 반올림 전 측정값은 [convergence.json](convergence.json)에 보관했다.

### TDA/TDDFT 응답 풀이기의 수렴 설정

PySCF의 응답 풀이기는 보정 벡터의 제곱 노름을 `lindep`와 비교한다. 엄격한 잔차 허용오차를 지정했을 때 기본값이 유효한 작은 보정을 먼저 버려 요청한 수렴에 도달하지 못하는 경우를 확인했다. v0.1의 `(conv_tol * 0.1)²` 설정은 v0.2 전체 검증에서 `1e-22`까지 작아지면 거의 종속인 벡터를 남겨 잘못된 근과 미수렴을 일으키는 문제가 드러났다.

현재 어댑터는 사용자가 지정한 `conv_tol`과 `max_cycle`을 유지하고, `lindep = min(default_lindep, max(conv_tol², float64_epsilon))`로 수치 정밀도 하한을 둔다. 이 설정이 모든 입력의 수렴을 보장하지는 않는다. 요청한 잔차 기준을 만족하지 못하면 미수렴으로 반환한다.

실제 사용한 값은 결과의 `provenance.response_solver`와 이벤트에 기록한다. 회귀 테스트는 저장한 4개의 TDA 고유벡터에 별도로 구성한 응답 연산자를 적용하여 잔차를 확인한다. v0.2에서는 작은 포름알데히드 계산의 `1e-10`·`1e-12` 잔차 기준, 전체 응답 행렬을 직접 대각화한 근과의 일치도 추가 확인했다. 분자 테스트 12개가 11.66초에 통과했다. 수렴 플래그를 덮어쓰거나 요청한 허용오차를 완화하지 않는다. 같은 PySCF로 구성한 연산자를 사용하므로 독립 엔진의 물리적 정확도 검증과 구분한다.

## 과학적 승인 기준

동일 입력과 엔진 버전, 같은 격자·수렴 기준에서 다음을 검증한다.

| 항목 | 초기 허용오차 또는 확인 기준 |
| --- | --- |
| 분자 전체 에너지 | 직접 엔진 호출 대비 `1e-8 Eh` |
| 주기계 전체 에너지 | 직접 엔진 호출 대비 원자당 `1e-6 Eh` |
| 여기·밴드 에너지 | 동일 조건의 직접 엔진 호출 대비 `1e-4 eV` |
| 교육용 RHF | 에너지·밀도와 `CᵀSC = I` 확인 |
| 3D 밀도 | 유한 격자의 적분값과 전자 수 비교; 격자 해상도·범위에 따른 허용오차 기록 |
| 오비탈 | 겹침 행렬 기준 정규직교성, CUBE의 단위·인덱스 일치 |
| NTO | 가중치와 생성 관례, 상태 인덱스 확인 |
| 표시용 스펙트럼 | broadening 변경 시 원래 stick 에너지·세기 유지 |

다른 프로그램 간의 비교에서는 함수형 관례, 핵심 전자 처리, 기저 정의와 수치 적분이 다를 수 있으므로 위 어댑터 검증 허용오차를 그대로 적용하지 않는다. 현재 직접 PySCF와 어댑터의 비교는 독립 엔진 검증이 아니다.

빠른 작동 확인에 사용하는 작은 FFT 격자·Γ점은 연구 수준의 수렴 설정이 아니다. 수렴 비교는 목표 물성에 대해 기저·k점·격자를 독립적으로 증가시키는 별도 실험이다.

## 실패·재접속·시각화 시나리오

- 반복 제한을 낮춘 계산에서 그래프가 남아도 `unconverged`로 끝나는지 확인한다.
- 입력 전하·스핀·원소·기저 조합이 잘못되었을 때 실행 전에 설명 가능한 오류가 나오는지 확인한다.
- 대기 작업과 실행 중 작업을 각각 취소하고, 완료와 취소의 경쟁에서 터미널 상태가 뒤집히지 않는지 확인한다.
- SSE 연결을 끊었다 다시 연결해 순번 이후 이벤트를 중복 없이 복구하는지 확인한다.
- 서버 재시작 시 살아 있지 않은 계산을 실행 중으로 영구 표시하지 않는지 확인한다.
- 에너지가 오르내리는 이벤트를 그대로 렌더링하며 단조 감소로 보정하지 않는지 확인한다.
- 최적화 단계 클릭 시 해당 구조와 에너지가 연결되는지 확인한다.
- 밀도·오비탈·NTO 생성 작업이 같은 계산 큐를 사용하고 취소·오류를 표시하는지 확인한다.
- 분자와 결정에서 파일 입력→실행→차트·3D→재접속→내보내기를 실제 브라우저로 확인한다.
- 계산되지 않은 시간·수명·형광 양자수율을 UI가 계산 결과로 표시하지 않는지 확인한다.

## WSL2 확인표

### v0.5.0 공식 배포본 검증 결과

2026-12-02, GitHub의 Windows Server 2025 Datacenter 가상 머신(빌드 26100, 메모리 약 16 GiB)에서 Ubuntu 24.04를 WSL2로 부팅했다. Ubuntu에 보이는 메모리는 7.8 GiB였다. 일반 사용자로 공식 ZIP의 SHA-256을 확인하고 Python 의존성 46개와 배포 wheel을 설치했다. Windows용 Chrome 158.0.8127.89에서 루프백 주소로 접속했다. 검증 코드 커밋은 `b271ae9`다. [전체 실행 로그](https://github.com/JMH-Chem/Computer_science_quantum/actions/runs/46826713856)

| 확인한 작업 | 결과 |
| --- | --- |
| 분자·결정 계산 | Windows 브라우저 시나리오 6개가 48.1초에 통과했다. H₂ 계산, 물의 기저 3개 비교, 다이아몬드 밴드와 DOS, 그룹 취소, SDF 컨포머 순위와 CSV를 확인했다. |
| 탭 닫기·다시 열기 | 탭을 닫은 직후 H₂ 작업이 실행 중이었다. 새 탭에서 같은 작업 ID와 이력 10개를 다시 읽고 전체 에너지 −1.11675931 Eh를 확인했다. |
| 파일·취소 | Windows 브라우저로 내려받은 H₂ CUBE에서 원자 2개와 40×40×40 격자의 유한한 수치 64,000개를 확인했다. 대기 중인 작업과 실행 중인 작업을 각각 취소하고 최종 상태를 확인했다. |
| 서버 재시작 | 같은 데이터 폴더로 앱 서버를 다시 띄워 완료된 H₂의 에너지와 JSON·CSV 내보내기 내용을 대조했다. 서버를 멈출 때 실행 중이던 다이아몬드는 재시작 후 이력에도 `interrupted`로 남았다. |

Windows 10·11 실물 PC에서의 첫 설치, Windows를 재부팅한 뒤의 동작, 사람이 느끼는 응답성은 별도 확인 대상이다.

### 검증을 다시 실행하는 방법

설치만 하려면 [Windows WSL2 사용법](../README.md#windows-wsl2)을 따른다. 배포본의 계산과 Windows 브라우저 조작까지 재검증하려면 PowerShell 7, Windows용 Node.js 24·npm, Chrome 또는 Edge와 WSL2의 Ubuntu 24.04(x86-64)를 준비한다. 아래 명령은 Windows에서 체크아웃한 저장소 루트에서 실행한다.

```powershell
./validation/wsl2-smoke.ps1 -Distribution Ubuntu-24.04
```

검사기는 체크아웃한 버전에 해당하는 공식 ZIP을 Ubuntu 일반 사용자의 임시 폴더에 내려받는다. GitHub 릴리스에 표시된 SHA-256, 배포 체크섬, 받은 파일의 해시를 대조한 뒤 설치한다. Windows에서 전용 데이터 폴더의 H₂ 작업 ID를 조회한 뒤 브라우저 검사를 시작한다. 기본 검사 포트인 8126을 사용 중이면 `-Port 8127`처럼 빈 포트를 지정한다. 진단 파일 위치는 실행이 끝날 때 PowerShell에 표시된다. [검증 스크립트](../validation/wsl2-smoke.ps1) · [GitHub Actions에서 다시 실행](https://github.com/JMH-Chem/Computer_science_quantum/actions/workflows/wsl2-validation.yml)

### 실물 16GB Windows PC에서 확인할 항목

실물 PC가 확보되면 다음 사항을 확인한다.

1. Windows PowerShell의 `wsl --version`, `wsl -l -v`와 Windows 버전, 물리 메모리, 브라우저 버전을 기록한다. WSL Ubuntu에서 `cat /etc/os-release`, `free -h`로 배포판과 할당 메모리를 확인한다.
2. Ubuntu 홈의 새 폴더에 공개 ZIP을 풀어 설치하고 `.quantum-lab-venv/bin/quantum-lab doctor --json`으로 설치 상태를 기록한다. [배포본 설치 순서](../README.md#windows-wsl2)
3. 설치 폴더에서 `data_dir=$(mktemp -d)`로 새 데이터 폴더를 만든다. 재시작 때 다시 쓸 수 있도록 절대 경로를 기록하고 `.quantum-lab-venv/bin/quantum-lab serve --data-dir "$data_dir"`로 서버를 실행한다. Windows 브라우저에서 `http://127.0.0.1:8000`에 접속해 H₂·물·다이아몬드 예제를 실행하고 CUBE 및 결과 파일을 다운로드한다.
4. 실행 중 탭을 닫았다가 같은 작업을 열어 완료 상태와 이벤트 복구를 확인한다. 새 작업을 만들어 대기 중·실행 중 취소를 각각 확인한다. 테스트 서버 또는 테스트 WSL 배포판을 종료한 뒤 같은 데이터 경로로 재시작해 완료 작업의 결과 파일과 계산 도중 중단한 작업의 `interrupted` 상태를 확인한다.
5. 각 계산의 입력, 설정한 메모리·스레드 수, `result.json`의 `elapsed_seconds`·`peak_memory_mb`와 브라우저 조작 중 멈춤 여부를 기록한다. 실패한 단계에는 작업 상태와 관련 로그를 첨부한다.
