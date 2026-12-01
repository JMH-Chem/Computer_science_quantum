import numpy as np
import pytest
from fastapi.testclient import TestClient

from quantum_lab.api import create_app
from quantum_lab.models import JobSpec
from quantum_lab.structure_prepare import StructurePrepareInput, prepare_structure


def test_local_name_and_smiles_api_preserve_atom_order_charge_and_geometry(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        names = client.get("/api/structures/names")
        assert names.status_code == 200
        assert any(item["name"] == "water" for item in names.json())
        water = client.post("/api/structures/prepare", json={"format": "name", "content": "물"})
        anion = client.post("/api/structures/prepare", json={"format": "smiles", "content": "[O-]C=O"})

    assert water.status_code == anion.status_code == 200
    atoms = water.json()["conformers"][0]["atoms"]
    assert [atom["symbol"] for atom in atoms] == ["O", "H", "H"]
    coords = np.array([atom["position"] for atom in atoms])
    bond_lengths = np.linalg.norm(coords[1:] - coords[0], axis=1)
    assert np.all((0.8 < bond_lengths) & (bond_lengths < 1.1))
    prepared = anion.json()
    assert (prepared["charge"], prepared["spin"]) == (-1, 0)
    assert [atom["symbol"] for atom in prepared["conformers"][0]["atoms"]] == ["O", "C", "O", "H"]
    spec = JobSpec(atoms=prepared["conformers"][0]["atoms"], charge=prepared["charge"], spin=prepared["spin"])
    assert spec.charge == -1


def test_same_seed_yields_the_same_ranked_butane_conformers():
    request = StructurePrepareInput(format="smiles", content="CCCC", conformers=12, seed=72413)
    result = prepare_structure(request)
    assert result == prepare_structure(request)
    assert result["force_field"] == "MMFF94s"
    assert 2 <= len(result["conformers"]) <= result["embedded_conformers"] <= result["requested_conformers"]
    relative = [conformer["relative_energy_kcal_mol"] for conformer in result["conformers"]]
    assert relative == sorted(relative)
    assert relative[0] == 0 and relative[-1] > 0.1


def test_graph_edit_preserves_atom_order_and_changes_bond_order():
    draft = {"format": "graph", "atoms": [{"symbol": "O"}, {"symbol": "C"}],
             "bonds": [{"begin": 0, "end": 1, "order": "double"}]}
    result = prepare_structure(StructurePrepareInput.model_validate(draft))
    assert result["smiles"] == "C=O"
    assert result["graph"]["bonds"] == draft["bonds"]
    assert [atom["symbol"] for atom in result["conformers"][0]["atoms"]] == ["O", "C", "H", "H"]


def test_stereospecified_smiles_keeps_stereochemistry_outside_graph_editor():
    result = prepare_structure(StructurePrepareInput(format="smiles", content="FC[C@H](O)Cl"))
    assert "@" in result["smiles"]
    assert not result["graph_editable"]


@pytest.mark.parametrize("input_data", [
    {"format": "name", "content": "unregistered molecule"},
    {"format": "smiles", "content": "C)"},
    {"format": "smiles", "content": "[Na+].[Cl-]"},
    {"format": "smiles", "content": "[13CH4]"},
    {"format": "graph", "atoms": [{"symbol": "C"}], "bonds": [{"begin": 0, "end": 0}]},
])
def test_invalid_drafts_fail_in_structure_preparation(input_data):
    with pytest.raises(ValueError):
        prepare_structure(StructurePrepareInput.model_validate(input_data))
