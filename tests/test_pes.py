import csv
import json
from pathlib import Path

import numpy as np
import pytest
from ase.geometry import get_dihedrals
from pydantic import ValidationError
from pyscf import gto, scf
from rdkit import Chem

from quantum_lab.engines.pes import HARTREE_KCAL_MOL, _coordinate, _profile, run
from quantum_lab.pes_options import PesScanOptions


def spec(atoms, coordinate, indices, targets, **settings):
    return {
        "atoms": [{"symbol": symbol, "position": position} for symbol, position in atoms],
        "task": "pes_scan",
        "method": "HF",
        "basis": "sto-3g",
        "threads": 1,
        "pes_scan": {"coordinate": coordinate, "atom_indices": indices, "targets": targets},
        **settings,
    }


@pytest.mark.parametrize(
    "coordinate,indices,targets",
    [
        ("distance", [1, 1], [1.0]),
        ("distance", [0, 2], [1.0]),
        ("angle", [1, 2], [10]),
        ("distance", [1, 2], [0.0]),
        ("angle", [1, 2, 3], [180]),
        ("dihedral", [1, 2, 3, 4], [-180, 190]),
        ("distance", [1, 2], [0.8, 0.9, 0.7]),
        ("angle", [1, 2, 3], [75, 75]),
        ("angle", [1, 2, 3], [float("nan")]),
    ],
)
def test_invalid_scan_coordinates(coordinate, indices, targets):
    with pytest.raises(ValidationError):
        PesScanOptions(coordinate=coordinate, atom_indices=indices, targets=targets)


def test_signed_dihedral_and_singular_coordinate():
    xyz = np.array([[0.0, 1.0, 0.0], [0.0, 0.0, 0.0], [1.0, 0.0, 0.0], [1.0, 0.0, 1.0]])
    assert _coordinate(xyz, "dihedral", [1, 2, 3, 4]) == pytest.approx(90)
    xyz[3, 2] *= -1
    assert _coordinate(xyz, "dihedral", [1, 2, 3, 4]) == pytest.approx(-90)
    xyz[0] = [-1.0, 0.0, 0.0]
    assert _coordinate(xyz, "dihedral", [1, 2, 3, 4]) is None


@pytest.mark.science
def test_hydrogen_bond_stretch_matches_direct_fixed_geometry_scf(tmp_path):
    targets = [1.0, 0.74]
    request = spec([("H", [0, 0, 0]), ("H", [0, 0, 0.80])], "distance", [1, 2], targets)
    result = run(request, lambda *_: None, tmp_path)
    scan = result["pes_scan"]
    assert result["converged"] and result["energy_hartree"] is None
    assert scan["unit"] == "angstrom"
    assert scan == json.loads((tmp_path / "pes-scan.json").read_text())
    with (tmp_path / "pes-scan.csv").open(newline="", encoding="utf-8") as stream:
        assert len(list(csv.DictReader(stream))) == len(targets)
    expected = []
    for target, point in zip(targets, scan["points"], strict=True):
        assert point["converged"] and point["actual"] == pytest.approx(target, abs=1e-5)
        direct = gto.M(atom=[("H", [0, 0, 0]), ("H", [0, 0, target])], basis="sto-3g", verbose=0)
        expected.append(scf.RHF(direct).kernel())
        assert point["energy_hartree"] == pytest.approx(expected[-1], abs=1e-8)
    assert scan["points"][1]["relative_energy_kcal_mol"] == 0
    assert scan["sampled_span_kcal_mol"] == pytest.approx(
        (expected[0] - expected[1]) * HARTREE_KCAL_MOL, abs=1e-5
    )


@pytest.mark.science
def test_water_single_angle_relaxes_bond_lengths_and_handles_failure(tmp_path):
    atoms = [("O", [0, 0, 0]), ("H", [0.91, 0, 0]), ("H", [-0.12, 0.91, 0])]
    request = spec(atoms, "angle", [2, 1, 3], [108], method="DFT", functional="PBE", grid_level=1)
    result = run(request, lambda *_: None, tmp_path / "water")
    point = result["pes_scan"]["points"][0]
    assert result["converged"] and result["energy_hartree"] == point["energy_hartree"]
    assert point["actual"] == pytest.approx(108, abs=0.01)
    xyz = np.array([a["position"] for a in point["atoms"]])
    assert abs(np.linalg.norm(xyz[1] - xyz[0]) - 0.91) > 0.02
    assert result["provenance"]["xc_grid_response"]

    incomplete = spec(atoms, "angle", [2, 1, 3], [120, 125], max_steps=1)
    failed = run(incomplete, lambda *_: None, tmp_path / "failed")
    partial = json.loads((tmp_path / "failed/pes-scan.json").read_text())
    assert not failed["converged"] and failed["warnings"]
    assert partial["targets"] == [120, 125]
    assert len(partial["points"]) == 1 and not partial["points"][0]["converged"]
    assert partial["points"][0]["energy_hartree"] is None
    assert partial["points"][0]["relative_energy_kcal_mol"] is None
    assert partial["sampled_span_kcal_mol"] is None
    assert not partial["barriers"] and not partial["extrema"]


def test_seam_mismatch_and_incomplete_sweep_exclude_periodic_barriers():
    angles = [-180, -90, 0, 90, 180]
    energies = [-10, -9.99, -9.98, -9.99, -9.999]
    options = PesScanOptions(coordinate="dihedral", atom_indices=[1, 2, 3, 4], targets=angles)
    points = [dict(target=a, converged=True, energy_hartree=e) for a, e in zip(angles, energies, strict=True)]
    for point in points:
        point["atoms"] = [{"position": p} for p in ([0, 1, 0], [0, 0, 0], [1, 0, 0], [1, -1, 0])]
    profile = _profile(options, points)
    assert not profile["closed_periodic"]
    assert profile["closure_error_kcal_mol"] == pytest.approx(0.001 * HARTREE_KCAL_MOL)
    assert not profile["barriers"]
    assert [e["point_index"] for e in profile["extrema"]] == [2]
    points[-1]["energy_hartree"] = points[0]["energy_hartree"]
    points[-1]["atoms"][-1]["position"] = [1, -2, 0]
    distorted = _profile(options, points)
    assert not distorted["closed_periodic"] and distorted["closure_error_kcal_mol"] == 0
    assert distorted["closure_rmsd_angstrom"] > distorted["closure_rmsd_tolerance_angstrom"]
    partial = _profile(options, points[:-1])
    assert partial["sampled_span_kcal_mol"] is None and not partial["extrema"]


@pytest.mark.science
def test_butane_full_relaxed_torsion_and_sampled_barriers(tmp_path):
    source = Path(__file__).resolve().parents[1] / "examples/butane-conformers.sdf"
    butane = next(iter(Chem.SDMolSupplier(str(source), removeHs=False)))
    atoms = [
        (atom.GetSymbol(), p.tolist())
        for atom, p in zip(butane.GetAtoms(), butane.GetConformer().GetPositions(), strict=True)
    ]
    angles = list(range(-180, 181, 30))
    request = spec(atoms, "dihedral", [1, 2, 3, 4], angles)
    result = run(request, lambda *_: None, tmp_path)
    scan = result["pes_scan"]
    assert result["converged"] and scan["closed_periodic"]
    assert len(scan["points"]) == len(angles)
    for p in scan["points"]:
        error = (p["actual"] - p["target"] + 180) % 360 - 180
        assert abs(error) < 0.01 and p["converged"]
        a, b, c, d = np.array([atom["position"] for atom in p["atoms"][:4]])
        ase_angle = get_dihedrals([b - a], [c - b], [d - c])[0]
        assert abs((ase_angle - p["target"] + 180) % 360 - 180) < 0.01
    assert [e["target"] for e in scan["extrema"] if e["kind"] == "minimum"] == [-180, -60, 60]
    assert [e["target"] for e in scan["extrema"] if e["kind"] == "maximum"] == [-120, 0, 120]
    assert len(scan["barriers"]) == 6 and all(b["height_kcal_mol"] > 0 for b in scan["barriers"])
    energies = [p["relative_energy_kcal_mol"] for p in scan["points"]]
    assert energies == pytest.approx(energies[::-1], abs=0.01)
    assert energies[0] < energies[4] < energies[2] < energies[6]
    assert energies[6] == pytest.approx(5.5994, abs=0.01)
    assert energies[4] == pytest.approx(0.9195, abs=0.01)
    assert scan["sampled_span_kcal_mol"] == pytest.approx(energies[6], abs=0.01)


def test_xyz_exports_last_available_pes_point_or_input(tmp_path):
    from fastapi.testclient import TestClient

    from quantum_lab.api import create_app
    from quantum_lab.models import JobSpec
    from quantum_lab.storage import Store

    app = create_app(tmp_path)
    store = app.state.store = Store(tmp_path)
    client = TestClient(app)
    request = JobSpec.model_validate(
        spec([("H", [0, 0, 0]), ("H", [0, 0, 0.74])], "distance", [1, 2], [0.8, 1.0])
    ).model_dump(mode="json")
    measured = [{"symbol": "H", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, 0.8]}]
    saved = {"target": 0.8, "converged": True, "atoms": measured}
    failed = {"target": 1.0, "converged": False, "atoms": []}
    for points, label, distance in [
        ([saved, failed], "target=0.8 angstrom; point_converged=True", 0.8),
        ([failed], "geometry=input", 0.74),
    ]:
        job_id = store.create(request)["id"]
        store.claim()
        store.transition(
            job_id,
            "unconverged",
            result={"atoms": measured, "pes_scan": {"points": points, "unit": "angstrom"}},
        )
        response = client.get(f"/api/jobs/{job_id}/export", params={"format": "xyz"})
        assert response.status_code == 200
        lines = response.text.splitlines()
        assert label in lines[1]
        assert float(lines[-1].split()[-1]) == pytest.approx(distance)
