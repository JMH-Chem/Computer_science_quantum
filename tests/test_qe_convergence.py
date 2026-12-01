"""Durable QE series conditions and comparison rules without an external worker."""
import csv
import io
import json
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
from ase.units import Hartree
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantum_lab.api import create_app
from quantum_lab.jobs import JobManager
from quantum_lab.models import JobSpec
from quantum_lab.storage import Store


def crystal(**changes):
    return {
        "name": "User Si cell", "domain": "crystal", "task": "single_point", "method": "DFT",
        "crystal_engine": "espresso", "basis": "gth-dzvp",
        "atoms": [{"symbol": "Si", "position": [0, 0, 0]}, {"symbol": "Si", "position": [1.36, 1.36, 1.36]}],
        "lattice": [[0, 2.72, 2.72], [2.72, 0, 2.72], [2.72, 2.72, 0]],
        "kmesh": [4, 4, 1], **changes,
    }


def request_body(**changes):
    return {
        "request_id": str(uuid.uuid4()), "base_spec": crystal(),
        "variable": "kmesh", "values": [[2, 2, 1], [4, 4, 1], [6, 6, 1]], **changes,
    }


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr("quantum_lab.qe_convergence.availability", lambda: {"available": True})
    app = create_app(tmp_path)
    app.state.store = Store(tmp_path)
    app.state.manager = JobManager(app.state.store)
    return TestClient(app)


def measured(spec, energy, pseudo_hash="b", **changed_provenance):
    return {
        "energy_hartree": energy, "scf_converged": True, "converged": True, "method": "DFT", "task": "single_point",
        "lattice": spec["lattice"], "atoms": spec["atoms"],
        "engine": {"name": "Quantum ESPRESSO PWscf", "version": "test-engine"},
        "provenance": {
            "functional": "PBE", "basis": "plane waves", "kmesh": spec["kmesh"], "kpoint_offset": [0, 0, 0],
            "ecutwfc_ry": spec["qe_ecutwfc_ry"], "ecutrho_ry": spec["qe_ecutrho_ry"],
            "conv_thr_ry": 2 * spec["conv_tol"], "electron_maxstep": spec["max_cycle"],
            "occupations": "fixed", "smearing_ev": None, "boundary": "3D periodic supercell",
            "executable_sha256": "a" * 64, "pseudopotentials": {"Si": {"file": "Si.UPF", "sha256": pseudo_hash * 64}},
            **changed_provenance,
        },
    }


def test_kmesh_bounds_are_engine_specific():
    assert JobSpec.model_validate(crystal(kmesh=[16, 16, 2])).kmesh == (16, 16, 2)
    for mesh in ([0, 4, 1], [16, 16, 3], [17, 8, 1]):
        with pytest.raises(ValidationError, match="k점 격자"):
            JobSpec.model_validate(crystal(kmesh=mesh))
    assert JobSpec.model_validate(crystal(crystal_engine="pyscf")).kmesh == (4, 4, 1)
    with pytest.raises(ValidationError, match="PySCF"):
        JobSpec.model_validate(crystal(crystal_engine="pyscf", kmesh=[5, 4, 1]))


@pytest.mark.parametrize("changes", [
    {"values": [[2, 2, 1], [4, 1, 1]]},
    {"values": [[2, 2, 1], [2, 2, 1]]},
    {"values": [[1, 1, 1], [16, 16, 3]]},
    {"variable": "ecutwfc", "base_spec": crystal(qe_ecutrho_ry=120), "values": [20, 40]},
    {"variable": "ecutrho", "values": [160, 159]},
    {"base_spec": crystal(task="cell_optimize")},
    {"criterion_mev_atom": 0},
])
def test_invalid_series_never_publishes_partial_jobs(client, changes):
    assert client.post("/api/qe-convergence", json=request_body(**changes)).status_code == 422
    assert client.get("/api/jobs").json() == []


def test_queue_retries_clear_deltas_for_changed_identity_export_and_scope(client):
    body = request_body(criterion_mev_atom=0.8)
    with ThreadPoolExecutor(max_workers=3) as pool:
        responses = list(pool.map(lambda _: client.post("/api/qe-convergence", json=body), range(3)))
    assert all(response.status_code == 201 for response in responses)
    created = responses[0].json()
    route = f'/api/qe-convergence/{created["id"]}'
    assert {response.json()["id"] for response in responses} == {created["id"]}
    assert len(client.get("/api/jobs").json()) == 3
    assert client.post("/api/qe-convergence", json={**body, "criterion_mev_atom": 1}).status_code == 409
    assert client.get("/api/experiments").json() == []
    assert client.post(f'/api/experiments/{created["id"]}/cancel').status_code == 404
    assert [row["spec"]["kmesh"] for row in created["rows"]] == body["values"]
    store = client.app.state.store
    for row, energy, pseudo_hash in zip(created["rows"], [-7.8, -7.80005, -7.80006], ["b", "b", "c"], strict=True):
        assert store.transition(row["job_id"], "succeeded", allowed=("queued",),
                                result=measured(row["spec"], energy, pseudo_hash))
    result = client.get(route).json()
    assert not result["active"]
    first, second, third = result["rows"]
    assert first["delta_previous_mev_atom"] is None
    assert second["delta_previous_mev_atom"] == pytest.approx(-0.00005 * Hartree * 1000 / 2)
    assert second["within_criterion"] is True
    assert third["energy_hartree"] == -7.80006
    assert third["delta_previous_mev_atom"] is None and "UPF" in third["comparison_note"]
    assert result["last_step_within_criterion"] is None
    assert client.get("/api/qe-convergence").json()[0]["id"] == result["id"]
    response = client.get(route + "/export")
    rows = list(csv.DictReader(io.StringIO(response.text)))
    assert json.loads(rows[0]["input_spec_json"])["lattice"] == body["base_spec"]["lattice"]
    assert json.loads(rows[2]["provenance_json"])["pseudopotentials"]["Si"]["sha256"] == "c" * 64
    assert rows[2]["structure_sha256"] == rows[0]["structure_sha256"] == result["structure_sha256"]


def test_only_adjacent_completed_jobs_contribute_deltas(client):
    result = client.post("/api/qe-convergence", json=request_body(variable="ecutwfc", values=[20, 40, 60])).json()
    store = client.app.state.store
    route = f'/api/qe-convergence/{result["id"]}'
    for index, row in enumerate(result["rows"]):
        assert row["spec"]["qe_ecutrho_ry"] == 320
        assert row["spec"]["qe_ecutwfc_ry"] == [20, 40, 60][index]
        store.transition(row["job_id"], "unconverged" if index == 1 else "succeeded",
                         allowed=("queued",), result=measured(row["spec"], -7.8 - .001 * index))
    final = client.get(route).json()
    assert all(row["delta_previous_mev_atom"] is None for row in final["rows"])
    assert final["last_step_within_criterion"] is None
    queued = client.post("/api/qe-convergence", json=request_body(variable="ecutrho", values=[160, 320])).json()
    assert [row["spec"]["qe_ecutwfc_ry"] for row in queued["rows"]] == [40, 40]
    cancelled = client.post(f'/api/qe-convergence/{queued["id"]}/cancel').json()
    assert [row["status"] for row in cancelled["rows"]] == ["cancelled", "cancelled"]


def test_returned_structure_accepts_periodic_images_and_rejects_moved_atoms(client):
    created = client.post("/api/qe-convergence", json=request_body()).json()
    store = client.app.state.store
    for index, row in enumerate(created["rows"]):
        saved = row["spec"]
        result = measured(saved, -7.8 - index * 0.00001)
        result["atoms"] = [*saved["atoms"]]
        result["atoms"][0] = {"symbol": "Si", "position": [1e-8, 2.72 - 2e-8, 2.72 + 1e-8]}
        if index == 2:
            result["atoms"][0]["position"][0] = 3e-5
        store.transition(row["job_id"], "succeeded", allowed=("queued",), result=result)
    final = client.get(f'/api/qe-convergence/{created["id"]}').json()
    assert final["rows"][1]["within_criterion"] is True
    assert final["rows"][2]["delta_previous_mev_atom"] is None
    assert "원자 좌표" in final["rows"][2]["comparison_note"]
