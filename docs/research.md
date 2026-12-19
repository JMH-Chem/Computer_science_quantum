# 기존 전자구조 프로그램 조사와 구조 선택

이 문서는 2026-11-14 첫 구현을 위한 대표 프로그램 조사입니다. 공개 소스·공식 문서로 확인한 구조를 정리하며, 모든 프로그램을 설치하거나 동일 조건 벤치마크를 마쳤다는 보고서는 아닙니다. 비공개 코드의 내부 구현은 추정하지 않습니다.

v0.3에서 덧붙인 내용은 현재 설치된 PySCF의 API·모듈과 이 저장소의 구현·테스트를 기준으로 한 적용 현황입니다. 새 외부 엔진을 설치하거나 독립 프로그램 간 벤치마크를 완료했다는 의미가 아닙니다.

후속 작업에서는 Psi4 1.11을 별도 설치해 분자 8개를 실제 비교했습니다. 이 조사 문서와
구분한 [독립 수치 검증 기록](independent-validation.md)에 입력·결과·제한을 보존합니다.

## 비교 기준

프로그램마다 지원하는 물리 문제와 표현이 다릅니다. 기능 이름만 비교하지 않고 다음 항목을 함께 기록합니다.

1. 분자 또는 주기계, 경계 조건과 전하·스핀 처리.
2. 전자 상태 표현: Gaussian 궤도, 평면파, 실공간 격자, PAW와 가상퍼텐셜.
3. 적분·격자·선형대수·SCF·응답 계산을 나누는 방식.
4. Python API, 독립 실행 입력, 중간값·체크포인트 접근 가능성.
5. 방법론과 에너지·기울기·응답·동역학의 실제 지원 조합.
6. 재현성, 수렴 검사, 병렬화, 메모리, 설치와 배포 조건.

## 대표 프로그램

| 프로그램 | 계산 구조와 강점 | 이 프로젝트의 선택 |
| --- | --- | --- |
| [PySCF](https://github.com/pyscf/pyscf) | Python 계산 흐름과 C 수치 핵심. 분자와 주기계 모듈, 적분·SCF·DFT·상관·응답 모듈을 조합한다. callback에서 실제 반복 상태를 얻을 수 있다. | 현재 계산 엔진. 분자·주기계 어댑터와 공통 작업 시스템 위에 상관·응답·Hessian 작업을 연결했다. |
| [Psi4](https://github.com/psi4/psi4) | C++ 계산 핵심과 Python driver. `energy`, `gradient`, `optimize`, `frequency` 같은 작업 인터페이스와 분자 상관 계산에 강점이 있다. | 별도 환경에서 HF·MP2·CCSD·PBE 8개 독립 비교에 사용. 앱의 사용자 선택 엔진으로 연결한 것은 아니다. |
| [Quantum ESPRESSO](https://github.com/QEF/q-e) | PWscf, PHonon, TD-DFPT 등 패키지와 FFT·선형대수·KS solver·가상퍼텐셜 라이브러리로 구성된다. 평면파 기반 주기계와 응답·재료 계산을 다룬다. | 로컬 PWscf를 선택적으로 연결해 중성 PBE 단일점·셀 최적화·고정 셀 MD를 실행한다. [설정과 검증 범위](research-workflows.md) |
| [GPAW](https://gitlab.com/gpaw/gpaw) | ASE와 연결되는 Python 중심 PAW 코드. 실공간 격자, 평면파, 원자 중심 궤도 표현을 제공한다. | PAW·평면파·실공간 확장 후보. 별도 설치·수렴 검증이 필요하다. |
| [CP2K](https://github.com/cp2k/cp2k) | Fortran 중심이며 Quickstep의 GPW/GAPW 접근, 주기계와 분자 동역학, MPI·스레드·GPU 경로를 제공한다. Gaussian 궤도와 보조 격자/평면파의 역할을 구분해야 한다. | 큰 시스템·동역학 확장 후보. 첫 버전에 함께 번들하지 않는다. |
| [NWChem](https://github.com/nwchemgit/nwchem) | 대규모 병렬 전자구조 계산을 지향하는 범용 코드. 분자 계산과 평면파 기반 계산을 포함하는 모듈형 패키지다. | HPC·다양한 방법론 확장 비교 대상. |
| [xTB](https://github.com/grimme-lab/xtb) | 파라미터화된 확장 tight-binding 기반 빠른 근사 계산. 구조 최적화와 큰 분자의 탐색에 활용된다. | 빠른 구조 준비 후보. DFT와 같은 정확도의 결과로 표시하지 않는다. |
| [ORCA](https://www.faccts.de/docs/orca/6.1/manual/) | 공개 매뉴얼에서 분자 전자구조·상관·분광 계산의 입력과 출력, 워크플로를 분석할 수 있다. | 공개 문서 비교 대상. 자동 다운로드·재배포하지 않는다. 사용자 설치본 연결은 후속 설계다. |
| [Gaussian](https://gaussian.com/man/) | 공개 사용자 자료로 키워드, 계산 경로, 입력·출력과 작업 흐름을 비교할 수 있다. | 공개 문서 범위만 분석한다. 소스와 배포 권한을 가정하지 않는다. |

공식 웹 문서의 일부 도메인은 개발 환경의 네트워크 정책으로 접근이 제한될 수 있다. 접근 가능한 공식 GitHub/GitLab 문서·소스를 우선 사용했고, 직접 검토하지 못한 부분을 실행 검증으로 취급하지 않는다.

## 공통 계산 흐름과 수식

### 구조와 표현

구조에서 원자 번호·좌표·전하·스핀을 읽고 원자 궤도 기저, 적분 또는 수치 격자를 구성한다. 분자 Gaussian 기저에서는 보통

\[
\psi_i(\mathbf r)=\sum_\mu C_{\mu i}\chi_\mu(\mathbf r)
\]

로 궤도를 나타낸다. 겹침 행렬 \(S_{\mu\nu}\), 한 전자 적분, 두 전자 적분이나 density fitting 자료가 계산의 기반이 된다. 주기계에서는 격자와 Bloch 위상, k점 가중치가 추가된다.

PySCF PBC의 FFTDF에서 사용하는 평면파는 전자밀도 fitting의 보조 표현이다. 주 궤도 기저는 Gaussian이므로 순수 평면파 궤도 코드와 cutoff를 직접 대응시키지 않는다.

### SCF

초기 밀도에서 Fock 또는 Kohn–Sham 행렬을 만들고 일반화 고유값 문제를 반복해서 푼다.

\[
FC=SC\epsilon.
\]

닫힌껍질 RHF의 spin-summed 밀도는 \(P_{\mu\nu}=2\sum_i^{occ}C_{\mu i}C_{\nu i}\)이고, 에너지는

\[
E=\frac12\sum_{\mu\nu}P_{\mu\nu}(H_{\mu\nu}+F_{\mu\nu})+E_{nuc}
\]

로 얻는다. DFT에서는 교환·상관 함수형과 수치 적분이 더해지며 같은 RHF 에너지 식으로 대체할 수 없다.

DIIS·감쇠·level shift는 수렴을 돕는 알고리즘이다. SCF 에너지가 항상 감소한다는 보장은 없고, 에너지 변화만 작아도 밀도와 궤도 잔차가 수렴하지 않을 수 있다. 따라서 에너지·ΔE·잔차·밀도 변화를 함께 기록한다.

### 구조 최적화

핵 좌표를 갱신할 때마다 전자구조를 다시 계산해 에너지와 기울기를 얻는다. 바깥 루프는 최적화 단계, 안쪽 루프는 SCF다. 둘 다 실제 물리 시간에 해당하지 않는다. 최적화 종료와 최종 SCF 수렴을 각각 확인한다.

### 여기 상태와 응답

주파수 영역 선형응답 TDDFT는 바닥상태 주변의 응답에서 여기 에너지와 전이 특성을 얻는다. TDA는 응답 방정식의 일부 결합을 생략하는 근사다. 얻은 에너지와 oscillator strength로 흡수 stick spectrum을 만들 수 있지만, 이것만으로 형광 수명·양자수율·내부전환 궤적을 얻지는 못한다.

[실시간 TDDFT와 다원자 에렌페스트](advanced-methods.md)는 각 시간의 전자 상태를 전파한다. [들뜬상태 이완과 내부전환](emission.md)은 별도의 모형으로 형광 수율의 선폭 의존성을 추정한다.

NTO는 전이 성격을 간결한 hole/particle 궤도 쌍으로 표현한다. 구현에 따라 정의가 다를 수 있다. PySCF의 해당 NTO 도구가 사용하는 X 성분 기반 관례를 결과에 남기고, 이를 완전한 실시간 전자 이동으로 표현하지 않는다.

### 저장과 검증

입력, 계산에 사용한 기저 정의, 엔진·라이브러리 버전, 수렴 조건, 최종 상태와 수치 결과를 함께 저장한다. 체크포인트는 표시 재계산의 편의를 위한 자료이며, 버전 독립적인 영구 교환 형식으로 보장하지 않는다.

## 이 프로젝트에서 선택한 구조

Python API와 반복 callback이 있는 PySCF를 첫 엔진으로 사용하면 로그 문자열 해석에 의존하지 않고 실제 계산값을 화면으로 전달할 수 있다. 분자와 주기계를 별도 어댑터로 두면 향후 다른 엔진을 연결해도 공통 작업 기록과 화면을 재사용할 수 있다.

첫 교육용 RHF는 **적분은 PySCF, SCF 선형대수는 자체 NumPy 구현**으로 나눈다. 적분까지 전부 직접 만든 계산 엔진이라는 표현은 쓰지 않는다. 교차 검증은 같은 적분과 조건에서 에너지·밀도·정규직교성을 비교한다.

독립 프로그램 비교에서는 구조·전하·스핀·기저 정의·ECP·함수형 구현·수치 격자·수렴 조건을 가능한 범위에서 일치시킨다. PySCF와 같은 PySCF 직접 호출의 일치는 어댑터 검증이며, 독립 엔진에 의한 물리적 검증과는 다르다.

## v0.3에 적용한 모듈 구성

| 계층 | 현재 연결한 계산 | 앱에서 추가한 책임 |
| --- | --- | --- |
| SCF 기준 상태 | 분자 RHF/UHF·RKS/UKS, 주기계 RKS/KRKS | 실제 반복 수집, 입력·기저·버전 보존, 최종 수렴 확인 |
| 분자 상관 | MP2, CCSD, CCSD(T), CISD, FCI, CASCI, CASSCF, CASCI 기준 strongly contracted NEVPT2 | 닫힌껍질 적용 범위, 동결·활성 공간 기록, CI 크기·메모리 사전 검사, 참조 에너지와 상관 에너지 구분 |
| 전자 응답 | HF-TDA/TDHF, DFT-TDA/TDDFT, singlet EOM-EE-CCSD | 요청한 근의 수렴·잔차와 결과 범위 기록; EOM 전이 세기·NTO를 계산한 것으로 표시하지 않음 |
| 핵 좌표의 응답 | RHF/RKS 해석적 Hessian, 질량 정규화 진동, 선택적 쌍극자 유한 차분 IR | 병진·회전 제거, 정지점·허수 모드 진단, 유효한 경우만 이상 기체 RRHO 열화학 |
| 주기계 결과 분석 | SCF k점 상태의 DOS, 표본 직접·간접 갭, 셀 물성 | 올바른 k점 가중치·스핀 수와 단위, 고대칭 경로와 DOS 표본의 구분 |
| 학습 실험 | 기저·격자·함수형·결합 거리·결합각·k점·FFT·상관 방법 비교 8종 | 바꾸는 조건과 전체 입력 고정, 순서·수렴·버전 비교, 실패 구간 보존 |

추가 계산은 기존 단일 작업 큐와 독립 프로세스를 이용한다. 다른 방법의 수렴 조건을 하나의 SCF 플래그로 대체하지 않으며, 상관 계산의 성공 여부와 참조 SCF의 성공 여부를 구분한다. 상관 방법의 결과와 함께 표시하는 오비탈·전자밀도·원자 전하·쌍극자는 현재 **RHF 참조 자료**다. 이 경계는 결과·내보내기·화면에 남긴다.

활성 공간은 현재 비활성 핵심 궤도 다음의 연속된 정준 RHF 궤도로 초기화한다. 화학적 궤도 선택, 상태 평균과 root 추적을 자동화한 다중참조 워크플로는 아직 아니다. NEVPT2는 CASCI 참조를 사용하며 CASSCF 최적화를 포함했다고 표현하지 않는다. 자세한 입력 제한은 [방법론 안내](methods.md)에 정리했다.

## 다음 외부 엔진·물리 모델을 정하기 위한 기준

현재 평면파 연결은 사용자가 구성한 PWscf의 PBE 바닥상태 경로를 대상으로 한다. xTB, GW/BSE와 비단열 동역학의 후속 범위는 대상 물성·시스템 크기·정확도 목표·설치 가능 환경을 바탕으로 정한다.

- **독립 분자 검증:** Psi4 등에서 동일한 기저 정의·핵심 전자 처리·계산 조건을 맞출 수 있는 작은 기준 문제를 선택한다.
- **재료 엔진:** Quantum ESPRESSO·GPAW·CP2K 등의 표현과 가상퍼텐셜, k점·격자 수렴을 별도로 검증한다. 서로 다른 Gaussian·평면파·PAW 결과를 같은 입력의 차이로 취급하지 않는다.
- **빠른 구조 준비:** xTB의 파라미터와 원소·전하·스핀 지원 범위, 별도 설치·라이선스를 확인한 뒤 명시적인 근사 단계로 연결한다.
- **실제 S₁→S₀ 동역학:** 목표 현상에 필요한 상태 간 결합, 핵 운동, 초기조건·앙상블과 전이 알고리즘을 정한다. 정적 여기 에너지나 모드 애니메이션만으로 수명·전이 궤적을 만들지 않는다.

실제 Windows WSL2 설치 검증, 외부 공개·상용 배포 조건, 다중 사용자·HPC 운영도 현재 Linux의 계산 검증과 별도 결정 사항이다.

## 추가 공식 근거

- [PySCF SCF callback 구현](https://github.com/pyscf/pyscf/blob/master/pyscf/scf/hf.py)
- [PySCF TDHF/TDDFT 구현과 NTO](https://github.com/pyscf/pyscf/blob/master/pyscf/tdscf/rhf.py)
- [PySCF 상관 계산 모듈](https://github.com/pyscf/pyscf/tree/master/pyscf/cc)
- [PySCF 활성 공간 모듈](https://github.com/pyscf/pyscf/tree/master/pyscf/mcscf)
- [PySCF NEVPT2 구현](https://github.com/pyscf/pyscf/blob/master/pyscf/mrpt/nevpt2.py)
- [PySCF 조화 진동·열화학 구현](https://github.com/pyscf/pyscf/blob/master/pyscf/hessian/thermo.py)
- [PySCF 주기계 밴드 예제](https://github.com/pyscf/pyscf/blob/master/examples/pbc/09-band_ase.py)
- [Basis Set Exchange API와 데이터](https://github.com/MolSSI-BSE/basis_set_exchange)
- [geomeTRIC 구조 최적화](https://github.com/leeping/geomeTRIC)
- [3Dmol.js 구조·단위격자·등가면 API](https://github.com/3dmol/3Dmol.js)

구체적인 실행 결과와 시간·메모리 수치는 [검증 기록](validation.md)에 기록한다. 실행하지 않은 비교는 이 문서의 기능 조사만으로 통과 처리하지 않는다.
