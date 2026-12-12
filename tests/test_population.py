import csv
import json
import math
from pathlib import Path

import numpy as np
import pytest
from pydantic import ValidationError
from rdkit import Chem
from scipy.constants import R

from quantum_lab.engines import population
from quantum_lab.models import JobSpec
from quantum_lab.sdf_conformers import SDFPrepareInput
from quantum_lab.structure_prepare import StructurePrepareInput, prepare_structure


def _spec(preparation):
    preview = prepare_structure(preparation)
    return {
        "task": "population", "atoms": preview["conformers"][0]["atoms"], "threads": 1,
        "population": {
            "preparation": preparation.model_dump(mode="json"),
            "preview_fingerprint": preview["fingerprint"],
            "degeneracies": [1] * len(preview["conformers"]),
            "temperatures_kelvin": [200, 298.15, 400],
        },
    }


def _hydrogen():
    records = []
    for distance in [0.74, 0.84]:
        mol = Chem.MolFromSmiles("[H][H]")
        conf = Chem.Conformer(2)
        conf.SetAtomPosition(0, (1, 0, 0))
        conf.SetAtomPosition(1, (1, 0, distance))
        mol.AddConformer(conf)
        records.append(Chem.MolToMolBlock(mol) + "$$$$\n")
    return _spec(SDFPrepareInput(format="sdf", filename="pair.sdf", content="".join(records)))


@pytest.mark.parametrize("options", [
    {"temperatures_kelvin": [0]}, {"temperatures_kelvin": []}, {"temperatures_kelvin": [200, 200]},
    {"temperatures_kelvin": [float("nan")]}, {"temperatures_kelvin": [5001]},
    {"degeneracies": [0, 2]}, {"degeneracies": [2, 3.5]}, {"degeneracies": [1, True]},
    {"pressure_pa": 0}, {"qrrho_cutoff_cm1": 0}, {"qrrho_cutoff_cm1": 501},
])
def test_reject_unsupported_thermal_settings(options):
    spec = _hydrogen()
    spec["population"].update(options)
    with pytest.raises(ValidationError):
        JobSpec.model_validate(spec)


@pytest.mark.parametrize("changes", [
    {"restricted": False}, {"method": "DFT", "functional": "LDA"}, {"solvent": "water"},
    {"method": "CCSD"}, {"task": "optimize"}, {"population": None},
])
def test_reject_incompatible_model(changes):
    with pytest.raises(ValidationError):
        JobSpec.model_validate({**_hydrogen(), **changes})


def test_input_mismatch_does_not_start_numerics(tmp_path):
    spec = _hydrogen()
    spec["atoms"][0]["position"][0] += 0.01
    with pytest.raises(ValueError, match="미리보기"):
        population.run(spec, lambda *_: None, tmp_path)
    spec = _hydrogen()
    spec["population"]["degeneracies"] = [1, 2, 1]
    with pytest.raises(ValueError, match="축퇴도"):
        population.run(spec, lambda *_: None, tmp_path)
    assert not list(tmp_path.iterdir())


def test_thermal_weights_and_low_temperature():
    _, fractions = population._weights([-100, -100], [1, 2], 298.15)
    assert fractions == pytest.approx([1 / 3, 2 / 3])
    _, fractions = population._weights([-1000, -1001], [1000, 1], 1)
    assert fractions == [0, 1]


def test_graph_correspondence_allows_permutation_and_translation_not_reflection():
    path = Path(__file__).resolve().parents[1] / "examples/butane-conformers.sdf"
    gauche = list(Chem.SDMolSupplier(str(path), removeHs=False))[1]
    permuted = Chem.RenumberAtoms(gauche, list(reversed(range(gauche.GetNumAtoms()))))
    conf = permuted.GetConformer()
    conf.SetPositions(conf.GetPositions() + np.array([2, 1, -3]))
    assert population._rmsd(permuted, gauche) < 1e-5
    conf.SetPositions(conf.GetPositions() * np.array([-1, 1, 1]))
    assert population._rmsd(permuted, gauche) > population.DUPLICATE_RMSD_ANGSTROM


def test_seeded_rdkit_preview_roundtrip():
    spec = _spec(StructurePrepareInput(format="name", content="butane", conformers=8))
    parsed = JobSpec.model_validate(spec).population
    assert prepare_structure(parsed.preparation)["fingerprint"] == parsed.preview_fingerprint
    graph = population._source_graphs(parsed.preparation, len(parsed.degeneracies))[0]
    population._check_connectivity(population._positioned(graph, spec["atoms"]))


@pytest.mark.science
def test_duplicate_minimum_is_counted_once_and_conflicting_weights_withheld(tmp_path):
    spec = _hydrogen()
    result = population.run(spec, lambda *_: None, tmp_path / "normal")
    data = result["population"]
    assert result["converged"] and result["energy_hartree"] is None
    assert data["unique_count"] == 1
    assert data["candidates"][1]["duplicate_of"] == 1
    assert all(row["population_percent"] == pytest.approx(100) for row in data["rows"])
    assert len(data["rows"]) == 3
    spec["population"]["degeneracies"] = [1, 2]
    failed = population.run(spec, lambda *_: None, tmp_path / "failed")
    assert not failed["converged"] and not failed["population"]["rows"]
    assert "축퇴도" in failed["population"]["candidates"][1]["warning"]
    assert not (tmp_path / "failed" / "population.csv").exists()


@pytest.mark.science
def test_no_renormalization_when_a_minimum_fails(tmp_path, monkeypatch):
    original = population.run_frequencies
    counter = 0

    def failed_mode(*args):
        nonlocal counter
        counter += 1
        vibration = original(*args)
        if counter == 2:
            vibration["frequencies_cm1"][0] = -100
        return vibration

    monkeypatch.setattr(population, "run_frequencies", failed_mode)
    result = population.run(_hydrogen(), lambda *_: None, tmp_path)
    assert not result["converged"]
    data = result["population"]
    assert not data["rows"] and data["unique_count"] == 1
    assert data["candidates"][0]["gibbs_hartree"]
    assert "최소점" in data["candidates"][1]["warning"]


@pytest.mark.science
def test_real_butane_minima_and_boltzmann_populations(tmp_path):
    path = Path(__file__).resolve().parents[1] / "examples/butane-conformers.sdf"
    spec = _spec(SDFPrepareInput(format="sdf", filename=path.name, content=path.read_text()))
    spec["population"].update(degeneracies=[1, 2], qrrho_cutoff_cm1=100)
    result = population.run(spec, lambda *_: None, tmp_path)
    data = result["population"]
    assert result["converged"] and data["unique_count"] == 2
    assert data == json.loads((tmp_path / "population.json").read_text())
    assert all(len(c["frequencies_cm1"]) == 36 and min(c["frequencies_cm1"]) > 0
               for c in data["candidates"])
    with (tmp_path / "population.csv").open(newline="") as stream:
        assert len(list(csv.DictReader(stream))) == 6
    anti = []
    for temp in [200, 298.15, 400]:
        first, second = [r for r in data["rows"] if r["temperature_kelvin"] == temp]
        assert first["relative_gibbs_kj_mol"] == 0
        expected = 100 / (1 + 2 * math.exp(-second["relative_gibbs_kj_mol"] * 1000 / (R * temp)))
        assert first["population_percent"] == pytest.approx(expected)
        assert second["population_percent"] == pytest.approx(100 - expected)
        anti.append(first["population_percent"])
    assert anti == pytest.approx([82.36, 69.41, 61.16], abs=0.15)
