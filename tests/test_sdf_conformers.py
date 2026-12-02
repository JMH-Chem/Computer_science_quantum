import csv
import hashlib
import io
import json
import time
from copy import deepcopy
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from rdkit import Chem

from quantum_lab.api import create_app
from quantum_lab.conformer_batches import HARTREE_KCAL_MOL, TEMPLATE_ID
from quantum_lab.jobs import JobManager
from quantum_lab.models import JobSpec
from quantum_lab.storage import Store, dumps
from quantum_lab.structure_prepare import StructurePrepareInput, prepare_structure


def sdf_record(name, symbols, positions, *, smiles="[H][H]", is_3d=True, force_v3000=False):
    params = Chem.SmilesParserParams()
    params.removeHs = False
    molecule = Chem.MolFromSmiles(smiles, params)
    assert [atom.GetSymbol() for atom in molecule.GetAtoms()] == symbols
    conformer = Chem.Conformer(len(symbols))
    conformer.Set3D(is_3d)
    for index, position in enumerate(positions):
        conformer.SetAtomPosition(index, position)
    molecule.AddConformer(conformer)
    molecule.SetProp("_Name", name)
    return Chem.MolToMolBlock(molecule, forceV3000=force_v3000) + "$$$$\n"


def hydrogen_record(name, distance, *, start=(0, 0, 0), is_3d=True):
    x, y, z = start
    end = (x, y, z + distance) if is_3d else (x + distance, y, z)
    return sdf_record(name, ["H", "H"], [start, end], is_3d=is_3d)


def sdf_input(content):
    return {"format": "sdf", "filename": "hydrogen-scan.sdf", "content": content}


def exported_molecules(client, endpoint):
    response = client.get(f"{endpoint}/export?format=sdf")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"] == "chemical/x-mdl-sdfile"
    assert response.headers["content-disposition"].endswith('.sdf"')
    return list(Chem.ForwardSDMolSupplier(io.BytesIO(response.content), removeHs=False, strictParsing=True))


def batch_input(preparation, preview):
    return {
        "request_id": str(uuid4()),
        "name": "SDF hydrogen scan",
        "preparation": preparation,
        "preview_fingerprint": preview["fingerprint"],
        "base_spec": {
            "name": "base",
            "atoms": preview["conformers"][0]["atoms"],
            "charge": preview["charge"],
            "spin": preview["spin"],
            "method": "HF",
            "basis": "sto-3g",
            "threads": 1,
            "memory_mb": 500,
        },
    }


def test_sdf_preserves_input_names_and_geometries_through_real_quantum_ranking(tmp_path):
    names = ["=긴 결합", '짧은 결합, "기준"']
    preparation = sdf_input(
        hydrogen_record(names[0], 1.50, start=(-0.1100, 0.0200, 0.1200))
        + hydrogen_record(names[1], 0.74, start=(0.1234, -0.4567, 0.0678)),
    )
    expected_atoms = [
        [
            {"symbol": "H", "position": [-0.1100, 0.0200, 0.1200]},
            {"symbol": "H", "position": [-0.1100, 0.0200, 1.6200]},
        ],
        [
            {"symbol": "H", "position": [0.1234, -0.4567, 0.0678]},
            {"symbol": "H", "position": [0.1234, -0.4567, 0.8078]},
        ],
    ]
    with TestClient(create_app(tmp_path)) as client:
        response = client.post("/api/structures/prepare", json=preparation)
        assert response.status_code == 200, response.text
        preview = response.json()
        assert preview["source"] == "sdf"
        assert preview["filename"] == preparation["filename"]
        assert preview["name"] == "hydrogen-scan"
        assert preview["source_sha256"] == hashlib.sha256(preparation["content"].encode("utf-8")).hexdigest()
        assert preview["smiles"] == "[H][H]"
        assert preview["charge"] == preview["spin"] == 0
        assert preview["graph_editable"] is False
        assert all(preview[key] is None for key in (
            "force_field", "seed", "requested_conformers", "embedded_conformers", "graph",
        ))
        candidates = preview["conformers"]
        assert [candidate["name"] for candidate in candidates] == names
        assert [candidate["atoms"] for candidate in candidates] == expected_atoms
        assert all(candidate["energy_kcal_mol"] is None for candidate in candidates)
        assert all(candidate["relative_energy_kcal_mol"] is None for candidate in candidates)
        assert client.post("/api/structures/prepare", json=preparation).json() == preview
        assert client.get("/api/jobs").json() == []

        request = batch_input(preparation, preview)
        wrong_fingerprint = {**request, "preview_fingerprint": "0" * 64}
        assert client.post("/api/conformer-batches", json=wrong_fingerprint).status_code == 409
        wrong_geometry = deepcopy(request)
        wrong_geometry["base_spec"]["atoms"][0]["position"][0] += 0.1
        assert client.post("/api/conformer-batches", json=wrong_geometry).status_code == 422
        assert client.get("/api/jobs").json() == []

        response = client.post("/api/conformer-batches", json=request)
        assert response.status_code == 201, response.text
        batch_id = response.json()["id"]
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

        assert batch["source"] == "sdf"
        assert batch["ranked_count"] == batch["candidate_count"] == 2, batch["rows"]
        assert [job["spec"]["atoms"] for job in batch["jobs"]] == expected_atoms
        for job, atoms in zip(batch["jobs"], expected_atoms, strict=True):
            for actual, expected in zip(job["result"]["atoms"], atoms, strict=True):
                assert actual["symbol"] == expected["symbol"]
                # PySCF reports its coordinates after converting from Bohr.
                assert actual["position"] == pytest.approx(expected["position"], rel=0, abs=1e-12)
        assert [job["spec"]["name"] for job in batch["jobs"]] == [
            f"{name} · 후보 {index}" for index, name in enumerate(names, 1)
        ]
        assert batch["definition"]["preview"] == preview
        long, short = batch["rows"]
        assert [row["candidate_name"] for row in batch["rows"]] == names
        assert all(row["force_field_energy_kcal_mol"] is None for row in batch["rows"])
        assert (long["rank"], short["rank"]) == (2, 1)
        assert long["energy_hartree"] == pytest.approx(-0.9108735553967229, abs=1e-9)
        assert short["energy_hartree"] == pytest.approx(-1.116759307507584, abs=1e-9)
        assert short["relative_energy_kcal_mol"] == 0
        assert long["relative_energy_kcal_mol"] == pytest.approx(
            (long["energy_hartree"] - short["energy_hartree"]) * HARTREE_KCAL_MOL,
        )
        for job, row, atoms in zip(batch["jobs"], batch["rows"], expected_atoms, strict=True):
            assert row["geometry_sha256"] == hashlib.sha256(dumps(atoms).encode()).hexdigest()
            artifact = client.get(f"/api/jobs/{job['id']}/artifacts/input.json")
            assert artifact.status_code == 200, artifact.text
            assert artifact.json() == job["spec"]

        exported_response = client.get(f"{endpoint}/export?format=json")
        assert exported_response.status_code == 200, exported_response.text
        exported = exported_response.json()
        assert exported["definition"]["preparation"]["content"] == preparation["content"]
        assert exported["definition"]["preview"] == preview
        assert exported["rows"] == batch["rows"]
        assert exported["definition"]["expected_specs"] == [job["spec"] for job in batch["jobs"]]

        csv_response = client.get(f"{endpoint}/export?format=csv")
        assert csv_response.status_code == 200, csv_response.text
        rows = list(csv.DictReader(io.StringIO(csv_response.text)))
        assert [row["source"] for row in rows] == ["sdf", "sdf"]
        assert [row["candidate_name"] for row in rows] == ["'" + names[0], names[1]]
        assert [int(row["rank"]) for row in rows] == [2, 1]
        assert [float(row["energy_hartree"]) for row in rows] == [long["energy_hartree"], short["energy_hartree"]]
        assert all(row["force_field_energy_kcal_mol"] == "" for row in rows)
        molecules = exported_molecules(client, endpoint)
        for mol, row, atoms in zip(molecules, batch["rows"], expected_atoms, strict=True):
            assert mol.GetProp("_Name") == row["candidate_name"]
            assert mol.GetProp("QUANTUM_LAB_BATCH_ID") == batch_id
            assert json.loads(mol.GetProp("QUANTUM_LAB_MODEL_JSON")) == {
                "method": "HF", "basis": "sto-3g", "restricted": True, "charge": 0, "spin": 0,
            }
            assert mol.GetProp("QUANTUM_LAB_JOB_ID") == row["job_id"]
            assert mol.GetProp("QUANTUM_LAB_STATUS") == "succeeded"
            assert int(mol.GetProp("QUANTUM_LAB_ORDINAL")) == row["ordinal"]
            assert int(mol.GetProp("QUANTUM_LAB_RANK")) == row["rank"]
            assert float(mol.GetProp("QUANTUM_LAB_ENERGY_HARTREE")) == row["energy_hartree"]
            assert float(mol.GetProp("QUANTUM_LAB_RELATIVE_ENERGY_KCAL_MOL")) == row["relative_energy_kcal_mol"]
            assert mol.GetConformer().GetPositions().tolist() == [atom["position"] for atom in atoms]
        assert client.post("/api/conformer-batches", json=request).json()["id"] == batch_id

    with TestClient(create_app(tmp_path)) as client:
        assert client.get(endpoint).json()["rows"] == batch["rows"]
        assert client.post("/api/conformer-batches", json=request).json()["id"] == batch_id


def test_sdf_accepts_reordered_atoms_and_preserves_each_order_and_untitled_name(tmp_path):
    first_title = "물 구조 " * 30 + "첫 후보"
    oxygen, hydrogen_a, hydrogen_b = (0, 0, 0.3), (0.757, 0, 0.887), (-0.757, 0, 0.887)
    preparation = {
        **sdf_input(
            sdf_record(first_title, ["O", "H", "H"], [oxygen, hydrogen_a, hydrogen_b], smiles="O([H])[H]")
            + sdf_record(
                "", ["H", "O", "H"], [hydrogen_b, oxygen, hydrogen_a], smiles="[H:12][O:99][H:11]",
                force_v3000=True,
            ).replace("$$$$", ">  <QUANTUM_LAB_RANK>\noriginal value\nsecond line\n\n$$$$"),
        ),
        "filename": "water.sd",
    }
    app = create_app(tmp_path)
    app.state.store = Store(tmp_path)
    app.state.manager = JobManager(app.state.store)
    client = TestClient(app)

    response = client.post("/api/structures/prepare", json=preparation)
    assert response.status_code == 200, response.text
    preview = response.json()
    assert preview["filename"] == "water.sd"
    assert [item["name"] for item in preview["conformers"]] == [first_title, ""]
    coordinates = [
        [{"symbol": symbol, "position": list(position)} for symbol, position in pairs]
        for pairs in [
            [("O", oxygen), ("H", hydrogen_a), ("H", hydrogen_b)],
            [("H", hydrogen_b), ("O", oxygen), ("H", hydrogen_a)],
        ]
    ]
    assert [candidate["atoms"] for candidate in preview["conformers"]] == coordinates

    request = batch_input(preparation, preview)
    created = client.post("/api/conformer-batches", json=request)
    assert created.status_code == 201, created.text
    batch = created.json()
    assert [row["candidate_name"] for row in batch["rows"]] == [first_title, ""]
    assert [job["spec"]["atoms"] for job in batch["jobs"]] == coordinates
    named, untitled = (job["spec"]["name"] for job in batch["jobs"])
    assert len(named) <= 120 and named.startswith("물 구조") and named.endswith(" · 후보 1")
    assert untitled == request["name"] + " · 후보 2"
    first = app.state.store.claim()
    app.state.store.transition(first["id"], "unconverged", result={"energy_hartree": -5.0})
    molecules = exported_molecules(client, f"/api/conformer-batches/{batch['id']}")
    for mol, atoms, status in zip(molecules, coordinates, ["unconverged", "queued"], strict=True):
        assert [atom.GetSymbol() for atom in mol.GetAtoms()] == [atom["symbol"] for atom in atoms]
        assert mol.GetConformer().GetPositions().tolist() == [atom["position"] for atom in atoms]
        assert mol.GetProp("QUANTUM_LAB_2_STATUS") == status
        assert mol.HasProp("QUANTUM_LAB_2_COMPARISON_NOTE")
        for key in ("RANK", "ENERGY_HARTREE", "RELATIVE_ENERGY_KCAL_MOL"):
            assert not mol.HasProp("QUANTUM_LAB_2_" + key)
    assert not molecules[0].HasProp("QUANTUM_LAB_RANK")
    assert molecules[1].GetProp("QUANTUM_LAB_RANK") == "original value\nsecond line"
    assert molecules[1].GetProp("_Name") == ""
    assert [atom.GetAtomMapNum() for atom in molecules[1].GetAtoms()] == [12, 99, 11]


def test_sdf_single_record_and_twelve_record_limit(tmp_path):
    records = [hydrogen_record(f"H2 {i}", 0.70 + i / 100) for i in range(13)]
    with TestClient(create_app(tmp_path)) as client:
        single = sdf_input(records[0])
        response = client.post("/api/structures/prepare", json=single)
        assert response.status_code == 200, response.text
        preview = response.json()
        assert len(preview["conformers"]) == 1
        assert client.post("/api/conformer-batches", json=batch_input(single, preview)).status_code == 422

        accepted = client.post("/api/structures/prepare", json=sdf_input("".join(records[:12])))
        assert accepted.status_code == 200, accepted.text
        assert [row["name"] for row in accepted.json()["conformers"]] == [f"H2 {i}" for i in range(12)]
        assert client.post("/api/structures/prepare", json=sdf_input("".join(records))).status_code == 422
        assert client.get("/api/jobs").json() == []


def test_sdf_v3000_crlf_and_utf8_bom_preserve_source_checksum(tmp_path):
    record = sdf_record("수소 V3000", ["H", "H"], [(0, 0, 0), (0, 0, 0.74)], force_v3000=True)
    content = "\ufeff" + record.replace("\n", "\r\n")
    with TestClient(create_app(tmp_path)) as client:
        preview = client.post("/api/structures/prepare", json=sdf_input(content))
        assert preview.status_code == 200, preview.text
        assert preview.json()["source_sha256"] == hashlib.sha256(content.encode("utf-8")).hexdigest()
        assert preview.json()["conformers"][0]["name"] == "수소 V3000"
        too_many_atoms = content.replace("M  V30 COUNTS 2 1", "M  V30 COUNTS 201 1")
        assert too_many_atoms != content
        response = client.post("/api/structures/prepare", json=sdf_input(too_many_atoms))
        assert response.status_code == 422, response.text
        assert "원자는 1~200개" in response.json()["detail"]


@pytest.mark.parametrize("case", [
    "malformed", "malformed-after-valid", "2d", "implicit-hydrogens", "overlap", "different-molecule",
])
def test_invalid_sdf_rejected_without_partial_preview_or_jobs(tmp_path, case):
    valid = hydrogen_record("H2", 0.74)
    content = {
        "malformed": "not an SDF record\n$$$$\n",
        "malformed-after-valid": valid + "not an SDF record\n$$$$\n",
        "2d": hydrogen_record("2D H2", 0.74, is_3d=False),
        "implicit-hydrogens": sdf_record("O without its hydrogens", ["O"], [(0, 0, 0.2)], smiles="O"),
        "overlap": hydrogen_record("coincident H2", 0, start=(0, 0, 0.1)),
        "different-molecule": valid + sdf_record("He", ["He"], [(0, 0, 0.2)], smiles="[He]"),
    }[case]
    with TestClient(create_app(tmp_path)) as client:
        response = client.post("/api/structures/prepare", json=sdf_input(content))
        assert response.status_code == 422, response.text
        assert response.json()["detail"]
        assert client.get("/api/jobs").json() == []


@pytest.mark.parametrize("filename", ["../../water.sdf", "C:\\water.sdf", "water\n.sdf", "water.xyz"])
def test_sdf_rejects_unsafe_or_unrecognized_filenames(tmp_path, filename):
    preparation = {**sdf_input(hydrogen_record("H2", 0.74)), "filename": filename}
    with TestClient(create_app(tmp_path)) as client:
        response = client.post("/api/structures/prepare", json=preparation)
        assert response.status_code == 422, response.text
        assert client.get("/api/jobs").json() == []


def test_sdf_payload_over_two_mib_is_rejected(tmp_path):
    valid = hydrogen_record("H2", 0.74)
    # Korean text distinguishes the UTF-8 byte budget from a character budget.
    large_field = ">  <NOTE>\n" + ("가" * (2 * 1024 * 1024 // 3)) + "\n\n"
    content = valid.replace("$$$$", large_field + "$$$$")
    assert len(content) < 2 * 1024 * 1024 < len(content.encode("utf-8"))
    with TestClient(create_app(tmp_path)) as client:
        response = client.post("/api/structures/prepare", json=sdf_input(content))
        assert response.status_code == 422, response.text[:300]
        assert client.get("/api/jobs").json() == []


def test_stored_v1_rdkit_batch_without_sdf_metadata_remains_readable(tmp_path):
    preparation = StructurePrepareInput(format="smiles", content="C[C@H](O)CCC", conformers=8)
    preview = prepare_structure(preparation)
    classic_keys = (
        "name", "smiles", "charge", "spin", "rdkit_version", "force_field", "seed",
        "requested_conformers", "embedded_conformers", "graph_editable", "graph", "fingerprint",
    )
    classic_preview = {key: preview[key] for key in classic_keys}
    classic_preview["conformers"] = [
        {key: candidate[key] for key in ("atoms", "energy_kcal_mol", "relative_energy_kcal_mol")}
        for candidate in preview["conformers"]
    ]
    assert len(classic_preview["conformers"]) >= 2
    specs = [
        JobSpec(name=f"Stored batch · 후보 {index}", atoms=candidate["atoms"]).model_dump(mode="json")
        for index, candidate in enumerate(classic_preview["conformers"], 1)
    ]
    definition = {
        "version": 1,
        "workflow": "fixed_geometry_single_point",
        "preparation": preparation.model_dump(mode="json"),
        "preview": classic_preview,
        "expected_specs": specs,
        "geometry_sha256": [hashlib.sha256(dumps(spec["atoms"]).encode()).hexdigest() for spec in specs],
    }
    store = Store(tmp_path)
    record = store.create_experiment(
        {
            "template_id": TEMPLATE_ID, "prediction": "unsure",
            "request_id": str(uuid4()), "name": "Stored batch",
        },
        specs,
        definition=definition,
    )
    app = create_app(tmp_path)
    app.state.store = Store(tmp_path)
    client = TestClient(app)
    endpoint = f"/api/conformer-batches/{record['id']}"
    response = client.get(endpoint)
    assert response.status_code == 200, response.text
    batch = response.json()
    assert batch["source"] == "rdkit"
    assert batch["definition"] == definition
    assert [job["spec"] for job in batch["jobs"]] == specs
    assert batch["ranked_count"] == 0
    ranking = client.get(f"{endpoint}/export?format=csv")
    assert ranking.status_code == 200, ranking.text
    rows = list(csv.DictReader(io.StringIO(ranking.text)))
    assert [row["geometry_sha256"] for row in rows] == definition["geometry_sha256"]
    assert all(row["source"] == "rdkit" and row["candidate_name"] == "" for row in rows)
    assert all(row["rank"] == "" and row["force_field_energy_kcal_mol"] for row in rows)
    for mol, spec in zip(exported_molecules(client, endpoint), specs, strict=True):
        assert Chem.MolToSmiles(Chem.RemoveHs(mol), isomericSmiles=True) == classic_preview["smiles"]
        assert [atom.GetSymbol() for atom in mol.GetAtoms()] == [atom["symbol"] for atom in spec["atoms"]]
        assert mol.GetProp("_Name") == spec["name"]
        assert mol.GetProp("QUANTUM_LAB_STATUS") == "queued"
        for position, atom in zip(mol.GetConformer().GetPositions(), spec["atoms"], strict=True):
            assert position == pytest.approx(atom["position"], abs=1e-12, rel=0)
