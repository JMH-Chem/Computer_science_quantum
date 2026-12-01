"""Check research export semantics with retained-result fixtures."""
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
