"""Check research export semantics with retained-result fixtures."""
import csv
import io
import json
import zipfile

import pytest
from fastapi.testclient import TestClient

from quantum_lab.api import create_app
from quantum_lab.jobs import JobManager
from quantum_lab.models import JobSpec


@pytest.fixture
def exports(tmp_path, monkeypatch):
    monkeypatch.setattr(JobManager, "start", lambda _: None)
    monkeypatch.setattr(JobManager, "stop", lambda _: None)
    app = create_app(tmp_path / "jobs")
    with TestClient(app) as client:
        yield client, app.state.store


def save(store, spec, result, status="succeeded"):
    job = store.create(JobSpec.model_validate(spec).model_dump(mode="json"))
    store.claim()
    store.transition(job["id"], status, result=result)
    return job["id"]


def test_md_uses_evaluated_energy_and_keeps_separate_terminal_geometry(exports):
    client, store = exports
    atoms = [{"symbol": "Si", "position": [0.2, 0, 0]}]
    evaluated = [{"symbol": "Si", "position": [0.225, 0, 0]}]
    terminal = [{"symbol": "Si", "position": [0.246, 0, 0]}]
    lattice = [[5, 0, 0], [0, 5, 0], [0, 0, 5]]
    spec = {"domain": "crystal", "method": "DFT", "basis": "sto-3g", "crystal_engine": "espresso",
            "task": "molecular_dynamics", "atoms": atoms, "lattice": lattice, "qe_md_steps": 2}
    frames = [
        {"step": 0, "time_fs": 0, "energy_hartree": -3.5, "atoms": atoms, "lattice": lattice},
        {"step": 1, "time_fs": 0.5, "energy_hartree": -3.5678, "atoms": evaluated, "lattice": lattice},
        {"step": 2, "time_fs": 1.0, "energy_hartree": None, "atoms": terminal, "lattice": lattice},
    ]
    result = {"converged": True, "scf_converged": True, "atoms": evaluated, "lattice": lattice,
              "engine": {"name": "Quantum ESPRESSO PWscf", "version": "test"}, "energy_hartree": -3.5678,
              "provenance": {"basis": "plane waves", "ecutwfc_ry": 40, "ecutrho_ry": 320, "occupations": "fixed",
                             "pseudopotentials": {"Si": {"file": "Si.UPF", "sha256": "a" * 64}}},
              "forces_ev_angstrom": [[0.01, 0.0, 0.0]], "stress_ev_angstrom3": [0.1, 0.2, 0.3, 0.0, 0.0, 0.0],
              "dynamics": {"frames": frames, "requested_steps": 2, "completed_steps": 2, "timestep_fs": 0.5}}
    job_id = save(store, spec, result)
    directory = store.job_dir(job_id)
    (directory / "pw.in").write_text("QE input")
    (directory / "Si.UPF").write_text("must not redistribute")

    response = client.get(f"/api/jobs/{job_id}/report")
    assert response.status_code == 200
    rendered = response.text
    assert "기저 표현</td><td>평면파 (Quantum ESPRESSO)" in rendered
    assert "sto-3g" not in rendered.split("<h2>전체 입력</h2>")[0]
    assert "파동함수 컷오프 / Ry</td><td>40" in rendered
    assert "Si.UPF" in rendered and "a" * 64 in rendered
    assert "원자에 작용하는 힘 / eV·Å⁻¹" in rendered and "양수는 인장 응력" in rendered
    assert "마지막 SCF 평가 프레임 에너지 / Eh</td><td>-3.5678" in rendered
    evaluated_section, terminal_section = rendered.split("<h2>마지막 SCF 평가 프레임 구조 / Å</h2>")[1].split(
        "<h2>마지막 적분 구조 / Å</h2>", 1,
    )
    assert "<td>0.225</td>" in evaluated_section and "<td>0.246</td>" not in evaluated_section
    assert "<td>2</td><td>1.0</td><td>전자 에너지 기록 없음</td><td>—</td>" in evaluated_section
    assert "<td>0.246</td>" in terminal_section and "새 SCF 전자 에너지가 없습니다" in terminal_section

    bundle = client.get(f"/api/jobs/{job_id}/bundle")
    assert bundle.status_code == 200
    with zipfile.ZipFile(io.BytesIO(bundle.content)) as archive:
        assert "artifacts/pw.in" in archive.namelist()
        assert "artifacts/Si.UPF" not in archive.namelist()
        assert json.loads(archive.read("job.json"))["result"]["dynamics"]["frames"] == frames
        readme = archive.read("README.txt").decode()
        assert "QUANTUM_LAB_QE_EXECUTABLE" in readme and "QUANTUM_LAB_QE_PSEUDO_DIR" in readme
        assert "result.provenance.pseudopotentials" in readme and "result.dynamics.frames" in readme
    xyz = client.get(f"/api/jobs/{job_id}/export?format=xyz").text
    assert "0.225000000000" in xyz and "0.246000000000" not in xyz


MOLECULE = [{"symbol": "O", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0.75, 0.59]},
            {"symbol": "H", "position": [0, -0.75, 0.59]}]


def test_implicit_solvent_and_dispersion_report_preserve_distinct_terms(exports):
    client, store = exports
    spec = {"atoms": MOLECULE, "method": "DFT", "solvent": "water", "dispersion": "d3bj"}
    result = {"converged": True, "atoms": MOLECULE, "energy_hartree": -76.2,
              "solvation": {"model": "ddCOSMO", "solvent": "water", "dielectric_constant": 78.3553,
                            "polarization_energy_hartree": -0.006, "reference_doi": "10.1063/1.4816767"},
              "dispersion": {"model": "D3(BJ)", "energy_before_dispersion_hartree": -76.199,
                              "energy_hartree": -0.001, "total_energy_hartree": -76.2, "atm": False}}
    job_id = save(store, spec, result)
    report = client.get(f"/api/jobs/{job_id}/report").text
    assert "용매 편극 에너지 / Eh</td><td>-0.006" in report and "10.1063/1.4816767" in report
    assert "용매화 자유에너지를 구하려면" in report
    assert "분산 에너지 / Eh</td><td>-0.001" in report
    assert "분산 보정 전 에너지 / Eh</td><td>-76.199" in report
    assert "분산 보정 전 에너지에 ddCOSMO 편극 항이 이미 포함됩니다" in report


@pytest.mark.parametrize("task,heading", [("transition_state", "전이상태 후보"), ("irc", "IRC 시작 구조")])
def test_reaction_report_identifies_the_reference_and_endpoint_status(exports, task, heading):
    client, store = exports
    result = {"converged": True, "atoms": MOLECULE, "energy_hartree": -76.0,
              "reaction": {"kind": task, "stationary": True, "first_order_saddle": True,
                           "frequencies_cm1": [-1081.27, 2100.0], "imaginary_mode_count": 1}}
    if task == "irc":
        result["reaction"]["paths"] = [
            {"direction": direction, "converged": True,
             "points": [{"step": 1, "energy_hartree": -76.01, "relative_energy_hartree": -0.01}],
             "endpoint": {"minimum": True, "energy_hartree": -76.02, "atoms": MOLECULE}}
            for direction in ("forward", "backward")
        ]
    else:
        result["reaction"]["optimizer_converged"] = True
        result["optimization"] = [{"step": 1, "energy_hartree": -76.0, "relative_energy_hartree": -0.01}]
    job_id = save(store, {"task": task, "atoms": MOLECULE}, result)
    report = client.get(f"/api/jobs/{job_id}/report").text
    assert f"{heading} 에너지 / Eh</td><td>-76.0" in report
    assert "투영 조화 진동수" in report and "<td>-1081.27</td>" in report
    assert "일차 안장점</td><td>True" in report
    if task == "irc":
        for direction in ("forward", "backward"):
            assert f"IRC {direction} 끝점 구조 / Å" in report
        assert "국소 최소점</td><td>True" in report
    else:
        assert "전이상태 최적화 단계" in report


def test_unavailable_result_keeps_input_geometry_labeled_as_input(exports):
    client, store = exports
    job_id = save(store, {"atoms": MOLECULE, "task": "transition_state"}, None, "failed")
    response = client.get(f"/api/jobs/{job_id}/report")
    assert response.status_code == 200
    assert "입력 구조 / Å" in response.text and "전이상태 후보 구조 / Å" not in response.text


def test_partial_scan_distinguishes_input_and_observed_points(exports):
    client, store = exports
    relaxed = [{"symbol": atom["symbol"], "position": [coord * 1.1 for coord in atom["position"]]} for atom in MOLECULE]
    options = {"coordinate": "distance", "atom_indices": [1, 2], "targets": [1., 1.1, 1.2]}
    spec = {"task": "pes_scan", "atoms": MOLECULE, "pes_scan": options}
    result = {"converged": False, "atoms": relaxed, "pes_scan": {**options, "unit": "angstrom", "points": [
        {"target": 1., "actual": 1.000001, "energy_hartree": -75.1, "relative_energy_kcal_mol": 0.,
         "converged": True, "atoms": relaxed},
        {"target": 1.1, "converged": False, "atoms": [], "warning": "SCF failure"},
    ]}}
    job_id = save(store, spec, result, "failed")
    report = client.get(f"/api/jobs/{job_id}/report").text
    assert "입력 구조 / Å" in report and "마지막으로 좌표가 보관된 스캔 지점 구조 / Å" in report
    assert "목표값 1.0 · 수렴 True" in report
    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/jobs/{job_id}/data?kind=pes_scan").text)))
    assert len(rows) == 2 and rows[0]["atom_indices_one_based"] == "1 2"
    assert rows[1]["converged"] == "False" and rows[1]["energy_hartree"] == rows[1]["relative_energy_kcal_mol"] == ""
    with zipfile.ZipFile(io.BytesIO(client.get(f"/api/jobs/{job_id}/bundle").content)) as archive:
        assert "result.pes_scan.points" in archive.read("README.txt").decode()


def test_tst_rates_preserve_logarithms_when_k_underflows(exports):
    client, store = exports
    tst = {"computed": True, "temperatures_kelvin": [1], "pressure_pa": 101325, "rows": [
        {"origin": "forward", "temperature_kelvin": 1, "rate_s_inverse": None,
         "log_rate_s_inverse": -1750.3, "activation_gibbs_kj_mol": 16.1}]}
    spec = {"task": "irc", "atoms": MOLECULE, "tst_temperatures_kelvin": [1]}
    job_id = save(store, spec, {"converged": True, "atoms": MOLECULE, "reaction": {"tst": tst}})
    report = client.get(f"/api/jobs/{job_id}/report").text
    assert "기체상 단분자 전이상태이론" in report and "-1750.3" in report
    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/jobs/{job_id}/data?kind=tst").text)))
    assert rows[0]["rate_s_inverse"] == "" and rows[0]["log_rate_s_inverse"] == "-1750.3"
    tst.update(computed=False, reason="IRC 끝점 미수렴", rows=[])
    failed_id = save(store, spec, {"reaction": {"tst": tst}}, "failed")
    assert client.get(f"/api/jobs/{failed_id}/data?kind=tst").status_code == 422
    assert "IRC 끝점 미수렴" in client.get(f"/api/jobs/{failed_id}/report").text


def test_partial_raman_keeps_converged_polarizability_only(exports):
    client, store = exports
    spec = {"task": "frequencies", "raman_activities": True, "atoms": MOLECULE}
    vibrations = {"modes": [{"index": 0, "frequency_cm1": 654.2, "raman_activity_a4_amu": None}],
                  "raman": {"requested": True, "computed": False, "error": "Electric-field SCF failed.",
                            "static_polarizability_au": [[1., 0., 0.], [0., 2., 0.], [0., 0., 3.]],
                            "isotropic_polarizability_au": 2.}}
    job_id = save(store, spec, {"vibrations": vibrations}, "failed")
    report = client.get(f"/api/jobs/{job_id}/report").text
    assert "비공명 라만 활동도" in report and "Electric-field SCF failed." in report
    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/jobs/{job_id}/data?kind=polarizability").text)))
    assert len(rows) == 3 and rows[1]["dipole_axis"] == "y" and rows[1]["field_y_alpha_au"] == "2.0"
    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/jobs/{job_id}/data?kind=frequencies").text)))
    assert rows[0]["raman_activity_a4_amu"] == ""


def test_periodic_reports_preserve_signed_modes_and_spin_observations(exports):
    client, store = exports
    spec = {"domain": "crystal", "method": "DFT", "crystal_engine": "espresso",
            "atoms": [{"symbol": "Si", "position": [0, 0, 0]}], "lattice": [[5, 0, 0], [0, 5, 0], [0, 0, 5]]}
    p = {"q_fractional": [0, 0, 0], "raw_frequencies_cm1": [-6.2, 0.1, 1.],
         "frequencies_cm1": [0., 0., 0.], "stationary": True, "displacement_angstrom": .01}
    job_id = save(store, {**spec, "task": "phonons"}, {"converged": True, "phonons": p})
    report = client.get(f"/api/jobs/{job_id}/report").text
    assert "Γ점 조화 포논" in report and "음향 합 규칙" in report
    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/jobs/{job_id}/data?kind=phonons").text)))
    assert len(rows) == 6 and rows[0]["signed_frequency_cm-1"] == "-6.2"
    assert rows[0]["spectrum"] == "raw_symmetrized" and rows[3]["spectrum"] == "acoustic_sum_rule"
    mag_spec = {**spec, "qe_starting_magnetizations": [0.4], "qe_smearing_ev": .1}
    m = {"nspin": 2, "starting_fractions": [0.4], "total_magnetization_mu_b": 0.,
         "absolute_magnetization_mu_b": .7, "magnetization_mu_b_per_atom": 0.}
    m_id = save(store, mag_spec, {"converged": True, "scf_converged": True, "magnetism": m})
    rows = list(csv.DictReader(io.StringIO(client.get(f"/api/jobs/{m_id}/data?kind=magnetism").text)))
    assert rows[0]["absolute_magnetization_mu_b"] == "0.7" and rows[0]["total_magnetization_mu_b"] == "0.0"
    report = client.get(f"/api/jobs/{m_id}/report").text
    assert "초기 자화 분율" in report and "셀 자기 모멘트 / μB" in report
    failed_id = save(store, mag_spec, {"converged": False, "scf_converged": False}, "failed")
    assert client.get(f"/api/jobs/{failed_id}/data?kind=magnetism").status_code == 422
