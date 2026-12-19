"""Portable reports and numeric tables from retained results, without recomputation."""
from __future__ import annotations

import csv
import hashlib
import html
import io
import json
import math
import zipfile

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import HTMLResponse, Response

from .pes_options import last_pes_geometry
from .storage import TERMINAL, dumps, now

router = APIRouter(prefix="/jobs", tags=["reports"])
BUNDLE_LIMIT = 256 * 1024 * 1024


def numeric_table(result: dict, kind: str) -> tuple[list[str], list[list]]:
    """Column names carry physical units; missing observations stay empty."""
    if kind == "excitations":
        columns = ["state", "energy_ev", "oscillator_strength", "converged"]
        rows = [[state.get(key) for key in columns] for state in result.get("excitations", [])]
    elif kind == "eom":
        columns = ["state", "energy_ev", "converged", "residual_norm"]
        rows = [[state.get(key) for key in columns] for state in (result.get("eom") or {}).get("states", [])]
    elif kind == "bands":
        data = result.get("bands") or {}
        columns = ["path_index", "distance_angstrom_inverse", "band_index", "energy_ev_relative_to_sampled_vbm", "break_before", "reference_energy_hartree"]
        rows = [[i, distance, j, energy, i in data.get("break_indices", []), data.get("reference_energy_hartree")]
                for i, (distance, energies) in enumerate(zip(data.get("distance", []), data.get("energies_ev", []), strict=True))
                for j, energy in enumerate(energies)]
    elif kind == "dos":
        data = result.get("sampled_dos") or {}
        columns = ["energy_ev_relative_to_scf_vbm", "density_states_per_ev_cell", "occupied_density_electrons_per_ev_cell", "reference_energy_hartree"]
        rows = [[e, d, occupied, data.get("reference_energy_hartree")]
                for e, d, occupied in zip(data.get("energy_ev", []), data.get("density_states_per_ev", []),
                                          data.get("occupied_density_states_per_ev", []), strict=True)]
    elif kind == "frequencies":
        columns = ["mode_index", "frequency_cm1", "reduced_mass_amu", "ir_intensity_km_mol", "imaginary"]
        vibrations = result.get("vibrations") or {}
        rows = [[mode.get("index"), *(mode.get(key) for key in columns[1:])] for mode in vibrations.get("modes", [])]
        raman = vibrations.get("raman") or {}
        if raman.get("requested"):
            columns.append("raman_activity_a4_amu")
            for row, mode in zip(rows, vibrations.get("modes", []), strict=True):
                row.append(mode.get("raman_activity_a4_amu") if raman.get("computed") else None)
    elif kind == "polarizability":
        response = (result.get("vibrations") or {}).get("raman") or {}
        tensor = response.get("static_polarizability_au")
        columns = ["dipole_axis", "field_x_alpha_au", "field_y_alpha_au", "field_z_alpha_au"]
        rows = [[axis, *row] for axis, row in zip("xyz", tensor, strict=True)] if tensor else []
    elif kind == "pes_scan":
        scan = result.get("pes_scan") or {}
        columns = ["point_number", "coordinate", "atom_indices_one_based", "unit", "target", "actual",
                   "converged", "energy_hartree", "relative_energy_kcal_mol", "gradient_evaluations", "warning"]
        atoms = " ".join(map(str, scan.get("atom_indices", [])))
        rows = [[i, scan.get("coordinate"), atoms, scan.get("unit"), point.get("target"), point.get("actual"),
                 point.get("converged"), point.get("energy_hartree") if point.get("converged") else None,
                 point.get("relative_energy_kcal_mol") if point.get("converged") else None,
                 point.get("gradient_evaluations"), point.get("warning")]
                for i, point in enumerate(scan.get("points", []), 1)]
    elif kind == "tst":
        data = (result.get("reaction") or {}).get("tst") or {}
        columns = ["temperature_kelvin", "origin", "activation_gibbs_kj_mol", "reaction_gibbs_kj_mol",
                   "rate_s_inverse", "log_rate_s_inverse", "endpoint_gibbs_hartree", "ts_gibbs_hartree"]
        if data.get("wigner"):
            columns.extend(["wigner_factor", "wigner_rate_s_inverse", "wigner_log_rate_s_inverse", "wigner_below_crossover"])
        rows = [[row.get(key) for key in columns] for row in data.get("rows", [])] if data.get("computed") else []
    elif kind == "phonons":
        data = {} if result.get("converged") is False else (result.get("phonons") or {})
        columns = ["spectrum", "frequency_rank", "signed_frequency_cm-1"]
        rows = [[name, rank, frequency] for name, key in (
            ("raw_symmetrized", "raw_frequencies_cm1"), ("acoustic_sum_rule", "frequencies_cm1")
        ) for rank, frequency in enumerate(data.get(key, []), 1)]
    elif kind == "magnetism":
        data = result.get("magnetism") or {}
        columns = ["nspin", "total_magnetization_mu_b", "absolute_magnetization_mu_b", "magnetization_mu_b_per_atom"]
        rows = [[data.get(key) for key in columns]] if (
            result.get("scf_converged") and any(data.get(key) is not None for key in columns[1:])
        ) else []
    elif kind == "dipole":
        vector = result.get("dipole_debye")
        columns = ["dipole_x_debye", "dipole_y_debye", "dipole_z_debye", "magnitude_debye", "density_reference"]
        rows = []
        if (isinstance(vector, list) and len(vector) == 3
                and all(type(x) in (int, float) and math.isfinite(x) for x in vector)):
            rows.append([*vector, math.hypot(*vector), result.get("dipole_reference")])
    elif kind == "charges":
        data = result.get("properties") or {}
        columns = ["atom_index", "element", "mulliken_charge_e", "lowdin_charge_e", "density_reference"]
        rows = [[i, atom["symbol"], m, low, data.get("reference_model")]
                for i, (atom, m, low) in enumerate(zip(result.get("atoms", []), data.get("mulliken_charges", []),
                                                       data.get("lowdin_charges", []), strict=True))] if data else []
    elif kind == "optimization":
        columns = ["step", "energy_hartree", "scf_converged"]
        steps = result.get("optimization", [])
        for key in ("polarization_energy_hartree", "energy_before_dispersion_hartree", "dispersion_energy_hartree"):
            if any(key in step for step in steps):
                columns.append(key)
        rows = [[step.get(key) for key in columns] for step in steps]
    elif kind == "correlation":
        data = result.get("correlation") or {}
        columns = ["method", "reference_energy_hartree", "total_energy_hartree", "correlation_energy_hartree", "converged"]
        rows = [[data.get(key) for key in columns]] if data else []
    else:
        raise ValueError("지원 데이터: excitations, eom, bands, dos, frequencies, polarizability, "
                         "charges, dipole, optimization, correlation, pes_scan, tst, phonons, magnetism")
    if not rows:
        raise ValueError("이 작업에는 요청한 계산 데이터가 없습니다.")
    return columns, rows


def _csv(columns, rows) -> str:
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(columns)
    writer.writerows(rows)
    return out.getvalue()


def _escape(value) -> str:
    return html.escape(str(value), quote=True)


def _table(columns, rows) -> str:
    return "<table><thead><tr>" + "".join(f"<th>{_escape(c)}</th>" for c in columns) + "</tr></thead><tbody>" + "".join(
        "<tr>" + "".join(f"<td>{_escape('—' if v is None else v)}</td>" for v in row) + "</tr>" for row in rows
    ) + "</tbody></table>"


def _scf_plot(events, label="저장된 SCF 에너지 이력") -> str:
    values = [event["data"].get("energy_hartree") for event in events if event["type"] == "scf_iteration"]
    values = [v for v in values if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)]
    if not values:
        return "<p>저장된 SCF 반복 값이 없습니다.</p>"
    low, high = min(values), max(values)
    span = max(high - low, 1e-12)
    points = " ".join(f"{50 + 700*i/max(len(values)-1,1):.3f},{180-140*(v-low)/span:.3f}" for i, v in enumerate(values))
    return (f'<svg role="img" aria-label="{_escape(label)}" viewBox="0 0 800 215">'
            f'<path d="M50 30 V180 H760" stroke="#899" fill="none"/>'
            f'<polyline points="{points}" fill="none" stroke="#087e75" stroke-width="2"/>'
            f'<text x="50" y="22">{high:.9f} Eh</text><text x="50" y="205">{low:.9f} Eh · 기록 순서 (시간 아님)</text></svg>')


def _is_espresso(spec, result) -> bool:
    engine = result.get("engine")
    return spec.get("crystal_engine") == "espresso" or (
        isinstance(engine, dict) and str(engine.get("name", "")).startswith("Quantum ESPRESSO")
    )


def _details(title, data, fields) -> list[str]:
    return [f"<h2>{_escape(title)}</h2>", _table(["항목", "값"], [[label, data.get(key)] for label, key in fields])]


def _geometry(title, geometry) -> list[str]:
    sections = [f"<h2>{_escape(title)} / Å</h2>", _table(["원소", "x", "y", "z"], [
        [atom["symbol"], *atom["position"]] for atom in geometry.get("atoms") or []
    ])]
    if geometry.get("lattice"):
        sections += ["<h3>격자 벡터 / Å</h3>", _table(["벡터", "x", "y", "z"], [
            [label, *vector] for label, vector in zip("abc", geometry["lattice"], strict=True)
        ])]
    return sections


def _qe_sections(result) -> list[str]:
    provenance = result.get("provenance") or {}
    sections = _details("Quantum ESPRESSO 실행 조건", provenance, [
        ("파동함수 컷오프 / Ry", "ecutwfc_ry"), ("전하밀도 컷오프 / Ry", "ecutrho_ry"),
        ("k점 격자", "kmesh"), ("k점 이동", "kpoint_offset"), ("점유 방식", "occupations"),
        ("Gaussian 스미어링 폭 / eV", "smearing_ev"), ("SCF 기준 / Ry", "conv_thr_ry"),
        ("최대 SCF 반복", "electron_maxstep"), ("주기 경계", "boundary"), ("실행 파일 SHA-256", "executable_sha256"),
    ])
    pseudos = provenance.get("pseudopotentials") or {}
    if pseudos:
        sections += ["<h3>사용한 UPF 가상퍼텐셜</h3>", _table(["입력 원소", "UPF 원소", "원자당 가전자 수", "파일", "SHA-256"], [
            [symbol, item.get("element"), item.get("z_valence"), item.get("file"), item.get("sha256")]
            for symbol, item in pseudos.items()
        ])]
    sections.append("<p>재실행하려면 동일한 PWscf 버전과 사용한 원소별 PBE UPF 파일을 준비하세요. 보관 묶음에는 UPF 본문을 포함하지 않습니다.</p>")
    if result.get("fermi_energy_ev") is not None or result.get("electron_count") is not None:
        sections += _details("전자 구조 요약", result, [
            ("가전자 수", "electron_count"), ("페르미 에너지 / eV", "fermi_energy_ev"),
        ])
    if result.get("cell_optimization_converged") is not None:
        sections += _details("격자 최적화", result, [("격자 최적화 수렴", "cell_optimization_converged")])
    if result.get("forces_ev_angstrom"):
        sections += ["<h2>원자에 작용하는 힘 / eV·Å⁻¹</h2>", _table(["원자", "Fx", "Fy", "Fz"], [
            [i, *force] for i, force in enumerate(result["forces_ev_angstrom"], 1)
        ])]
    stress = result.get("stress_ev_angstrom3") or []
    if len(stress) == 6:
        sections += ["<h2>응력 / eV·Å⁻³</h2><p>Voigt 성분 순서이며 양수는 인장 응력입니다.</p>",
                     _table(["xx", "yy", "zz", "yz", "xz", "xy"], [stress])]
    return sections


def _dynamics_sections(dynamics) -> list[str]:
    frames = dynamics.get("frames") or []
    sections = _details("고정 셀 Born–Oppenheimer 동역학", dynamics, [
        ("시간 간격 / fs", "timestep_fs"), ("요청 단계", "requested_steps"), ("완료 단계", "completed_steps"),
    ])
    sections.append("<p>프레임별 전자 에너지는 해당 구조에서 수행한 SCF 관측값입니다. 화면에서 선택한 프레임과 별개로 보고서와 기본 구조 내보내기는 마지막 SCF 평가 구조를 사용합니다.</p>")
    if frames:
        sections.append(_table(["프레임", "시뮬레이션 시간 / fs", "구조 구분", "전자 에너지 / Eh"], [
            [frame.get("step"), frame.get("time_fs"),
             "SCF 평가" if frame.get("energy_hartree") is not None else "전자 에너지 기록 없음", frame.get("energy_hartree")]
            for frame in frames
        ]))
        if frames[-1].get("energy_hartree") is None and frames[-1].get("atoms"):
            terminal = frames[-1]
            sections += _geometry("마지막 적분 구조", terminal)
            sections.append(f"<p>프레임 {_escape(terminal.get('step'))} · {_escape(terminal.get('time_fs'))} fs. 이 구조에는 새 SCF 전자 에너지가 없습니다.</p>")
    return sections


def _molecular_correction_sections(result) -> list[str]:
    sections = []
    solvation, dispersion = result.get("solvation"), result.get("dispersion")
    if solvation:
        sections += _details("암시적 용매", solvation, [
            ("모델", "model"), ("용매", "solvent"), ("유전율", "dielectric_constant"),
            ("용매 편극 에너지 / Eh", "polarization_energy_hartree"), ("평형 용매화", "equilibrium_solvation"),
            ("공동 반지름 정의", "cavity_radii"), ("Lebedev 각 격자 차수", "angular_grid_lebedev_order"),
            ("구면 조화 함수 최대 차수", "maximum_spherical_harmonic_degree"), ("정규화 η", "regularization_eta"),
            ("구현", "implementation"), ("용매 자료 출처", "solvent_parameter_source"), ("참고 DOI", "reference_doi"),
        ])
        sections.append("<p>편극 에너지는 자기일관적인 용액 전자밀도에서 평가한 항입니다. 용매화 자유에너지를 구하려면 별도의 항과 기준 상태를 사용해야 합니다.</p>")
    if dispersion:
        sections += _details("분산 보정", dispersion, [
            ("모델", "model"), ("함수형", "functional"), ("분산 보정 전 에너지 / Eh", "energy_before_dispersion_hartree"),
            ("분산 에너지 / Eh", "energy_hartree"), ("분산 보정 포함 전자 에너지 / Eh", "total_energy_hartree"),
            ("3체 ATM 항", "atm"), ("구현", "implementation"), ("라이브러리 버전", "library_version"),
            ("참고 DOI", "reference_doi"),
        ])
        if solvation:
            sections.append("<p>분산 보정 전 에너지에 ddCOSMO 편극 항이 이미 포함됩니다.</p>")
    return sections


def _reaction_sections(reaction, optimization, task) -> list[str]:
    title = "IRC 시작 구조 진단" if task == "irc" else "전이상태 후보 진단"
    diagnostics = [("최대 기울기 / Eh·bohr⁻¹", "gradient_max_hartree_per_bohr"),
                   ("정지점 판정 기준 / Eh·bohr⁻¹", "stationarity_threshold_hartree_per_bohr"),
                   ("허수 모드 수", "imaginary_mode_count")]
    fields = [("정지점", "stationary"), ("일차 안장점", "first_order_saddle"), *diagnostics]
    if task == "transition_state":
        fields.append(("최적화 수렴", "optimizer_converged"))
    sections = _details(title, reaction, fields)
    if reaction.get("frequencies_cm1"):
        sections += ["<h3>투영 조화 진동수 · 음수는 허수 모드</h3>", _table(["모드", "진동수 / cm⁻¹"],
                     list(enumerate(reaction["frequencies_cm1"], 1)))]
    sections.append("<p>단계는 퍼텐셜 에너지 면에서의 계산 순서입니다. 각 구조의 원자 좌표 전체는 job.json에 보존됩니다.</p>")
    columns = ["단계", "전자 에너지 / Eh", "시작 대비 상대 에너지 / Eh", "기울기 노름 / Eh·bohr⁻¹"]
    keys = ["step", "energy_hartree", "relative_energy_hartree", "gradient_norm"]
    if task == "transition_state" and optimization:
        sections += ["<h3>전이상태 최적화 단계</h3>", _table(columns, [[step.get(key) for key in keys] for step in optimization])]
    for path in reaction.get("paths") or []:
        direction = path.get("direction")
        sections += _details(f"IRC {direction}", path, [("경로 수렴", "converged"), ("진단", "warning")])
        if path.get("points"):
            sections.append(_table(columns, [[point.get(key) for key in keys] for point in path["points"]]))
        endpoint = path.get("endpoint")
        if endpoint:
            sections += _details(f"IRC {direction} 끝점 진단", endpoint, [
                ("전자 에너지 / Eh", "energy_hartree"), ("국소 최소점", "minimum"), *diagnostics,
            ])
            if endpoint.get("atoms"):
                sections += _geometry(f"IRC {direction} 끝점 구조", endpoint)
    return sections


def _response_sections(result) -> list[str]:
    sections = []
    scan = result.get("pes_scan") or {}
    if scan:
        sections += _details("제약 최적화와 퍼텐셜 에너지 스캔", scan, [
            ("내부 좌표", "coordinate"), ("원자 번호 (1부터)", "atom_indices"), ("좌표 단위", "unit"),
            ("요청한 목표값", "targets"), ("표본 에너지 범위 / kcal·mol⁻¹", "sampled_span_kcal_mol"),
        ])
        sections.append("<p>상대 에너지의 기준은 수렴한 표본 중 가장 낮은 에너지입니다. 각 지점의 구조는 job.json의 result.pes_scan.points에 보존됩니다.</p>")
        if scan.get("closure_error_kcal_mol") is not None:
            sections += _details("이면각 한 회전의 양 끝점 비교", scan, [
                ("에너지와 구조의 주기 연결", "closed_periodic"), ("에너지 차이 / kcal·mol⁻¹", "closure_error_kcal_mol"),
                ("원자 정렬 RMSD / Å", "closure_rmsd_angstrom"), ("허용 RMSD / Å", "closure_rmsd_tolerance_angstrom"),
            ])
        if scan.get("barriers"):
            sections += ["<h3>인접 표본 극값에서 추정한 전자 에너지 장벽</h3>",
                         _table(["극소 지점 번호", "극대 지점 번호", "장벽 / kcal·mol⁻¹"], [
                             [b["minimum_index"] + 1, b["maximum_index"] + 1, b["height_kcal_mol"]]
                             for b in scan["barriers"]
                         ])]
    tst = (result.get("reaction") or {}).get("tst") or {}
    if tst:
        sections += _details("기체상 단분자 전이상태이론 (TST)", tst, [
            ("속도 계산 완료", "computed"), ("온도 / K", "temperatures_kelvin"), ("압력 / Pa", "pressure_pa"),
            ("열화학 모형", "model"), ("qRRHO 기준 / cm⁻¹", "qrrho_cutoff_cm1"),
            ("Wigner 보정", "wigner"), ("교차 온도 / K", "wigner_crossover_kelvin"),
            ("투과 계수 κ", "transmission_coefficient"), ("추가 경로 축퇴도", "additional_path_degeneracy"),
            ("제외한 반응좌표 진동수 / cm⁻¹", "excluded_imaginary_frequency_cm1"),
        ])
        sections.append("<p>origin은 출발한 IRC 끝점입니다. 각 방향의 ΔG‡는 전이상태와 해당 끝점의 RRHO 자유에너지 차이입니다. 로그 속도는 ln(k / s⁻¹)입니다.</p>")
        if tst.get("reason"):
            sections.append(f'<p class="warning">{_escape(tst["reason"])}</p>')
    raman = (result.get("vibrations") or {}).get("raman") or {}
    if raman.get("requested"):
        sections += _details("비공명 라만 활동도와 정적 분극률", raman, [
            ("활동도 계산 완료", "computed"), ("유한 전기장 / a.u.", "field_au"),
            ("모드 변위 / bohr·√u", "normal_step_bohr_sqrt_amu"), ("전기장 SCF 횟수", "field_scf_count"),
            ("등방성 정적 분극률 / a.u.", "isotropic_polarizability_au"),
        ])
        sections.append("<p>진동 표의 라만 활동도 단위는 Å⁴/u입니다. 레이저 파장과 온도에 따라 실험 산란 세기가 달라집니다.</p>")
        if raman.get("error"):
            sections.append(f'<p class="warning">{_escape(raman["error"])}</p>')
    phonons = result.get("phonons") or {}
    if phonons:
        sections += _details("Γ점 조화 포논", phonons, [
            ("분수 역격자 좌표 q", "q_fractional"), ("중앙차분 변위 / Å", "displacement_angstrom"),
            ("계산한 변위 수", "displaced_calculations"), ("기준 구조 정지점", "stationary"),
            ("기준 구조 최대 힘 / eV·Å⁻¹", "reference_max_force_ev_angstrom"),
            ("음향 합 규칙 최대 보정 / eV·Å⁻²", "max_asr_correction_ev_angstrom2"),
        ])
        sections.append("<p>음수는 허수 진동수입니다. 원래 스펙트럼과 음향 합 규칙을 적용한 스펙트럼을 각각 진동수 순으로 정렬했습니다.</p>")
        finite = phonons.get("dispersion")
        if finite:
            sections += _details("초격자 포논 분산", finite, [
                ("초격자 반복 수", "supercell_repeats"), ("변위 계산의 전자 k점 격자", "supercell_kmesh"),
                ("고대칭 경로", "path"), ("보간 방법", "method"),
                ("q점 격자의 최저 진동수 / cm⁻¹", "mesh_minimum_frequency_cm1"),
                ("최저 모드의 분수 역격자 좌표 q", "mesh_minimum_q_fractional"),
            ])
            sections += _details("진동 상태 밀도", finite.get("dos") or {}, [
                ("균일 q점 격자", "qmesh"), ("Gaussian 표준편차 / cm⁻¹", "width_cm1"),
                ("적분한 모드 수 / 입력 셀", "integrated_modes_per_cell"),
            ])
            sections.append("<p>초격자에서 보간한 유한 q점 표본입니다. 초격자와 전자 k점의 수렴을 확인하세요. "
                            "경로와 DOS는 보관 묶음의 phonon-dispersion.csv와 phonon-dos.csv에 있습니다.</p>")
        else:
            sections.append("<p>안정성 판정 범위는 Γ점입니다.</p>")
    pdos = result.get("sampled_pdos")
    if pdos:
        sections += _details("원자·궤도별 전자 상태 밀도 (PDOS)", pdos, [
            ("투영 방법", "method"), ("전체 DOS와 PDOS 합의 최대 차이 / states·eV⁻¹·cell⁻¹", "max_density_sum_error"),
        ])
        sections.append(_table(["원자 번호", "원소", "각운동량", "상태 수", "가전자 수"], [
            [c["atom_index"] + 1, c.get("symbol"), c.get("angular_momentum"), c.get("state_integral"),
             c.get("electron_count")] for c in pdos.get("channels", [])
        ]))
        sections.append("<p>SCF k점의 Löwdin 투영으로 기저에 따라 기여도가 달라집니다. 전체 곡선은 sampled-pdos.csv에 있습니다.</p>")
    optical = result.get("optical_dielectric")
    if optical:
        sections += _details("독립입자 전자 유전 함수", optical, [
            ("정적 전자 기여 εₓₓ, εᵧᵧ, εzz", "static_electronic"), ("SCF 표본 직접갭 / eV", "direct_gap_scf_ev"),
            ("균일 SCF k점 수", "kpoint_count"), ("수직 전이 쌍 수", "interband_pairs"),
            ("감쇠 계수 / eV", "damping_ev"), ("k점 차분 간격 / bohr⁻¹", "step_bohr_inverse"),
            ("점유 부분공간 겹침의 최소 특잇값", "minimum_occupied_overlap"),
        ])
        sections.append("<p>직교축 대각 성분만 제공합니다. 엑시톤, 국소장과 이온 운동은 제외합니다. "
                        "전체 실수부와 허수부는 optical-dielectric.csv에 있습니다.</p>")
    magnetism = result.get("magnetism") or {}
    if magnetism:
        sections += _details("공선 스핀 분극", magnetism, [
            ("스핀 채널 수", "nspin"), ("입력 원자 순서의 초기 자화 분율", "starting_fractions"),
        ])
        sections.append("<p>총 자기 모멘트는 셀의 부호 있는 스핀 밀도 적분입니다. 원자당 평균은 셀의 총 모멘트를 원자 수로 나눈 값입니다.</p>")
    return sections


def _workflow_sections(result):
    sections = []
    data = result.get("analysis") or {}
    kind = data.get("kind")
    if kind == "counterpoise":
        sections += _details("Counterpoise · 고정 구조의 상호작용 에너지", data, [
            ("보정 전 / kcal·mol⁻¹", "uncorrected_kcal_mol"), ("보정량 / kcal·mol⁻¹", "correction_kcal_mol"),
            ("보정 후 / kcal·mol⁻¹", "corrected_kcal_mol"),
        ])
        sections.append(_table(["구조와 기저", "에너지 / Eh"], list(data["energies_hartree"].items())))
    elif kind == "convergence":
        legacy_basis = data.get("axis") == "basis" and data.get("distinct_settings") is None
        verdict = "이전 판정 (기저 중복 미확인)" if legacy_basis else "마지막 두 유효 구간 통과 (두 조건이면 한 구간)"
        sections += _details("물성별 수렴 검사", data, [
            ("변경한 조건", "axis"), ("물성", "observable"), ("단위", "unit"), ("허용 차이", "tolerance"),
            ("서로 다른 조건 수", "distinct_settings"), ("판정에 사용한 구간 수", "checked_intervals"),
            (verdict, "passed"),
        ])
        if legacy_basis:
            sections.append("<p class=warning>이전 버전의 판정입니다. 기저 중복 여부를 다시 검사하세요.</p>")
        elif data.get("passed") is None:
            sections.append("<p>판정 보류 · 서로 다른 기저가 두 개 이상 필요합니다.</p>")
        sections.append(_table(["설정", "전체 에너지 / Eh", "물성값", "비교 대상", "차이",
                                "이전 판정" if legacy_basis else "통과", "중복 기저"],
                               [[row.get(k) for k in ("setting", "energy_hartree", "value", "compared_to", "delta",
                                                     "within_tolerance", "duplicate_of")] for row in data["rows"]]))
    elif kind == "nmr":
        sections += ["<h2>GIAO 자기 차폐와 화학적 이동</h2>",
                     _table(["원자", "등방 차폐 / ppm", "기준 차폐 / ppm", "화학적 이동 / ppm"],
                            [[f"{r['symbol']}{r['atom']}", r["isotropic_ppm"], r["reference_ppm"], r["shift_ppm"]]
                             for r in data["rows"]])]
    elif kind == "stability":
        sections += _details("SCF 안정성", data, [
            ("내부 안정", "internal_stable"), ("외부 안정", "external_stable"),
            ("분자 궤도 차이 / eV", "orbital_gap_ev"), ("MP2 자연 궤도 점유수", "mp2_natural_occupations"),
        ])
    elif kind == "elastic":
        sections += _details("고정 이온 탄성 행렬 / GPa", data, [
            ("변형률", "strain"), ("잔류 응력 / GPa", "residual_stress_gpa"), ("양의 정부호", "positive_definite"),
        ])
        sections.append(_table(["xx", "yy", "zz", "yz", "xz", "xy"], data["stiffness_gpa"]))
    elif kind == "neb":
        sections += _details("Climbing-image NEB", data, [("경로 장벽 / kcal·mol⁻¹", "barrier_kcal_mol")])
        sections.append(_table(["구조 번호", "전자 에너지 / Eh", "상대값 / kcal·mol⁻¹"], [
            [r["image"], r["energy_hartree"], r["relative_kcal_mol"]] for r in data["rows"]]))
    elif kind == "gw_bse":
        sections += _details("G₀W₀ 준입자 에너지", data, [
            ("기준 간격 / eV", "reference_gap_ev"), ("준입자 간격 / eV", "gap_ev"),
            ("RPA 모드 수", "rpa_modes"), ("보조 기저", "auxiliary_basis"),
        ])
        sections.append(_table(["궤도", "점유", "기준 / eV", "G₀W₀ / eV", "Z"],
                               [[r[k] for k in ("orbital", "occupied", "reference_ev", "quasiparticle_ev", "weight")]
                                for r in data["rows"]]))
        if data.get("excitations"):
            sections += ["<h3>BSE · " + ("TDA" if data["tda"] else "전체 응답") + "</h3>",
                         _table(["단일항", "여기 에너지 / eV", "진동자 세기"],
                                [[r["state"], r["energy_ev"], r["oscillator_strength"]] for r in data["excitations"]])]
    elif kind == "dmrg":
        sections += _details("DMRG-CASCI", data, [
            ("block2 버전", "block2_version"), ("활성 궤도", "active_orbitals"),
            ("활성 전자", "active_electrons"), ("RHF / Eh", "reference_hartree"),
        ])
        sections.append(_table(["스윕", "결합 차원", "에너지 / Eh", "버린 가중치"],
                               [[r[k] for k in ("sweep", "bond_dimension", "energy_hartree", "discarded_weight")]
                                for r in data["rows"]]))
    elif kind == "real_time":
        sections += _details("실시간 전자 응답", data, [
            ("방법", "method"), ("방향", "axis"), ("충격 / au", "kick_au"), ("시간 간격 / au", "dt_au"),
            ("에너지 변동 / Eh", "energy_range_hartree"), ("최대 직교성 오차", "max_orthogonality_error"),
            ("분해능 척도 / eV", "resolution_ev"), ("감쇠 폭 / eV", "damping_ev"),
        ])
        sections.append("<p>시간별 쌍극자는 analysis.csv, 방향별 응답 스펙트럼은 response.csv에 있습니다.</p>")
    elif kind == "ehrenfest":
        sections += _details("FCI 에렌페스트 운동", data, [
            ("초기 단일항", "initial_singlet"), ("행렬식 수", "determinants"),
            ("총에너지 변동 / eV", "energy_range_ev"), ("최소 궤도 공간 겹침", "min_overlap"),
        ])
        sections.append(_table(["시간 / fs", "바닥상태 확률", "핵 운동 / Eh", "총에너지 / Eh"],
                               [[r[k] for k in ("time_fs", "ground_probability", "kinetic_hartree", "total_hartree")]
                                for r in data["rows"]]))
    if pop := result.get("population"):
        sections += _details("기체상 컨포머 점유율", pop, [
            ("분자", "smiles"), ("고유 최소점", "unique_count"), ("압력 / Pa", "pressure_pa"),
            ("qRRHO 기준 / cm⁻¹", "qrrho_cutoff_cm1"),
        ])
        sections.append(_table(["온도 / K", "후보", "축퇴도", "상대 G / kJ·mol⁻¹", "점유율 / %"], [
            [r[k] for k in ("temperature_kelvin", "ordinal", "degeneracy", "relative_gibbs_kj_mol", "population_percent")]
            for r in pop.get("rows", [])]))
    if spectrum := result.get("emission"):
        steps = spectrum["excited_steps"]
        sections += ["<h2>분자 흡수와 방출 · singlet TDA</h2>",
                     _table(["구조", "상태 번호", "수직 전이 / eV", "파장 / nm", "진동자 세기"], [
                         [name, r["state"], r["energy_ev"], r["wavelength_nm"], r["oscillator_strength"]]
                         for name, r in [("바닥상태 평형", steps[0]), ("들뜬상태 평형", steps[-1])]])]
        sections += _details("구조 이완", spectrum, [
            ("Stokes 이동 / eV", "stokes_shift_ev"), ("단열 전자 에너지 차 / eV", "adiabatic_electronic_ev"),
            ("복사 과정 추정", "radiative"), ("단일 지수 감쇠 모형", "kinetics"),
        ])
        if ic := spectrum.get("internal_conversion"):
            sections += _details("내부전환 추정 · 0 K 조화 모형", ic, [
                ("가정한 표준편차 / eV", "assumed_width_ev"), ("내부전환 속도 / s⁻¹", "rate_per_second"),
            ])
            sections.append(_table(["선폭 σ / eV", "속도 / s⁻¹", "모형 양자수율"],
                                   [[r["width_ev"], r["rate_per_second"], r.get("quantum_yield")]
                                    for r in ic["sensitivity"]]))
        if packet := spectrum.get("wavepacket"):
            sections += _details("LiH 두 상태 파동묶음 · 1차원 핵 운동", packet, [
                ("모형", "model"), ("시간 간격 / fs", "time_step_fs"), ("오차 검사", "diagnostics"),
            ])
            sections.append("<p>두 상태 전파에는 광자 방출을 포함하지 않습니다. 수명은 이 궤적에서 얻지 않습니다.</p>")
    if rel := result.get("qe_relativistic"):
        sections += _details("평면파 전자구조 보정", rel, [
            ("종류", "kind"), ("원소", "element"), ("입력 U / eV", "u_ev"),
            ("출력에서 확인한 U / eV", "verified_u_ev"), ("스피너 밴드 수", "spinor_bands"),
            ("Γ점 준위 E − E_F / eV", "gamma_relative_fermi_ev"),
        ])
    return sections


def report_html(job: dict, events: list[dict]) -> str:
    result, spec = job.get("result") or {}, job["spec"]
    task = spec["task"]
    espresso = _is_espresso(spec, result)
    dynamics = result.get("dynamics")
    reaction = result.get("reaction") or {}
    energy_label, geometry_label = {
        "molecular_dynamics": ("마지막 SCF 평가 프레임 에너지 / Eh", "마지막 SCF 평가 프레임 구조"),
        "transition_state": ("전이상태 후보 에너지 / Eh", "전이상태 후보 구조"),
        "irc": ("IRC 시작 구조 에너지 / Eh", "IRC 시작 구조"),
        "pes_scan": ("단일 목표의 제약 최적화 에너지 / Eh", "마지막으로 좌표가 보관된 스캔 지점 구조"),
        "population": ("개별 최소점의 에너지는 전용 표 참조", "대표 후보 구조"),
        "emission": ("전이 에너지는 전용 표 참조", "들뜬상태의 최적 구조"),
        "analysis": ("기준 구조 전자 에너지 / Eh", "입력 구조"),
        "phonons": ("기준 셀 전자 에너지 / Eh", "포논 기준 셀 구조"),
    }.get(task, ("전체 에너지 / Eh", "최종 보관 구조"))
    title = _escape(job["name"])
    sections = [f"<h1>{title}</h1>", f"<p>계산 {_escape(job['id'])} · 생성 {_escape(job['created_at'])} · 상태 <strong>{_escape(job['status'])}</strong></p>"]
    if job["status"] != "succeeded" or not result.get("converged"):
        sections.append("<p class=warning>이 작업은 최종 수렴한 성공 결과가 아닙니다. 중간 데이터와 오류를 성공한 물성값으로 해석하지 마세요.</p>")
    basis = "평면파 (Quantum ESPRESSO)" if espresso else spec["basis"]
    scan = spec.get("analysis") or {}
    if scan.get("kind") == "convergence" and scan["axis"] == "basis":
        basis = " → ".join(scan["values"])
    sections.append(_table(["항목", "값"], [
        ["대상 / 작업", f"{spec['domain']} / {task}"], ["방법", spec["method"]],
        ["기저 표현", basis], ["함수형 (DFT)", spec["functional"] if spec["method"] == "DFT" else None],
        [energy_label, result.get("energy_hartree")], ["엔진", result.get("engine")],
        ["SCF 수렴", result.get("scf_converged")],
        ["밀도 기준", result.get("density_reference", (result.get("properties") or {}).get("reference_model"))],
    ]))
    if espresso:
        sections += _qe_sections(result)
        sections += ["<h2>저장된 PWscf 에너지 기록</h2>", _scf_plot(events, "PWscf 로그의 에너지 관측 순서"),
                     "<p>가로축은 로그의 관측 순서입니다. 평면파 컷오프·k점 수렴은 별도로 검증합니다.</p>"]
    else:
        sections += ["<h2>SCF 수렴 이력</h2>", _scf_plot(events),
                     "<p>반복 번호는 시간이 아닙니다. SCF 수렴과 기저·격자·k점 수렴은 별도로 판단합니다.</p>"]
    sections += _molecular_correction_sections(result)
    sections += _response_sections(result)
    sections += _workflow_sections(result)
    edges = result.get("sampled_band_edges")
    if edges:
        with_path = bool(result.get("bands"))
        mesh_edges = (edges.get("scf_mesh") or {}) if with_path else edges
        classification = {"direct on sampled points": "표본 직접갭",
                          "indirect on sampled points": "표본 간접갭",
                          "undetermined on one k-point": "k점 1개 · 판정 보류"}
        label = classification.get(mesh_edges.get("classification"), "판정 자료 없음")
        if list(spec.get("kmesh") or []) == [1, 1, 1]:
            label = "k점 1개 · 판정 보류"
        samples = [["SCF 격자", mesh_edges.get("indirect_gap_ev", result.get("sampled_scf_gap_ev")),
                    mesh_edges.get("direct_gap_ev"), label]]
        if with_path:
            samples.append(["SCF 격자 + 밴드 경로", edges.get("indirect_gap_ev"), edges.get("direct_gap_ev"),
                            classification.get(edges.get("classification"), "판정 자료 없음")])
        sections += ["<h2>k점 표본별 Kohn–Sham 갭</h2>",
                     _table(["표본", "기본 갭 / eV", "최소 직접 갭 / eV", "표본에서의 판정"], samples),
                     "<p>유한한 k점 표본의 결과입니다. 더 조밀한 격자와 경로에서 분류가 달라질 수 있습니다. 광학 갭은 별도로 계산해야 합니다.</p>"]
    for kind, label in [("correlation", "전자 상관"), ("charges", "원자 전하 · 정의와 기저에 의존"),
                        ("dipole", "쌍극자 모멘트 · 성분과 크기 / D"),
                        ("excitations", "수직 여기 상태"), ("eom", "EOM-EE-CCSD singlet 여기 에너지 · 전이 세기 미계산"),
                        ("frequencies", "조화 진동수 · 음수는 허수 모드"),
                        ("polarizability", "직교 좌표계의 정적 분극률 텐서 / a.u."),
                        ("pes_scan", "스캔 지점별 목표와 계산값"), ("tst", "온도와 출발 끝점별 속도상수"),
                        ("phonons", "Γ점 진동수 / cm⁻¹"), ("magnetism", "셀 자기 모멘트 / μB"),
                        ("optimization", "구조 최적화 단계 · 실제 시간 궤적 아님")]:
        if kind == "optimization" and (task == "transition_state" or espresso):
            continue
        try:
            columns, rows = numeric_table(result, kind)
            sections += [f"<h2>{label}</h2>", _table(columns, rows)]
        except ValueError:
            pass
    if espresso and result.get("optimization"):
        sections += ["<h2>격자 최적화 단계</h2><p>단계별 구조와 격자 벡터는 job.json에 보존됩니다.</p>",
                     _table(["단계", "전체 에너지 / Eh"], [[frame.get("step"), frame.get("energy_hartree")]
                                                            for frame in result["optimization"]])]
    if task == "pes_scan" and result.get("pes_scan"):
        sections += _geometry("입력 구조", spec)
        retained = last_pes_geometry(result)
        if retained:
            sections += _geometry(geometry_label, retained)
            sections.append(f"<p>목표값 {_escape(retained.get('target'))} · 수렴 {_escape(retained.get('converged'))}</p>")
    elif result.get("atoms"):
        sections += _geometry(geometry_label, result)
    else:
        sections += _geometry("입력 구조", spec)
    if dynamics:
        sections += _dynamics_sections(dynamics)
    if reaction or (task == "transition_state" and result.get("optimization")):
        sections += _reaction_sections(reaction, result.get("optimization") or [], task)
    for name in ("vibrations", "sampled_band_edges", "crystal_properties", "provenance", "run_environment"):
        if result.get(name):
            value = result[name]
            if name == "vibrations":
                value = {k: v for k, v in value.items() if k not in {"modes", "frequencies_cm1", "raman"}}
            if name == "provenance" and espresso:
                value = {k: v for k, v in value.items() if k != "pseudopotentials"}
            sections += [f"<h2>{name}</h2>", f"<pre>{_escape(json.dumps(value, ensure_ascii=False, indent=2))}</pre>"]
    warnings = list(result.get("warnings") or [])
    if job.get("error"):
        warnings.append(job["error"])
    sections += ["<h2>진단과 해석 범위</h2>", "<ul>" + "".join(f"<li>{_escape(w)}</li>" for w in warnings) + "</ul>",
                 "<p>오비탈 에너지·전체 에너지·광학 여기 에너지는 서로 다른 물리량입니다. 계산된 조건의 결과이며 실험값과의 일치를 보증하지 않습니다.</p>",
                 "<h2>전체 입력</h2>"]
    if espresso:
        sections.append("<p>아래 JSON은 앱이 받은 공통 입력입니다. 실제 평면파 기저와 컷오프·UPF는 위 실행 조건과 보관된 pw.in에 기록됩니다.</p>")
    sections.append(f"<pre>{_escape(json.dumps(spec, ensure_ascii=False, indent=2))}</pre>")
    return ("<!doctype html><html lang=ko><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
            f"<title>{title} · Quantum Lab 보고서</title><style>"
            "body{font:15px system-ui,sans-serif;color:#152b35;max-width:1100px;margin:32px auto;padding:0 20px;line-height:1.65}"
            "h1,h2{color:#086d66}h2{margin-top:32px}table{border-collapse:collapse;width:100%;font-size:13px}"
            "td,th{border-bottom:1px solid #cbd7dc;text-align:left;padding:8px;overflow-wrap:anywhere}"
            "pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#f1f6f6;padding:16px;font-size:12px}"
            ".warning{background:#fff0d5;padding:16px}svg{max-width:800px;width:100%}"
            "@media print{body{margin:0;max-width:none}tr,svg{break-inside:avoid}h2{break-after:avoid}}"
            "</style><body>" + "".join(sections) + "</body></html>")


def _bundle_readme(job) -> str:
    spec, result = job["spec"], job.get("result") or {}
    lines = [
        "Quantum Lab 계산 보관 묶음", "",
        "input.json: 원래 계산 입력", "job.json: 상태, 결과, 엔진 버전, 이벤트", "report.html: 보관된 계산 보고서",
        "artifacts/: 저장된 로그·체크포인트·배열과 계산별 산출물", "manifest.json: 각 파일의 크기와 SHA-256",
        "", "동일한 Quantum Lab/엔진 버전과 의존성으로 재실행하세요.",
        "새 계산: quantum-lab run input.json --data-dir ./recalculated",
    ]
    if spec["task"] == "volume":
        lines.append("volume 작업은 원본 계산과 체크포인트가 필요합니다. 이 명령으로 단독 재실행할 수 없습니다.")
    if _is_espresso(spec, result):
        lines += [
            "", "Quantum ESPRESSO 재실행", "동일한 PWscf 버전과 원소별 PBE UPF 파일을 준비하세요.",
            "QUANTUM_LAB_QE_EXECUTABLE에 pw.x, QUANTUM_LAB_QE_PSEUDO_DIR에 UPF 디렉터리를 지정하세요.",
            "사용한 UPF 파일명·SHA-256은 job.json의 result.provenance.pseudopotentials에 기록됩니다.",
            "UPF 본문과 pw.x는 묶음에 포함되지 않습니다. 보관된 실행 자료는 artifacts/pw.in, pw.out, pw.schema.xml에서 확인하세요.",
        ]
    if spec["task"] in {"emission", "population", "analysis"}:
        task = spec["task"]
        lines += ["", f"세부 결과와 단위는 job.json의 result.{task}와 artifacts/{task}.json에 있습니다.",
                  "복합 작업의 각 단계와 개별 분자에 대한 SCF 에너지는 하나의 수렴 이력으로 해석하지 마세요."]
    if spec["task"] == "molecular_dynamics":
        lines += [
            "", "MD 구조와 에너지", "기본 결과의 좌표·격자·에너지는 마지막 SCF 평가 프레임입니다.",
            "화면에서 선택한 프레임과 마지막 적분 구조는 job.json의 result.dynamics.frames에서 찾을 수 있습니다.",
            "마지막 적분 구조에 새 SCF 계산이 없으면 energy_hartree 값은 null입니다.",
        ]
    if spec["task"] == "irc":
        lines += [
            "", "IRC 구조와 에너지", "기본 결과의 좌표·에너지는 IRC 시작 구조에 해당합니다.",
            "양방향 경로와 끝점 구조·진단은 job.json의 result.reaction.paths에서 확인하세요.",
        ]
    if spec["task"] == "transition_state":
        lines += [
            "", "전이상태 진단", "기본 결과에는 최적화에서 평가한 후보 구조를 보존합니다.",
            "일차 안장점 판정과 투영 조화 진동수는 job.json의 result.reaction에서 확인하세요.",
        ]
    if spec["task"] == "pes_scan":
        lines += [
            "", "제약 최적화와 PES 스캔",
            "input.json은 시작 구조를 보존합니다. 평가한 지점의 목표·실제 좌표값·구조·수렴 여부는 result.pes_scan.points에 있습니다.",
            "기본 내보내기 구조는 좌표가 남은 마지막 지점이며, 기록된 지점 좌표가 없으면 시작 구조입니다.",
            "artifacts/pes-scan.csv의 상대 에너지는 수렴한 지점 중 가장 낮은 에너지를 기준으로 합니다.",
        ]
    if spec.get("tst_temperatures_kelvin"):
        lines += [
            "", "단분자 TST 속도",
            "artifacts/tst.json에 수렴 판정과 온도·압력·모형 조건이 담깁니다. 속도 계산을 완료하면 artifacts/tst-rates.csv도 저장됩니다.",
            "origin은 IRC의 출발 끝점, rate_s_inverse는 s⁻¹ 단위 속도상수, log_rate_s_inverse는 자연로그입니다.",
        ]
    if spec.get("raman_activities"):
        lines += [
            "", "라만 활동도와 정적 분극률",
            "artifacts/vibrations.csv에 진동수(cm⁻¹)와 라만 활동도(Å⁴/u)를 기록하며, 미계산 활동도는 빈 칸입니다.",
            "artifacts/raman-response.json에 전기장, 모드 변위, 정적 분극률과 미분 텐서가 담깁니다.",
        ]
    if spec["task"] == "phonons":
        lines += [
            "", "Γ점 포논", "기본 구조와 에너지는 변위 전 기준 셀에 해당합니다.",
            "성공 시 artifacts/phonons.csv에 보정 전후 부호 있는 진동수(cm⁻¹), artifacts/phonon-forces.json에 기준 힘과 변위별 힘을 기록합니다.",
        ]
    if (result.get("phonons") or {}).get("dispersion"):
        lines += [
            "", "초격자 포논 분산과 진동 상태 밀도",
            "artifacts/phonon-dispersion.csv는 고대칭 경로를, artifacts/phonon-dos.csv는 균일 q점의 진동 DOS를 담습니다.",
            "artifacts/phonon-forces.json의 cell_translations와 real_space_force_constants_ev_angstrom2를 함께 사용하세요.",
        ]
    if result.get("sampled_pdos"):
        lines += [
            "", "원자·궤도별 전자 상태 밀도 (PDOS)",
            "artifacts/sampled-pdos.csv는 1부터 센 원자 번호와 각운동량별 Löwdin 투영입니다.",
            "에너지 기준과 Gaussian 표준편차는 job.json의 result.sampled_dos와 공유합니다.",
        ]
    if result.get("optical_dielectric"):
        lines += [
            "", "독립입자 전자 유전 함수",
            "artifacts/optical-dielectric.csv에 광자 에너지(eV)별 실수부와 허수부의 xx, yy, zz 성분이 있습니다.",
            "정적 전자 기여, 감쇠 계수와 계산 범위는 job.json의 result.optical_dielectric에서 확인하세요.",
        ]
    if spec.get("qe_starting_magnetizations") is not None:
        lines += [
            "", "공선 스핀 분극", "입력 원자 순서의 초기 자화 분율은 input.json의 qe_starting_magnetizations입니다.",
            "수렴한 셀의 총·절대 자기 모멘트(μB)는 job.json의 result.magnetism에서 확인하세요.",
        ]
    if spec.get("solvent") or spec.get("dispersion"):
        lines += [
            "", "용매와 분산 항", "보관된 ddCOSMO 편극 항과 D3(BJ) 보정은 job.json의 result.solvation과 result.dispersion에서 확인하세요.",
        ]
        if spec["task"] == "optimize":
            lines.append("result.optimization에는 각 최적화 단계의 구조·에너지와 요청한 용매 편극 또는 분산 보정 항을 기록합니다.")
    return "\n".join(lines) + "\n"


@router.get("/{job_id}/data")
def data_export(job_id: str, request: Request, kind: str):
    job = request.app.state.store.get(job_id)
    try:
        columns, rows = numeric_table(job.get("result") or {}, kind)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return Response(_csv(columns, rows), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="{job_id}-{kind}.csv"',
    })


@router.get("/{job_id}/report", response_class=HTMLResponse)
def report(job_id: str, request: Request):
    store = request.app.state.store
    return HTMLResponse(report_html(store.get(job_id), store.events(job_id)), headers={
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'self'",
        "X-Content-Type-Options": "nosniff",
    })


@router.get("/{job_id}/bundle")
def bundle(job_id: str, request: Request):
    store = request.app.state.store
    job = store.get(job_id)
    if job["status"] not in TERMINAL:
        raise HTTPException(409, "실행 중에는 파일이 바뀔 수 있습니다. 작업 종료 후 재현 묶음을 다운로드하세요.")
    directory = store.job_dir(job_id)
    espresso = _is_espresso(job["spec"], job.get("result") or {})
    paths = [p for p in sorted(directory.iterdir()) if p.is_file() and not p.is_symlink() and not p.name.endswith(".tmp")
             and (not espresso or p.suffix.lower() != ".upf")]
    if sum(p.stat().st_size for p in paths) > BUNDLE_LIMIT:
        raise HTTPException(413, "묶음은 256 MiB 이하에서 제공합니다. 큰 격자·체크포인트는 개별 파일로 다운로드하세요.")
    events = store.events(job_id)
    output, manifest = io.BytesIO(), {}
    with zipfile.ZipFile(output, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        def add(name, content):
            raw = content.encode("utf-8") if isinstance(content, str) else content
            archive.writestr(name, raw)
            manifest[name] = {"bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}

        add("job.json", dumps({**job, "events": events}))
        add("input.json", dumps(job["spec"]))
        add("report.html", report_html(job, events))
        add("README.txt", _bundle_readme(job))
        for path in paths:
            add("artifacts/" + path.name, path.read_bytes())
        archive.writestr("manifest.json", dumps({"format_version": 1, "job_id": job_id, "exported_at": now(), "files": manifest}))
    return Response(output.getvalue(), media_type="application/zip", headers={
        "Content-Disposition": f'attachment; filename="quantum-lab-{job_id}.zip"',
    })
