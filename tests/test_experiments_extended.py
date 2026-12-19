"""Frozen multi-variable experiments, legacy migration, and real numerical samples."""
from __future__ import annotations

import copy
import json
import time
from uuid import uuid4

import numpy as np
import pytest
from fastapi.testclient import TestClient
from pyscf import dft, gto, lib, scf

from quantum_lab.api import create_app
from quantum_lab.experiment_science import build_specs, freeze_definition, summarize, templates
from quantum_lab.storage import Store

TEMPLATES = {
    "water_basis_v1": ("basis", ["sto-3g", "def2-svp", "def2-tzvp"]),
    "water_grid_v1": ("grid_level", [1, 3, 5]),
    "water_functional_v1": ("functional", ["PBE", "PBE0", "B3LYP"]),
    "hydrogen_dissociation_v1": ("bond_distance", [0.5, 0.74, 1.0, 1.5, 2.0]),
    "water_angle_v1": ("bond_angle", [90, 95, 100, 104.5, 110, 120, 150, 180]),
    "diamond_kmesh_v1": ("kmesh", [[1, 1, 1], [2, 2, 2], [3, 3, 3]]),
    "diamond_mesh_v1": ("mesh", [[15, 15, 15], [21, 21, 21], [27, 27, 27]]),
    "water_correlation_v1": ("method", ["HF", "MP2", "CCSD"]),
}


def request(template_id):
    return {"name": "Controlled experiment", "template_id": template_id,
            "prediction": "unsure", "request_id": str(uuid4())}


def synthetic_result(spec, index=0):
    return {
        "converged": True, "scf_converged": True, "energy_hartree": -10 - index * 0.1,
        "atoms": copy.deepcopy(spec["atoms"]), "lattice": copy.deepcopy(spec["lattice"]),
        "method": spec["method"], "task": spec["task"],
        "basis_functions": 8, "iteration_count": 5, "elapsed_seconds": 0.5, "peak_memory_mb": 100,
        "engine": {"name": "PySCF PBC" if spec["domain"] == "crystal" else "PySCF molecular",
                   "version": "synthetic-test"},
        "provenance": {"basis_provider": "test-provider", "basis_provider_version": "1",
                       "libxc_version": "1", "numpy_version": "1"},
    }


def fixture(template_id):
    specs = build_specs(template_id, "Frozen comparison")
    record = {**request(template_id), "id": str(uuid4()), "created_at": "2026-11-14",
              "cancel_requested": False, "base_spec": copy.deepcopy(specs[0]),
              "bases": [spec["basis"] for spec in specs],
              "definition": freeze_definition(template_id, specs)}
    jobs = [{"id": str(uuid4()), "status": "succeeded", "spec": spec,
             "result": synthetic_result(spec, index), "error": None}
            for index, spec in enumerate(specs)]
    return record, jobs


@pytest.mark.parametrize("template_id", TEMPLATES)
def test_template_changes_exactly_the_named_variable_and_freezes_inputs(template_id):
    variable, values = TEMPLATES[template_id]
    specs = build_specs(template_id, "One variable")
    catalog = next(template for template in templates() if template["id"] == template_id)
    assert catalog["variable"] == variable and catalog["values"] == values
    assert len(specs) == len(catalog["labels"]) == len(values)
    fixed = []
    for spec, value in zip(specs, values, strict=True):
        spec = copy.deepcopy(spec)
        spec.pop("name")
        if variable == "bond_distance":
            np.testing.assert_allclose(spec["atoms"][0]["position"], [0, 0, 0])
            np.testing.assert_allclose(spec["atoms"][1]["position"], [0, 0, value])
            assert [atom["symbol"] for atom in spec["atoms"]] == ["H", "H"]
            spec["atoms"][1]["position"] = [0, 0, 0]
        elif variable == "bond_angle":
            assert [a["symbol"] for a in spec["atoms"]] == ["O", "H", "H"]
            o, a, b = np.array([atom["position"] for atom in spec.pop("atoms")])
            assert np.linalg.norm(o) == 0
            np.testing.assert_allclose(np.linalg.norm([a, b], axis=1), 0.9572, atol=1e-8)
            actual = np.degrees(np.arctan2(np.linalg.norm(np.cross(a, b)), np.dot(a, b)))
            assert actual == pytest.approx(value, abs=1e-6)
            assert spec["basis"] == "sto-3g" and spec["method"] == "HF" and spec["restricted"]
        else:
            assert spec.pop(variable) == value
        fixed.append(spec)
    assert all(spec == fixed[0] for spec in fixed)
    definition = freeze_definition(template_id, specs)
    old_atom = definition["expected_specs"][0]["atoms"][0]["position"][0]
    specs[0]["atoms"][0]["position"][0] += 5
    assert definition["expected_specs"][0]["atoms"][0]["position"][0] == old_atom
    assert definition["template_version"] == "1"


@pytest.mark.parametrize("template_id", TEMPLATES)
def test_each_variable_compares_only_its_frozen_inputs(template_id):
    record, jobs = fixture(template_id)
    report = summarize(record, jobs)
    assert report["status"] == "completed"
    assert report["analysis"]["comparable"]
    assert [row["label"] for row in report["rows"]] == record["definition"]["labels"]
    assert [row["value"] for row in report["rows"]] == record["definition"]["values"]
    assert report["rows"][0]["delta_previous_hartree"] is None
    assert report["rows"][1]["delta_previous_hartree"] == pytest.approx(-0.1)
    variable = TEMPLATES[template_id][0]
    if variable in {"bond_distance", "bond_angle"}:
        jobs[1]["spec"]["atoms"][1]["position"][2] += 0.1
    elif variable in {"kmesh", "mesh"}:
        jobs[1]["spec"][variable][0] += 1
    elif variable == "grid_level":
        jobs[1]["spec"][variable] = 4
    else:
        jobs[1]["spec"][variable] = "unplanned-setting"
    changed = summarize(record, jobs)
    assert changed["rows"][1]["comparable"] is False
    assert changed["rows"][1]["delta_previous_hartree"] is None
    assert changed["rows"][2]["delta_previous_hartree"] is None


@pytest.mark.parametrize("template_id", TEMPLATES)
def test_no_variable_allows_an_unrelated_fixed_condition_to_change(template_id):
    record, jobs = fixture(template_id)
    jobs[1]["spec"]["conv_tol"] = 1e-5
    assert summarize(record, jobs)["rows"][1]["comparable"] is False


def test_historical_definitions_and_wording_do_not_follow_current_catalog(monkeypatch):
    import quantum_lab.experiment_science as science

    record, jobs = fixture("water_grid_v1")
    original = summarize(record, jobs)
    monkeypatch.setattr(science, "_configs", lambda: [])
    restored = summarize(record, jobs)
    assert restored == original
    assert restored["definition"]["title"] == "물의 적분 격자를 촘촘하게 하면?"


def test_crystal_report_keeps_cell_energy_and_per_atom_energy_distinct():
    record, jobs = fixture("diamond_kmesh_v1")
    report = summarize(record, jobs)
    assert report["domain"] == "crystal"
    for row in report["rows"]:
        assert row["energy_per_atom_hartree"] == row["energy_hartree"] / 2
    assert report["rows"][1]["delta_previous_per_atom_hartree"] == pytest.approx(-0.05)
    assert report["definition"]["units"]["energy"] == "hartree"
    assert report["definition"]["units"]["energy_per_atom"] == "hartree/atom"
    assert any("단위격자" in message["text"] for message in report["analysis"]["messages"])
    jobs[1]["result"]["provenance"]["numpy_version"] = "different"
    changed = summarize(record, jobs)
    assert all(row["energy_per_atom_hartree"] is None for row in changed["rows"])


def test_geometry_curve_reports_sampled_minimum_not_dynamics_or_optimized_geometry():
    record, jobs = fixture("hydrogen_dissociation_v1")
    for job, energy in zip(jobs, [-1.0, -1.12, -1.07, -0.91, -0.78], strict=True):
        job["result"]["energy_hartree"] = energy
    report = summarize(record, jobs)
    assert report["analysis"]["energy_trend"] == "mixed"
    text = " ".join(message["text"] for message in report["analysis"]["messages"])
    assert "0.74 Å" in text and "평형 결합 길이를 계산한 것은 아닙니다" in text
    assert "실제 시간 운동이나 구조 최적화가 아닙니다" in text
    assert "다중참조" in text


def test_functional_and_correlation_comparisons_do_not_rank_accuracy_by_energy():
    for template_id in ("water_functional_v1", "water_correlation_v1"):
        record, jobs = fixture(template_id)
        text = " ".join(message["text"] for message in summarize(record, jobs)["analysis"]["messages"])
        assert "정확" in text
        assert "순위" in text
        assert "오차가 아닙니다" in text


def test_v02_database_migration_preserves_original_jobs_and_reads_old_defaults(tmp_path):
    store = Store(tmp_path)
    payload = request("water_basis_v1")
    specs = build_specs(payload["template_id"], payload["name"])
    # Remove a newly introduced model default to model a genuine older input.
    for spec in specs:
        spec.pop("active_electrons", None)
    group = store.create_experiment(payload, specs)
    original_jobs = []
    for index in range(3):
        job = store.claim()
        store.transition(job["id"], "succeeded", result=synthetic_result(job["spec"], index))
        original_jobs.append(store.get(job["id"]))
    with store.connection() as db:
        db.execute("ALTER TABLE experiments DROP COLUMN definition")
    restored = Store(tmp_path)
    record, jobs = restored.experiment_bundle(group["id"])
    assert jobs == original_jobs
    assert record["definition"] is None
    assert record["request_payload"] == payload
    report = summarize(record, jobs)
    assert report["status"] == "completed"
    assert "active_electrons" not in report["definition"]["expected_specs"][0]
    assert report["definition"]["values"] == ["sto-3g", "def2-svp", "def2-tzvp"]


def test_variable_water_length_previews_frozen_jobs_and_exports_match(tmp_path):
    import csv
    import io

    app = create_app(tmp_path)
    app.state.store = store = Store(tmp_path)
    client = TestClient(app)
    payload = {**request("water_angle_v1"), "oh_length_angstrom": 1.0234}
    query = {"oh_length_angstrom": 1.0234}
    preview = client.get("/api/experiments/templates", params=query).json()
    angle = next(item for item in preview if item["variable"] == "bond_angle")
    assert "1.0234 Å" in angle["description"] and "Basis Set Exchange" in angle["description"]
    assert [item for item in preview if item["variable"] != "bond_angle"] == [
        item for item in templates() if item["variable"] != "bond_angle"
    ]
    specs = build_specs("water_angle_v1", payload["name"], **query)
    for spec in specs:
        for atom in spec["atoms"][1:]:
            assert np.linalg.norm(atom["position"]) == pytest.approx(1.0234, abs=1e-8)
    group = store.create_experiment(payload, specs)
    detail = client.get(f"/api/experiments/{group['id']}").json()
    assert detail["definition"]["expected_specs"] == specs
    assert detail["definition"]["oh_length_angstrom"] == 1.0234
    assert detail["base_spec"]["atoms"] == angle["fixed_spec"]["atoms"]
    content = client.get(f"/api/experiments/{group['id']}/export?format=csv").text
    rows = list(csv.DictReader(io.StringIO(content)))
    assert len(rows) == 8
    assert all(row["oh_length_angstrom"] == "1.0234" and row["basis_source"] == "Basis Set Exchange"
               for row in rows)
    for invalid in [0, 0.69, 1.501, 1.12345]:
        assert client.get("/api/experiments/templates", params={"oh_length_angstrom": invalid}).status_code == 422
        assert client.post("/api/experiments", json={**payload, "oh_length_angstrom": invalid}).status_code == 422
    assert client.post("/api/experiments", json={**request("water_basis_v1"), **query}).status_code == 422


@pytest.mark.parametrize("template_id", TEMPLATES)
def test_api_serializes_frozen_template_order_and_periodic_artifacts(tmp_path, template_id):
    # No worker is started in this API serialization test; numerical execution
    # is checked separately below and in the engine-specific science tests.
    app = create_app(tmp_path)
    app.state.store = store = Store(tmp_path)
    payload = request(template_id)
    group = store.create_experiment(payload, build_specs(template_id, payload["name"]))
    client = TestClient(app)
    detail = client.get(f"/api/experiments/{group['id']}").json()
    assert detail["variable"] == TEMPLATES[template_id][0]
    assert detail["values"] == TEMPLATES[template_id][1]
    assert detail["status"] == "queued"
    assert len(detail["jobs"]) == len(detail["values"])
    first_job = detail["jobs"][0]
    (store.job_dir(first_job["id"]) / "periodic_basis.json").write_text('{"test_fixture": true}')
    exported = client.get(f"/api/experiments/{group['id']}/export?format=json").json()
    assert exported["definition"] == detail["definition"]
    assert exported["job_artifacts"][first_job["id"]]["periodic_basis.json"] == {"test_fixture": True}
    csv = client.get(f"/api/experiments/{group['id']}/export?format=csv")
    assert csv.status_code == 200
    assert "energy_per_atom_hartree" in csv.text and "comparison_note" in csv.text


@pytest.mark.science
@pytest.mark.parametrize("template_id,index", [
    ("water_grid_v1", 0), ("water_grid_v1", 2),
    ("water_functional_v1", 1), ("water_functional_v1", 2),
    ("water_angle_v1", 3), ("water_angle_v1", 7),
    ("hydrogen_dissociation_v1", 0), ("hydrogen_dissociation_v1", 4),
])
def test_real_extended_molecular_samples_match_exact_direct_engine(tmp_path, template_id, index):
    from quantum_lab.engines.molecular import run

    lib.num_threads(1)
    spec = build_specs(template_id, "Numerical sample")[index]
    result = run(spec, lambda *_: None, tmp_path)
    assert result["converged"] and result["scf_converged"]
    saved = json.loads((tmp_path / "basis.json").read_text())
    mol = gto.M(atom=[(atom["symbol"], atom["position"]) for atom in spec["atoms"]],
                basis=saved["resolved_pyscf_basis"], ecp=saved["resolved_pyscf_ecp"],
                unit="Angstrom", charge=spec["charge"], spin=spec["spin"], verbose=0)
    direct = dft.RKS(mol) if spec["method"] == "DFT" else scf.RHF(mol)
    if spec["method"] == "DFT":
        direct.xc = spec["functional"]
        direct.grids.level = spec["grid_level"]
    direct.conv_tol, direct.max_cycle = spec["conv_tol"], spec["max_cycle"]
    direct.kernel()
    assert direct.converged
    assert abs(result["energy_hartree"] - direct.e_tot) < 1e-8
    record, jobs = fixture(template_id)
    jobs[index]["result"] = result
    # Replace the deliberately synthetic provenance in other rows with the
    # actual signature; their energies remain only summary fixtures here.
    for job in jobs:
        job["result"]["engine"] = result["engine"]
        job["result"]["provenance"] = result["provenance"]
    assert summarize(record, jobs)["rows"][index]["comparable"]


@pytest.mark.science
@pytest.mark.parametrize("template_id", [
    "hydrogen_dissociation_v1", "diamond_mesh_v1", "diamond_kmesh_v1", "water_correlation_v1",
])
def test_real_extended_experiment_completes_on_durable_queue(tmp_path, template_id):
    """Execute each control setting, including the largest periodic preset."""
    with TestClient(create_app(tmp_path)) as client:
        payload = request(template_id)
        response = client.post("/api/experiments", json=payload)
        assert response.status_code == 201, response.text
        experiment_id = response.json()["id"]
        deadline = time.monotonic() + 180
        while True:
            report = client.get(f"/api/experiments/{experiment_id}").json()
            if report["status"] not in {"queued", "running"}:
                break
            assert time.monotonic() < deadline, report
            time.sleep(0.1)
        assert report["status"] == "completed", report
        assert report["analysis"]["comparable"]
        assert report["total_jobs"] == len(TEMPLATES[template_id][1])
        for row, job in zip(report["rows"], report["jobs"], strict=True):
            assert row["energy_hartree"] == job["result"]["energy_hartree"]
            assert row["iteration_count"] > 0
            assert row["basis_functions"] > 0
            assert row["elapsed_seconds"] > 0
            assert row["energy_per_atom_hartree"] == pytest.approx(
                row["energy_hartree"] / len(job["spec"]["atoms"]), abs=1e-12)
        if template_id == "hydrogen_dissociation_v1":
            minimum = min(report["rows"], key=lambda row: row["energy_hartree"])
            assert minimum["value"] == 0.74
            assert report["analysis"]["energy_trend"] == "mixed"
        if template_id == "water_correlation_v1":
            assert [job["result"]["method"] for job in report["jobs"]] == ["HF", "MP2", "CCSD"]
            assert report["jobs"][1]["result"]["correlation"]["converged"]
        retried = client.post("/api/experiments", json=payload).json()
        assert retried["id"] == experiment_id
        assert len(client.get("/api/jobs").json()) == report["total_jobs"]


@pytest.mark.parametrize("template_id", ["water_grid_v1", "diamond_mesh_v1", "diamond_kmesh_v1"])
def test_grid_prediction_can_follow_either_reversal_without_selecting_an_optimal_grid(template_id):
    record, jobs = fixture(template_id)
    choices = {entry["id"] for entry in record["definition"]["predictions"]}
    assert choices == {"lower", "higher", "valley", "peak", "unsure"}
    for middle, expected in [(-10.001, "valley"), (-9.999, "peak")]:
        for job, energy in zip(jobs, [-10, middle, -10.0001], strict=True):
            job["result"]["energy_hartree"] = energy
        for choice in choices:
            analysis = summarize({**record, "prediction": choice}, jobs)["analysis"]
            assert analysis["turning_pattern"] == expected
            assert analysis["prediction_matches"] is (None if choice == "unsure" else choice == expected)
            assert any(m["kind"] == "observation" and "가장 낮은 값이 나온 격자" in m["text"]
                       for m in analysis["messages"])
    jobs[1]["status"] = "unconverged"
    analysis = summarize({**record, "prediction": "valley"}, jobs)["analysis"]
    assert analysis["turning_pattern"] is None and analysis["prediction_matches"] is None


@pytest.mark.parametrize("deltas,shape", [
    ([-1, 1, 1, 1], "valley"), ([1, 1, -1, -1], "peak"),
    ([-1, 1, -1, 1], None), ([-1, 0, 1, 1], None), ([1, 1, 1, 1], None),
])
def test_signed_turning_prediction_needs_one_strict_reversal_and_complete_samples(deltas, shape):
    record, jobs = fixture("hydrogen_dissociation_v1")
    for job, energy in zip(jobs, np.cumsum([0, *deltas]), strict=True):
        job["result"]["energy_hartree"] = float(energy)
    for prediction in ["valley", "peak"]:
        report = summarize({**record, "prediction": prediction}, jobs)
        assert report["analysis"]["turning_pattern"] == shape
        assert report["analysis"]["prediction_matches"] is (prediction == shape)
    jobs[1]["status"] = "unconverged"
    analysis = summarize({**record, "prediction": "valley"}, jobs)["analysis"]
    assert analysis["prediction_matches"] is None and analysis["turning_pattern"] is None


def test_water_reference_deltas_and_dipoles_require_compatible_rows():
    record, jobs = fixture("water_angle_v1")
    for job in jobs:
        job["result"]["dipole_debye"] = [0.0, 3.0, 4.0]
    rows = summarize(record, jobs)["rows"]
    assert rows[0]["dipole_magnitude_debye"] == 5.0
    assert rows[3]["delta_vs_104_5_kj_mol"] == 0.0
    assert rows[4]["delta_vs_104_5_kj_mol"] == pytest.approx(-262.55, abs=0.001)
    jobs[3]["status"] = "cancelled"
    partial = summarize(record, jobs)
    assert all(row["delta_vs_104_5_kj_mol"] is None for row in partial["rows"])
    assert partial["rows"][3]["dipole_magnitude_debye"] is None
    jobs[2]["result"]["engine"]["version"] = "mismatch"
    assert all(row["dipole_magnitude_debye"] is None for row in summarize(record, jobs)["rows"])


def test_functional_prediction_compares_magnitudes_and_withholds_ties_or_missing_data():
    record, jobs = fixture("water_functional_v1")
    record["prediction"] = "dipole_pbe0"
    for job, x in zip(jobs, [1.937, -2.0109, 1.9828], strict=True):
        job["result"]["dipole_debye"] = [x, 0, 0]
    report = summarize(record, jobs)
    assert report["analysis"]["prediction_matches"] is True
    assert "PBE0" in str(report["analysis"]["messages"])
    assert summarize({**record, "prediction": "lower"}, jobs)["analysis"]["prediction_matches"] is None
    for vector in [[2.0109, 0, 0], [np.nan, 0, 0], None]:
        jobs[2]["result"]["dipole_debye"] = vector
        assert summarize(record, jobs)["analysis"]["prediction_matches"] is None
