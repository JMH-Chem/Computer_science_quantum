"""Small reproducible educational examples, not production convergence recommendations."""
from .models import JobSpec


def _atom(symbol, *position):
    return {"symbol": symbol, "position": position}


DIAMOND_GUIDANCE = (
    "다이아몬드는 간접갭 물질입니다. 성긴 k점 격자에서는 Γ–X 사이의 전도대 최저점을 놓칠 수 있습니다. "
    "고대칭 경로를 포함해 보고, 기저·SCF k점·FFT 격자·경로 점 수도 각각 확인하세요."
)


def diamond_geometry():
    a = 3.5668
    return {
        "atoms": [_atom("C", 0, 0, 0), _atom("C", a / 4, a / 4, a / 4)],
        "lattice": [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]],
    }


def examples():
    butane = [
        _atom("C", -1.8976, -0.2598, -0.2848),
        _atom("C", -0.6059, 0.4581, 0.0722),
        _atom("C", 0.6059, -0.4581, -0.0861),
        _atom("C", 1.8976, 0.2598, 0.2709),
        _atom("H", -2.0559, -1.1279, 0.3631),
        _atom("H", -1.8806, -0.6046, -1.3237),
        _atom("H", -2.7515, 0.4141, -0.1645),
        _atom("H", -0.6683, 0.8181, 1.1058),
        _atom("H", -0.4939, 1.3384, -0.5715),
        _atom("H", 0.4939, -1.3384, 0.5575),
        _atom("H", 0.6683, -0.8181, -1.1197),
        _atom("H", 2.0559, 1.1279, -0.3770),
        _atom("H", 1.8806, 0.6046, 1.3097),
        _atom("H", 2.7515, -0.4141, 0.1506),
    ]
    si, fe = 5.44, 2.866
    water = [_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)]
    lih = [_atom("Li", 0, 0, 0), _atom("H", 0, 0, 1.6)]
    entries = [
        ("h2", "H₂ · 첫 SCF 계산", "HF/STO-3G의 에너지 수렴과 결합 오비탈을 살펴봅니다.",
         dict(atoms=[_atom("H", 0, 0, 0), _atom("H", 0, 0, .74)])),
        ("water", "H₂O · DFT와 전자밀도", "PBE/def2-SVP. 빠른 예제이며 기저·격자 수렴 검사가 별도로 필요합니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              method="DFT", basis="def2-svp")),
        ("formaldehyde", "포름알데히드 · 흡수와 여기", "TDA/PBE0/def2-SVP. S₁이 항상 가장 강한 흡수선은 아닙니다.",
         dict(atoms=[_atom("C", 0, 0, 0), _atom("O", 0, 0, 1.21), _atom("H", 0, .94, -.59), _atom("H", 0, -.94, -.59)],
              method="DFT", functional="PBE0", task="tda", basis="def2-svp", nstates=4)),
        ("diamond", "다이아몬드 · 결정과 밴드", "PBE/GTH-SZV/GTH-PBE, Γ점·작은 FFT 격자의 빠른 학습 예제입니다.",
         dict(domain="crystal", task="bands", **diamond_geometry(), method="DFT", basis="gth-szv")),
        ("rhf", "직접 푸는 RHF · 행렬의 의미", "적분은 PySCF, 직교화·Fock 행렬·SCF 반복은 자체 NumPy 구현입니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              task="educational_rhf")),
        ("water_mp2", "H₂O · 전자 상관 MP2", "RHF 기준 에너지와 2차 섭동 상관 에너지를 구분합니다. STO-3G 학습용입니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              method="MP2", basis="sto-3g", threads=1)),
        ("hydrogen_ccsd", "H₂ · CCSD와 상관 에너지", "작은 2전자 계의 CCSD 계산입니다. 저장한 오비탈·밀도는 RHF 기준입니다.",
         dict(atoms=[_atom("H", 0, 0, 0), _atom("H", 0, 0, .74)], method="CCSD", threads=1)),
        ("hydrogen_casscf", "H₂ · CASSCF(2,2)", "2전자·2활성 궤도 계산. 활성 공간 선택에 따라 근사와 비용이 달라집니다.",
         dict(atoms=[_atom("H", 0, 0, 0), _atom("H", 0, 0, 1.5)], method="CASSCF", threads=1)),
        ("water_nevpt2", "H₂O · CASCI 기준 NEVPT2", "정준 RHF의 연속된 2전자·2궤도 공간 위 동적 상관. 이 공간이 연구에 충분하다고 인증하지 않습니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              method="NEVPT2", threads=1)),
        ("water_eom", "H₂O · EOM-EE-CCSD", "CCSD 바닥상태 위 singlet 여기 에너지 3개. 전이 세기와 NTO는 계산하지 않습니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              method="CCSD", task="eomccsd", nstates=3, threads=1)),
        ("water_vibrations", "H₂O · 조화 진동과 IR", "HF/STO-3G의 Hessian과 유한차분 IR. 정지점이 아니면 열화학 값을 제공하지 않습니다. 먼저 최적화할 수 있습니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              task="frequencies", ir_intensities=True, threads=1)),
        ("formaldehyde_tdhf", "포름알데히드 · TDHF", "닫힌껍질 HF의 singlet 선형응답. 여기 에너지는 광학 전이이며 궤도 에너지 간격과 구분합니다.",
         dict(atoms=[_atom("C", 0, 0, 0), _atom("O", 0, 0, 1.21), _atom("H", 0, .94, -.59), _atom("H", 0, -.94, -.59)],
              task="tdhf", basis="sto-3g", nstates=3, threads=1)),
        ("water_solvent", "H₂O · 물 용매와 D3(BJ)", "기체의 물 예제와 같은 구조에서 물의 연속 용매와 D3(BJ)를 선택합니다.",
         dict(atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              method="DFT", basis="def2-svp", solvent="water", dispersion="d3bj", threads=1)),
        ("ammonia_transition_state", "NH₃ · 우산 반전 전이상태", "평면에 가까운 구조로 전이상태를 찾은 뒤 양방향 IRC를 계산합니다.",
         dict(atoms=[_atom("N", 0, 0, .04), _atom("H", 1, 0, 0),
                     _atom("H", -.5, .8660254037844386, 0), _atom("H", -.5, -.8660254037844386, 0)],
              task="transition_state", threads=1)),
        ("butane_pes", "뷰테인 · 회전 장벽", "중앙 C–C 결합을 30°씩 돌려 각 점의 구조를 완화하고 anti와 gauche 사이의 장벽을 읽습니다.",
         dict(task="pes_scan", atoms=butane, threads=1, pes_scan=dict(coordinate="dihedral",
              atom_indices=[1, 2, 3, 4], targets=list(range(-180, 181, 30))))),
        ("ammonia_tst", "NH₃ · 온도별 우산 반전 속도", "평면 전이상태에서 양쪽 최소점을 확인하고 기체상 단분자 Eyring 속도를 구합니다.",
         dict(task="irc", threads=1, tst_temperatures_kelvin=[200, 298.15, 400],
              atoms=[_atom("N", -.000002156, -.000003734, .009969974),
                     _atom("H", 1.005477374, .000006254, .010007247),
                     _atom("H", -.502733271, .870772076, .010007247),
                     _atom("H", -.502741947, -.870774595, .010015531)])),
        ("water_solvent_optimize", "H₂O · 용액에서 구조 최적화", "PBE/def2-SVP, 물 ddCOSMO와 D3(BJ)를 포함한 에너지와 기울기로 물 분자의 구조를 최적화합니다.",
         dict(task="optimize", atoms=[_atom("O", 0, 0, 0), _atom("H", 0, -.757, .587), _atom("H", 0, .757, .587)],
              method="DFT", basis="def2-svp", solvent="water", dispersion="d3bj", conv_tol=1e-10, threads=1)),
        ("co2_raman", "CO₂ · IR과 Raman 선택 규칙", "선형 CO₂의 대칭 신축과 비대칭 신축에서 IR 세기와 Raman 활성도가 어떻게 달라지는지 비교합니다.",
         dict(task="frequencies", atoms=[_atom("O", 0, 0, -1.18792596268649), _atom("C", 0, 0, 0),
                                         _atom("O", 0, 0, 1.18792596268649)],
              ir_intensities=True, raman_activities=True, threads=1)),
        ("silicon_phonons", "Si · Γ점 포논", "다이아몬드형 Si의 원자를 양쪽으로 변위시켜 Γ점의 음향·광학 진동수를 계산합니다. Si.UPF가 필요합니다.",
         dict(task="phonons", domain="crystal", crystal_engine="espresso", method="DFT", threads=1,
              atoms=[_atom("Si", 0, 0, 0), _atom("Si", si/4, si/4, si/4)],
              lattice=[[0, si/2, si/2], [si/2, 0, si/2], [si/2, si/2, 0]], kmesh=[4, 4, 4],
              qe_ecutwfc_ry=40, qe_ecutrho_ry=160, conv_tol=1e-10, phonon_displacement_angstrom=.01)),
        ("iron_magnetic", "bcc Fe · 공선 스핀 자성", "원시격자에 철 한 원자를 두고 스핀을 분극시켜 자기일관적인 셀 자기모멘트를 구합니다. Fe.UPF가 필요합니다.",
         dict(task="single_point", domain="crystal", crystal_engine="espresso", method="DFT", threads=1,
              atoms=[_atom("Fe", 0, 0, 0)], lattice=[[-fe/2, fe/2, fe/2], [fe/2, -fe/2, fe/2], [fe/2, fe/2, -fe/2]],
              kmesh=[6, 6, 6], qe_ecutwfc_ry=60, qe_ecutrho_ry=240, qe_smearing_ev=.2,
              qe_starting_magnetizations=[.3], conv_tol=1e-10)),
        ("water_gw", "물 · G₀W₀와 BSE", "준입자 간격과 전자·정공 쌍의 단일항 여기 에너지를 비교합니다.",
         dict(task="analysis", method="DFT", functional="PBE0", basis="6-31g", threads=1,
              atoms=water, analysis=dict(kind="gw_bse"))),
        ("water_dmrg", "물 · DMRG 활성 공간", "별도 block2 설치가 필요합니다. 전자 4개, 궤도 4개의 활성 공간을 씁니다.",
         dict(task="analysis", atoms=water, threads=1, analysis=dict(kind="dmrg"))),
        ("h2_realtime", "H₂ · 실시간 전자 응답", "분자 축을 따라 짧은 충격을 준 뒤 쌍극자의 실제 시간 변화를 계산합니다.",
         dict(task="analysis", method="DFT", functional="PBE", grid_level=1, threads=1,
              atoms=[_atom("H", 0, 0, 0), _atom("H", 0, 0, .74)], analysis=dict(kind="real_time"))),
        ("h3plus_motion", "H₃⁺ · 비단열 핵 운동", "비대칭 수소 분자 이온의 세 원자와 들뜬 전자 상태를 동시에 전파합니다.",
         dict(task="analysis", charge=1, threads=1, atoms=[_atom("H", 0, 0, 0), _atom("H", .94, 0, 0),
              _atom("H", .27, .84, 0)], analysis=dict(kind="ehrenfest"))),
        ("water_counterpoise", "물 이합체 · BSSE 보정", "S22 물 이합체의 좌표를 고정하고 HF/6-31G에서 두 물 분자가 상대의 기저를 빌리는 효과를 계산합니다.",
         dict(task="analysis", basis="6-31g", threads=1, analysis=dict(kind="counterpoise", fragment_a=[1, 2, 3]),
              atoms=[_atom("O", -1.551007, -.114520, 0), _atom("H", -1.934259, .762503, 0),
                     _atom("H", -.599677, .040712, 0), _atom("O", 1.350625, .111469, 0),
                     _atom("H", 1.680398, -.373741, -.758561), _atom("H", 1.680398, -.373741, .758561)])),
        ("water_convergence", "물 · 쌍극자 수렴 검사", "같은 구조에서 기저를 바꿔 쌍극자 벡터의 변화량이 0.01 D 이하인지 확인합니다.",
         dict(task="analysis", threads=1, atoms=water, analysis=dict(kind="convergence", axis="basis",
              observable="dipole", tolerance=.01, values=["sto-3g", "6-31g", "6-31g*"]))),
        ("water_nmr", "물 · NMR 자기 차폐", "GIAO 차폐 텐서에서 등방 평균을 구하고 두 수소의 값이 같은지 확인합니다.",
         dict(task="analysis", basis="6-31g", threads=1, atoms=water, analysis=dict(kind="nmr"))),
        ("h2_stability", "늘인 H₂ · SCF 안정성", "2 Å에서 제한 HF 해가 스핀 대칭 변화에 안정한지 확인합니다.",
         dict(task="analysis", threads=1, atoms=[_atom("H", 0, 0, 0), _atom("H", 0, 0, 2)],
              analysis=dict(kind="stability"))),
        ("oh_radical", "OH 라디칼 · 열린껍질 진동", "UHF로 이중항 OH의 진동과 스핀 오염을 확인합니다.",
         dict(task="frequencies", threads=1, spin=1, restricted=False, ir_intensities=True,
              atoms=[_atom("O", 0, 0, 0), _atom("H", 0, 0, 1.01390744835809)])),
        ("lih_emission", "LiH · 흡수와 방출", "바닥상태와 첫 들뜬상태의 최적 구조에서 수직 전이 에너지와 진동 구조를 비교합니다.",
         dict(task="emission", threads=1, atoms=lih, basis="6-31g", emission=dict(state=1, vibronic=True))),
        ("lih_wavepacket", "LiH · 두 상태 파동묶음 이동", "두 singlet Σ⁺ 상태의 1차원 FCI 모형에서 핵 파동묶음과 전자상태 점유 변화를 추적합니다.",
         dict(task="emission", threads=1, atoms=lih, emission=dict(state=1, vibronic=False, wavepacket=True))),
        ("ammonia_neb", "암모니아 · 반응 경로 탐색", "우산 반전 전후의 구조를 고정하고 내부 경로와 최고점을 찾습니다.",
         dict(task="analysis", threads=1, atoms=[_atom("N", 0, 0, .38), _atom("H", .941, 0, 0),
             _atom("H", -.4705, .81493, 0), _atom("H", -.4705, -.81493, 0)],
              analysis=dict(kind="neb", product=[[0, 0, -.38], [.941, 0, 0], [-.4705, .81493, 0], [-.4705, -.81493, 0]]))),
        ("silicon_dispersion", "Si · 포논 분산과 상태밀도", "2³ 초격자의 힘 상수로 Γ점 밖의 진동을 계산합니다. Si.UPF와 긴 실행 시간이 필요합니다.",
         dict(task="phonons", domain="crystal", crystal_engine="espresso", method="DFT", threads=1,
              atoms=[_atom("Si", 0, 0, 0), _atom("Si", si/4, si/4, si/4)],
              lattice=[[0, si/2, si/2], [si/2, 0, si/2], [si/2, si/2, 0]], kmesh=[4, 4, 4],
              qe_ecutwfc_ry=40, qe_ecutrho_ry=160, conv_tol=1e-10, phonon_displacement_angstrom=.01, phonon_supercell=2)),
    ]
    return [{"id": key, "title": title, "description": description,
             "spec": JobSpec(name=title, **spec).model_dump(mode="json")}
            for key, title, description, spec in entries]
