import csv
import io
import time
from copy import deepcopy
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import quantum_lab.conformer_batches as conformers
from quantum_lab.api import create_app
from quantum_lab.jobs import JobManager
from quantum_lab.storage import Store


def requested_batch(client):
    preparation = {"format": "smiles", "content": "CCCC", "conformers": 8, "seed": 72413}
    response = client.post("/api/structures/prepare", json=preparation)
    assert response.status_code == 200, response.text
    preview = response.json()
    assert len(preview["conformers"]) >= 2
    return {
        "name": "Butane conformers",
        "request_id": str(uuid4()),
        "preparation": preparation,
        "preview_fingerprint": preview["fingerprint"],
        "base_spec": {
            "name": "draft", "atoms": preview["conformers"][0]["atoms"],
            "basis": "sto-3g", "threads": 1, "memory_mb": 500,
        },
    }, preview


def test_butane_quantum_energies_use_frozen_geometries_and_survive_restart(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        request, preview = requested_batch(client)
        created = client.post("/api/conformer-batches", json=request)
        assert created.status_code == 201, created.text
        batch_id = created.json()["id"]
        endpoint = f"/api/conformer-batches/{batch_id}"
        deadline = time.monotonic() + 40
        while True:
            response = client.get(endpoint)
            assert response.status_code == 200, response.text
            batch = response.json()
            if not batch["active"]:
                break
            assert time.monotonic() < deadline, batch["rows"]
            time.sleep(0.10)

        assert batch["ranked_count"] == batch["candidate_count"] == len(preview["conformers"]), batch["rows"]
        assert batch["definition"]["preview"] == preview
        assert all(
            job["spec"]["atoms"] == candidate["atoms"]
            for job, candidate in zip(batch["jobs"], preview["conformers"], strict=True)
        )
        rows = sorted(batch["rows"], key=lambda row: row["rank"])
        assert [row["energy_hartree"] for row in rows] == sorted(row["energy_hartree"] for row in rows)
        assert rows[0]["relative_energy_kcal_mol"] == 0
        assert rows[-1]["relative_energy_kcal_mol"] > 0.1
        assert rows[-1]["relative_energy_kcal_mol"] == pytest.approx(
            (rows[-1]["energy_hartree"] - rows[0]["energy_hartree"]) * conformers.HARTREE_KCAL_MOL,
        )

        record, jobs = client.app.state.store.experiment_bundle(batch_id)
        mismatched = deepcopy(jobs[1])
        mismatched["result"]["atoms"][0]["position"][0] += 0.1
        partial = conformers.summarize_batch(record, [jobs[0], mismatched])
        assert partial["ranked_count"] == 1
        assert partial["rows"][0]["relative_energy_kcal_mol"] == 0
        assert partial["rows"][1]["rank"] is None
        assert "좌표" in partial["rows"][1]["comparison_note"]

        exported = client.get(f"{endpoint}/export").json()
        assert exported["definition"]["expected_specs"] == [job["spec"] for job in batch["jobs"]]
        assert all("basis.json" in definitions for definitions in exported["job_artifacts"].values())
        assert all(job["result"]["run_environment"]["source_sha256"] for job in exported["jobs"])
        csv_rows = list(csv.DictReader(io.StringIO(client.get(f"{endpoint}/export?format=csv").text)))
        assert {int(row["rank"]) for row in csv_rows} == set(range(1, len(rows) + 1))
        assert [row["geometry_sha256"] for row in csv_rows] == batch["definition"]["geometry_sha256"]
        assert client.get("/api/experiments").json() == []
        assert client.post(f"/api/experiments/{batch_id}/cancel").status_code == 404

    with TestClient(create_app(tmp_path)) as client:
        assert client.get(endpoint).json()["rows"] == batch["rows"]
        assert client.get("/api/conformer-batches").json()[0]["id"] == batch_id
        assert client.post("/api/conformer-batches", json=request).json()["id"] == batch_id


def test_batch_conflict_partial_results_and_retries_preserve_original_inputs(tmp_path, monkeypatch):
    app = create_app(tmp_path)
    app.state.store = store = Store(tmp_path)
    app.state.manager = JobManager(store)
    client = TestClient(app)
    request, _ = requested_batch(client)
    wrong_digest = {**request, "preview_fingerprint": "0" * 64}
    assert client.post("/api/conformer-batches", json=wrong_digest).status_code == 409
    wrong_geometry = deepcopy(request)
    wrong_geometry["base_spec"]["atoms"][0]["position"][0] += 0.1
    assert client.post("/api/conformer-batches", json=wrong_geometry).status_code == 422
    assert store.list() == []

    created = client.post("/api/conformer-batches", json=request)
    assert created.status_code == 201, created.text
    batch = created.json()
    endpoint = f"/api/conformer-batches/{batch['id']}"
    assert batch["active"] and batch["ranked_count"] == 0
    assert all(row["rank"] is None for row in batch["rows"])

    def no_regeneration(*_):
        pytest.fail("Replaying a persisted request should use its frozen definition")

    monkeypatch.setattr(conformers, "prepare_structure", no_regeneration)
    assert client.post("/api/conformer-batches", json=request).json()["id"] == batch["id"]
    changed = {**request, "name": "Different with same request ID"}
    assert client.post("/api/conformer-batches", json=changed).status_code == 409
    retry_request = {"request_id": str(uuid4())}
    assert client.post(f"{endpoint}/retry", json=retry_request).status_code == 409

    first = store.claim()
    store.transition(first["id"], "failed", error="=untrusted error")
    assert client.get(endpoint).json()["rows"][0]["error"] == "=untrusted error"
    csv_text = client.get(f"{endpoint}/export?format=csv").text
    assert "'=untrusted error" in csv_text
    stopped = client.post(f"{endpoint}/cancel").json()
    assert not stopped["active"] and stopped["rows"][0]["status"] == "failed"
    assert all(row["status"] == "cancelled" for row in stopped["rows"][1:])

    retried = client.post(f"{endpoint}/retry", json=retry_request)
    assert retried.status_code == 201, retried.text
    fresh = retried.json()
    assert fresh["retry_of"] == batch["id"]
    assert fresh["id"] != batch["id"]
    assert fresh["definition"]["expected_specs"] == batch["definition"]["expected_specs"]
    assert fresh["definition"]["geometry_sha256"] == batch["definition"]["geometry_sha256"]
    assert client.post(f"{endpoint}/retry", json=retry_request).json()["id"] == fresh["id"]
    assert len(store.list()) == 2 * batch["candidate_count"]


@pytest.mark.science
def test_corrected_ranking_checks_returned_model_and_total(tmp_path):
    from quantum_lab.engines.molecular import run
    from quantum_lab.models import JobSpec
    from quantum_lab.provenance import execution_environment

    request = JobSpec(
        atoms=[{"symbol": "H", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, 0.74]}],
        threads=1, method="DFT", functional="PBE", dispersion="d3bj", solvent="water",
    ).model_dump(mode="json")
    result = run(request, lambda *_: None, tmp_path)
    result["run_environment"] = execution_environment()
    job = {"status": "succeeded", "spec": request}
    assert conformers._unranked_reason(job, request, result) is None
    for incompatible in (
        {**result, "solvation": None},
        {**result, "dispersion": None},
        {**result, "solvation": {**result["solvation"], "solvent": "methanol"}},
        {**result, "energy_hartree": result["dispersion"]["energy_before_dispersion_hartree"]},
        {**result, "dispersion": {**result["dispersion"], "energy_hartree": 0.}},
    ):
        assert "보정" in conformers._unranked_reason(job, request, incompatible)
    different_epsilon = {**result, "solvation": {**result["solvation"], "dielectric_constant": 40}}
    assert conformers._model_signature(different_epsilon) != conformers._model_signature(result)
