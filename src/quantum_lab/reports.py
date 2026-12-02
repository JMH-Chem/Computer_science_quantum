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
        if (vibrations.get("raman") or {}).get("requested"):
            columns.append("raman_activity_a4_amu")
        rows = [[mode.get("index"), *(mode.get(key) for key in columns[1:])] for mode in vibrations.get("modes", [])]
    elif kind == "charges":
        data = result.get("properties") or {}
        columns = ["atom_index", "element", "mulliken_charge_e", "lowdin_charge_e", "density_reference"]
        rows = [[i, atom["symbol"], m, low, data.get("reference_model")]
                for i, (atom, m, low) in enumerate(zip(result.get("atoms", []), data.get("mulliken_charges", []),
                                                       data.get("lowdin_charges", []), strict=True))] if data else []
    elif kind == "optimization":
        columns = ["step", "energy_hartree", "scf_converged"]
        rows = [[step.get(key) for key in columns] for step in result.get("optimization", [])]
    elif kind == "correlation":
        data = result.get("correlation") or {}
        columns = ["method", "reference_energy_hartree", "total_energy_hartree", "correlation_energy_hartree", "converged"]
        rows = [[data.get(key) for key in columns]] if data else []
    else:
        raise ValueError("지원 데이터: excitations, eom, bands, dos, frequencies, charges, optimization, correlation")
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
        sections += ["<h3>사용한 UPF 가상퍼텐셜</h3>", _table(["원소", "파일", "SHA-256"], [
            [symbol, item.get("file"), item.get("sha256")] for symbol, item in pseudos.items()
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
    }.get(task, ("전체 에너지 / Eh", "최종 보관 구조"))
    title = _escape(job["name"])
    sections = [f"<h1>{title}</h1>", f"<p>계산 {_escape(job['id'])} · 생성 {_escape(job['created_at'])} · 상태 <strong>{_escape(job['status'])}</strong></p>"]
    if job["status"] != "succeeded" or not result.get("converged"):
        sections.append("<p class=warning>이 작업은 최종 수렴한 성공 결과가 아닙니다. 중간 데이터와 오류를 성공한 물성값으로 해석하지 마세요.</p>")
    basis = "평면파 (Quantum ESPRESSO)" if espresso else spec["basis"]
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
    for kind, label in [("correlation", "전자 상관"), ("charges", "원자 전하 · 정의와 기저에 의존"),
                        ("excitations", "수직 여기 상태"), ("eom", "EOM-EE-CCSD singlet 여기 에너지 · 전이 세기 미계산"),
                        ("frequencies", "조화 진동수 · 음수는 허수 모드"),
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
    if result.get("atoms"):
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
                value = {k: v for k, v in value.items() if k not in {"modes", "frequencies_cm1"}}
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
    if spec.get("solvent") or spec.get("dispersion"):
        lines += [
            "", "용매와 분산 항", "보관된 ddCOSMO 편극 항과 D3(BJ) 보정은 job.json의 result.solvation과 result.dispersion에서 확인하세요.",
        ]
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
