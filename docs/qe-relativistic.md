# Quantum ESPRESSO 단일점의 DFT+U와 스핀·궤도 결합

**전문가 → 계산 작업 → 재료**에서 Quantum ESPRESSO와 단일점을 선택합니다. 로컬에 설치한 `pw.x`와 원소별 PBE 가상퍼텐셜 파일을 [평면파 설정](research-workflows.md)에 따라 준비합니다. 이 두 옵션은 서로 배타적입니다. 셀 최적화, 포논, 동역학과 평면파 수렴 비교에서는 지원하지 않습니다.

## 3d 궤도에 유효 U 적용하기

1. Ti, V, Cr, Mn, Fe, Co, Ni, Cu 중 하나를 포함하는 결정에서 **평면파 전자구조 보정 → DFT+U · 3d 궤도**를 고릅니다.
2. 대상 원소와 유효 U를 eV로 지정합니다. 허용 범위는 0 초과 30 이하입니다. 계산은 단순화한 DFT+U와 atomic 투영자를 사용합니다. 같은 화학 환경·가상퍼텐셜·투영자에서 검증한 U가 필요합니다. 임의의 예시 값으로 물성의 신뢰도를 높일 수는 없습니다.
3. 설치한 버전을 지정합니다. QE 6.7~7.0은 `&SYSTEM`의 `lda_plus_u`와 `Hubbard_U(i)`를, 7.1 이상은 `HUBBARD (atomic)` 카드의 `U 원소-3d 값`을 사용합니다. 초기 공선 자화가 달라 같은 원소의 종류가 나뉜 경우에도 각 종류에 같은 U를 적용합니다.
4. 대상 UPF의 `PP_PSWFC`에 3d 원자 파동함수가 있어야 합니다. 출력 XML의 원자 종류, 궤도, 투영자와 U를 대조합니다. 설치 버전과 입력 형식이 다르거나 보정이 실제로 적용되지 않았으면 결과를 거부합니다.

결과에는 원자 종류마다 입력한 U와 출력에서 역산한 U가 표시됩니다. QE 6.7~7.0의 `output/dft/dftU/Hubbard_U`는 Ry 단위입니다. 7.1 이후에는 Hartree 단위로 저장됩니다. [QE 7.0의 XML 기록 코드](https://github.com/QEF/q-e/blob/qe-7.0/PW/src/pw_restart_new.f90)와 [QE 7.1의 변경 코드](https://github.com/QEF/q-e/blob/qe-7.1/PW/src/pw_restart_new.f90)를 참고하세요.

## 스핀·궤도 결합 계산하기

**평면파 전자구조 보정 → 스핀·궤도 결합 (SOC)**을 선택합니다. 공선 초기 자화를 해제하고 비자성 비공선 스피너 SCF를 실행합니다. 모든 원소에 완전 상대론적 PBE UPF 2 형식을 요구합니다. 파일 헤더의 `relativistic="full"`, `has_so`와 `PP_SPIN_ORB`의 j 분리 투영자 정보를 실행 전에 확인합니다.

출력 XML에서 비공선 계산 및 SOC 플래그와 스피너 밴드 수를 확인합니다. 단일점에서 얻은 밴드 수만으로 SOC에 의한 에너지 분열을 판단할 수 없습니다. 자성 방향에 따른 에너지 차이나 SOC 포함 밴드 경로는 이 옵션의 범위 밖입니다.

## 실제 실행 검증

PWscf 6.7MaX에서 FCC 원시셀 하나에 원자 한 개를 넣고 각 축에 k점 2개, 파동함수와 밀도 컷오프 40·180 Ry, Gaussian 스미어링 0.3 eV, SCF 에너지 허용오차 10⁻⁶ Eh를 사용했습니다. 아래 수치는 입출력과 엔진 연결을 확인하는 예입니다. 컷오프와 k점에 대한 수렴은 별도로 확인해야 합니다.

| 원소 | 조건 | 총에너지 / Eh | 확인 항목 |
| --- | --- | ---: | --- |
| Ni | 격자 상수 3.52 Å, 초기 스핀 분율 0.1 | −161.01656173 | 공선 대조 계산 |
| Ni | 같은 조건에 3d U = 4 eV | −160.84935668 | XML에서 역산한 U ≈ 3.99999965 eV |
| Au | 격자 상수 4.08 Å, 비자성 SOC | −147.49879347 | 비공선·SOC 활성, 스피너 밴드 28개 |

Ni 두 계산은 에너지 식이 서로 다르므로 에너지 대소로 U를 선택하지 마세요. 같은 Au UPF로 SOC를 끈 대조 계산은 PWscf의 고유값 계산 단계에서 중단됐습니다. Au의 에너지 분열을 검증한 결과는 없습니다. 7.1 이상용 카드 생성과 XML 단위 검사는 테스트 입력에서 확인했으며 해당 버전의 실제 실행은 검증이 남아 있습니다.

사용한 가상퍼텐셜은 QE 저장소의 같은 커밋에서 가져왔습니다. 프로그램은 파일을 자동으로 다운로드하거나 배포하지 않습니다.

| 저장 이름 | 원본 | SHA-256 |
| --- | --- | --- |
| Ni.UPF | [Ni_PBE_TM_2pj.UPF](https://github.com/QEF/q-e/blob/61569eb480231b649c47f631df9c5c83537df461/XSpectra/examples/pseudo/Ni_PBE_TM_2pj.UPF) | `7f1c19ab3c45648a5ba4f314cc53335311e0fc04cda8502e27150963b21097ae` |
| Au.UPF | [Au_ONCV_PBE_FR_.upf](https://github.com/QEF/q-e/blob/61569eb480231b649c47f631df9c5c83537df461/pseudo/Au_ONCV_PBE_FR_.upf) | `e8b3f78ea65c0d38201671b0e3fa62cb6df5eea96dcb6f68ca7c096b18e9d39c` |

입력과 버전별 출력 검증은 `uv run pytest tests/test_qe_relativistic.py tests/test_espresso.py`로 실행할 수 있습니다.
