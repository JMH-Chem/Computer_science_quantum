# 수소 분자의 결합 거리

[공개 체험 열기](https://jmh-chem.github.io/Computer_science_quantum/)

거리 다섯 개 중 하나를 고르면 수소 분자의 모식도와 그 거리에서 미리 계산한 에너지가 함께 바뀝니다. 앱 안에서는 **수소 분자의 결합 거리 직접 계산하기**로 같은 조건의 새 학습 실험을 열 수 있습니다.

## 오프라인에서 열기

[오프라인 체험 내려받기](https://github.com/JMH-Chem/Computer_science_quantum/raw/refs/heads/gh-pages/downloads/v0.4.0/hydrogen-guide.zip)를 눌러 압축을 풀고 `guide.html`을 브라우저로 엽니다. 그림·스타일·계산값을 파일 하나에 담았습니다.

소스에서 체험 파일만 다시 만들려면 다음 명령을 사용합니다.

```bash
npm --prefix frontend ci
npm --prefix frontend run build:guide
```

산출물은 `frontend/dist/guide.html`입니다. 공식 GitHub Pages는 같은 파일을 `gh-pages` 브랜치의 `index.html`로 제공합니다.

## 계산 데이터

표본은 `hydrogen_dissociation_v1` 학습 실험의 저장 결과입니다. PySCF 2.15.0에서
RHF/STO-3G, 중성, 스핀 0 조건으로 두 원자의 거리를 고정해 각각 수렴한 값입니다.
2026-11-14 한국 시간의 전체 검증과 문헌 비교 후 Chromium 검증에 저장된 두 실험의
정렬된 거리와 전체 에너지 다섯 쌍이 일치했습니다.
[저장 데이터](../frontend/src/hydrogen-guide-samples.json) · [실행한 검사](../frontend/e2e/experiments-extended.spec.ts)

그래프의 최소값은 계산한 다섯 거리 중 하나입니다. 더 촘촘한 거리 표본이나
구조 최적화로 평형 거리를 알아볼 수 있습니다. 장거리에서는 제한 Hartree–Fock
근사가 실제 H₂ 해리 한계를 잘 나타내지 못합니다. [방법 안내](methods.md)
