# 수소 결합 체험

Quantum Lab 상단의 **수소 결합 체험**에서 원자 사이 거리 다섯 개를 탐색할 수
있습니다. H₂ 계산이 끝난 학습 화면에서도 바로 들어갈 수 있습니다. **H₂ 결합 거리
직접 계산하기**를 누르면 학습 실험에서 같은 조건을 선택합니다.

## 계산 서버 없이 보기

개발 환경에서 한 번 빌드합니다.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
```

`frontend/dist/`를 정적 파일 서버로 제공한 뒤 `guide.html`을 엽니다. 예를 들어
이 저장소에서 Python이 이미 설치된 컴퓨터로 오프라인에서 실행할 수 있습니다.

```bash
python3 -m http.server 8765 --bind 127.0.0.1 --directory frontend/dist
```

브라우저에서 `http://127.0.0.1:8765/guide.html`을 방문합니다. 배포된 정적 페이지를
여는 학습자에게 Node.js, Python 또는 Quantum Lab 설치가 필요 없습니다. 페이지는
번들에 포함된 파일만 읽습니다. 빌드 폴더를 함께 보관해야 하며 브라우저에서
`file://` 주소로 HTML만 직접 열면 모듈을 불러오지 못할 수 있습니다.

## 계산 데이터

표본은 `hydrogen_dissociation_v1` 학습 실험의 저장 결과입니다. PySCF 2.15.0에서
RHF/STO-3G, 중성, 스핀 0 조건으로 두 원자의 거리를 고정해 각각 수렴한 값입니다.
2026-11-14 한국 시간의 전체 검증과 문헌 비교 후 Chromium 검증에 저장된 두 실험의
정렬된 거리와 전체 에너지 다섯 쌍이 일치했습니다.
[저장 데이터](../frontend/src/hydrogen-guide-samples.json) · [실행한 검사](../frontend/e2e/experiments-extended.spec.ts)

그래프의 최소값은 계산한 다섯 거리 중 하나입니다. 더 촘촘한 거리 표본이나
구조 최적화로 평형 거리를 알아볼 수 있습니다. 장거리에서는 제한 Hartree–Fock
근사가 실제 H₂ 해리 한계를 잘 나타내지 못합니다. [방법 안내](methods.md)
