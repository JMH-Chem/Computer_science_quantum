# 브라우저 계산화학 실험실

[체험 열기](https://jmh-chem.github.io/Computer_science_quantum/) · [설명과 함께 열기](https://jmh-chem.github.io/Computer_science_quantum/intro/#try-hydrogen) · [캡처를 보며 따라 하기](usage.md)

v0.10.0의 빠른 체험은 입력한 값을 이용해 브라우저에서 계산합니다. 계산 서버나 별도 설치가 필요하지 않습니다. 입력값은 탭을 닫을 때 사라지므로 구조와 결과는 파일로 저장하세요.

## 수소 분자의 결합 거리

[H₂ 에너지](https://jmh-chem.github.io/Computer_science_quantum/#hydrogen)에서 거리 칸에 **0.95**를 입력하세요. RHF는 **−1.079637 Eh**, FCI는 **−1.111339 Eh**를 줍니다. 기준을 고정하고 거리를 늘리며 같은 방법 안에서 에너지 차이를 비교하세요.

- **계산 조건**은 중성 H₂, 스핀 0, 최소 기저 STO-3G입니다. 두 양성자 사이의 반발을 포함한 전체 에너지를 하트리(Eh)로 표시합니다.
- **그래프**는 0.30–3.00 Å에서 0.025 Å 간격으로 109개 점을 계산해 연결합니다. 숫자 입력, 슬라이더, 그래프 클릭으로 고른 지점은 따로 계산합니다. CSV에는 곡선과 현재 거리, 고정한 기준점이 포함됩니다. XYZ에는 현재 거리를 반영한 수소 원자 두 개의 좌표가 들어갑니다.
- **최저점 찾기**는 선택한 계산법으로 이 구간에서 황금분할 탐색을 수행합니다. RHF에서는 약 0.71223 Å, FCI에서는 약 0.73487 Å입니다. 기저의 크기, 전자 상관, 실험의 조건에 따라 값은 달라집니다.
- **RHF**는 대칭적인 결합 오비탈에 두 전자를 배치합니다. 거리가 커지면 제한 Hartree–Fock 근사가 실제 해리 한계를 잘 나타내지 못합니다. **FCI**는 이 기저에서 짝대칭 단일항의 두 전자 배치를 포함한 행렬을 대각화합니다. 기저 자체를 늘렸을 때의 오차는 남습니다.

설치판에서 빠른 체험을 열면 지원 범위에 있는 중성·스핀 0인 H₂의 현재 거리를 가져옵니다. 체험에서는 기저가 STO-3G로 고정되며, FCI 입력은 FCI로, 다른 방법은 RHF로 시작합니다. **조건을 계산 작업에 적용**을 누르면 해당 거리와 방법으로 새 단일점 입력을 준비합니다. 이전 입력의 좌표계와 고급 설정은 복사되지 않습니다. **계산 시작**을 눌러야 설치판 엔진이 실행됩니다.

체험 하단 검산 표의 다섯 점은 설치판의 `hydrogen_dissociation_v1` 실험에서 각각 수렴한 PySCF 2.15.0의 RHF/STO-3G 결과입니다. 이 값은 비교와 퀴즈에 쓰입니다. 설치판에서는 **빠른 체험 → 수소 분자의 결합 거리 직접 계산하기**로 같은 다섯 조건의 새 학습 실험을 준비할 수 있습니다.

[검산용 표본](../frontend/src/hydrogen-guide-samples.json) · [곡선과 최저점 구현](../frontend/src/browserLab/hydrogen.ts) · [설치판과 비교](../frontend/e2e/experiments-extended.spec.ts)

## 내 분자로 계산하기

[분자 계산](https://jmh-chem.github.io/Computer_science_quantum/#molecule)에서 예제를 고르거나 **XYZ 열기**로 텍스트 파일을 읽습니다. 아래처럼 원소 기호와 세 좌표만 줄마다 입력해도 됩니다.

```text
O 0 0 0
H 0 -0.757 0.587
H 0 0.757 0.587
```

**분자 에너지 계산하기**를 누르면 이 좌표에서 약 −74.96306313 Eh, 1.7255 D를 얻습니다. 각도 104.5°, 결합 길이 0.9572 Å인 기본 물 예제와 좌표가 약간 달라 결과도 조금 다릅니다.

| 항목 | 브라우저 지원 범위 |
| --- | --- |
| 원소와 크기 | H, He, Li, Be, B, C, N, O, F, Ne. 최대 원자 8개와 기저 함수 16개를 모두 만족해야 합니다. 예를 들어 C와 O는 각각 5개, H는 1개를 씁니다. |
| 입력 | 거리 단위 Å, 두 핵 간격 0.30 Å 이상, 좌표 성분 −100~100 Å, 4,096자 이내. 단일 구조 XYZ에는 첫 줄 원자 수와 둘째 줄 주석이 필요합니다. |
| 상태 | 중성 닫힌껍질 단일항. 짝수 전자라도 O₂처럼 바닥상태에 홀전자가 있는 계에는 부적합합니다. |
| 방법 | 기하를 고정한 RHF/STO-3G. 수치 적분표나 저장된 에너지 없이 s, p 가우스 함수의 적분을 계산합니다. |
| 결과 | 전체 에너지, 쌍극자 크기, 오비탈 에너지, 빈 오비탈이 있을 때의 HOMO–LUMO 간격, SCF 반복별 에너지. 오비탈 간격을 광흡수 에너지로 간주하면 안 됩니다. |
| 파일 | **구조 XYZ 저장**은 설치판으로 옮길 때, **계산 결과 JSON 저장**은 브라우저 결과를 보관할 때 사용합니다. 설치판 안에서는 **계산 작업에 구조 적용**으로 구조를 새 입력에 넣고 별도로 실행합니다. |

초기 전자 분포는 구면 대칭 원자 점유수의 합으로 준비합니다. 브라우저의 별도 작업 스레드에서 DIIS로 SCF 수렴을 돕습니다. 전체 에너지 변화가 10⁻¹⁰ Eh 미만이고 잔차 ‖FDS − SDF‖이 10⁻⁸ 미만이며, 마지막 궤도 점유로 만든 밀도 행렬도 일치하는지 확인합니다. 80회 안에 수렴하지 않거나 기저가 거의 선형 종속이면 이유를 표시합니다. 수렴했다고 가장 낮은 전자 상태가 보장되지는 않습니다.

[입력 제한](../frontend/src/browserLab/geometry.ts) · [가우스 적분](../frontend/src/browserLab/integrals.ts) · [SCF](../frontend/src/browserLab/rhf.ts) · [선형대수](../frontend/src/browserLab/linalg.ts)

## 원자가 방출하는 빛

[빛과 파장](https://jmh-chem.github.io/Computer_science_quantum/#spectrum)에서는 수소 원자 한 개를 다룹니다. 처음 준위 3, 마지막 준위 2를 고르면 진공 파장 약 **656.47 nm**의 가시광선이 나옵니다. 리드베리 식에 수소 상수 10,967,758.34 m⁻¹를 적용합니다. 마지막 준위 1–4, 처음 준위 12 이하에서 파장과 광자 에너지를 계산합니다. 선의 색은 시각화를 위한 근사이며 미세 구조와 전이 세기는 모델에 포함하지 않습니다.

## 오프라인에서 열기

[시작하기](https://jmh-chem.github.io/Computer_science_quantum/intro/#browser)에서 **오프라인 HTML**을 내려받아 최신 브라우저로 엽니다. 설치 ZIP의 `guide.html`도 같은 문서입니다. 글꼴과 계산 코드가 포함되어 있으며 소개 링크를 열 때는 인터넷이 필요합니다. 기기 정책이 로컬 HTML이나 작업 스레드 실행을 막으면 웹 체험을 사용하세요.

소스에서 단일 파일을 만들려면 저장소 루트에서 실행합니다.

```bash
npm --prefix frontend ci
npm --prefix frontend run build:guide
```

산출물은 `frontend/dist/guide.html`입니다. 소개 페이지까지 빌드하고 확인하려면 다음 명령을 사용하세요.

```bash
bash scripts/build-site.sh
node frontend/scripts/check-intro.mjs
```

두 번째 명령은 Chromium을 사용합니다. Playwright용 Firefox와 WebKit도 설치했다면 `QLAB_EXTRA_BROWSERS=1 node frontend/scripts/check-intro.mjs`로 세 브라우저에서 페이지 로드 후 네트워크 연결을 끊고 각각 계산을 확인할 수 있습니다.

배포 파일은 `dist/site/` 아래에 있으며 공개 주소의 루트는 계산기, `intro/`는 설명과 내장 체험입니다. 저장소의 [수치 비교](../validation/browser_lab.py)는 Node.js 24와 PySCF가 설치된 환경에서 `uv run python validation/browser_lab.py`로 실행합니다. [검증 범위와 한계](validation.md)
