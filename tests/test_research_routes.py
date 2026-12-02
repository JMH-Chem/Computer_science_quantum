import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError

from quantum_lab.api import create_app
from quantum_lab.models import JobSpec


def test_research_fields_preserve_older_inputs_and_check_metal_occupations():
    h2 = {"atoms": [{"symbol": "H", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, .74]}]}
    baseline = JobSpec.model_validate(h2).model_dump(mode="json")
    assert not ({"solvent", "dispersion", "crystal_engine", "qe_smearing_ev"} & baseline.keys())
    assert JobSpec.model_validate({**h2, "solvent": "water"}).model_dump(mode="json")["solvent"] == "water"
    assert JobSpec.model_validate({**h2, "solvent": "water", "task": "optimize"}).solvent == "water"
    with pytest.raises(ValidationError, match="용매·분산 보정"):
        JobSpec.model_validate({**h2, "solvent": "water", "task": "frequencies"})

    metal = {"domain": "crystal", "crystal_engine": "espresso", "method": "DFT",
             "atoms": [{"symbol": "Na", "position": [0, 0, 0]}],
             "lattice": [[3, 0, 0], [0, 3, 0], [0, 0, 3]]}
    with pytest.raises(ValidationError, match="홀짝"):
        JobSpec.model_validate(metal)
    assert JobSpec.model_validate({**metal, "qe_smearing_ev": .2}).model_dump(mode="json")["qe_smearing_ev"] == .2
    with pytest.raises(ValidationError, match="네 배"):
        JobSpec.model_validate({**metal, "qe_smearing_ev": .2, "qe_ecutrho_ry": 100})


def test_prepared_crystals_and_missing_external_engine_in_live_api(tmp_path, monkeypatch):
    monkeypatch.delenv("QUANTUM_LAB_QE_EXECUTABLE", raising=False)
    monkeypatch.delenv("QUANTUM_LAB_QE_PSEUDO_DIR", raising=False)
    with TestClient(create_app(tmp_path)) as client:
        assert not client.get("/api/catalog").json()["research"]["espresso"]["available"]
        source = next(example["spec"] for example in client.get("/api/examples").json() if example["id"] == "diamond")
        prepared = client.post("/api/structures/crystal-prepare", json={
            "atoms": source["atoms"], "lattice": source["lattice"],
            "operation": "supercell", "repeats": [2, 2, 1], "vacancy_index": 0,
        })
        assert prepared.status_code == 200
        assert len(prepared.json()["atoms"]) == 7
        rejected = client.post("/api/jobs", json={
            **source, **prepared.json(), "task": "single_point", "crystal_engine": "espresso",
        })
        assert rejected.status_code == 503
        assert client.get("/api/jobs").json() == []
