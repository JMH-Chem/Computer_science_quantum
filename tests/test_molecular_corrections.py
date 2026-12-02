"""Compare molecular corrections with explicit PySCF and s-dftd3 calls."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from dftd3.pyscf import DFTD3Dispersion
from pyscf import dft, gto, lib, scf, solvent

from quantum_lab.engines.molecular import run
from quantum_lab.engines.molecular_corrections import CorrectedGradientScanner

ROOT = Path(__file__).resolve().parents[1]


def direct_reference(spec, output):
    basis = json.loads((output / "basis.json").read_text())["resolved_pyscf_basis"]
    molecule = gto.M(
        atom=[(atom["symbol"], atom["position"]) for atom in spec["atoms"]],
        basis=basis, unit="Angstrom", verbose=0,
    )
    if spec["method"] == "HF":
        reference = scf.RHF(molecule)
    else:
        reference = dft.RKS(molecule)
        reference.xc = spec["functional"]
        reference.grids.level = spec["grid_level"]
    reference.conv_tol = spec["conv_tol"]
    return reference


@pytest.mark.science
@pytest.mark.parametrize("method,functional,solvent_name,epsilon", [
    ("HF", "PBE", "water", 78.3553),
    ("DFT", "PBE", "methanol", 32.613),
    ("DFT", "PBE0", "acetonitrile", 35.688),
    ("DFT", "B3LYP", "toluene", 2.3741),
])
def test_water_molecular_corrections_match_direct_engines(tmp_path, method, functional, solvent_name, epsilon):
    base = json.loads((ROOT / "examples" / "water.json").read_text())
    spec = {**base, "method": method, "functional": functional, "threads": 1, "solvent": solvent_name}
    if method == "DFT":
        spec["dispersion"] = "d3bj"
    events = []
    result = run(spec, lambda kind, data: events.append((kind, data)), tmp_path)

    reference = solvent.ddCOSMO(direct_reference(spec, tmp_path))
    reference.with_solvent.eps = epsilon
    reference.with_solvent.equilibrium_solvation = True
    reference.kernel()
    assert reference.converged and result["converged"] and result["scf_converged"]
    solvation = result["solvation"]
    assert solvation["model"] == "ddCOSMO" and solvation["solvent"] == solvent_name
    assert solvation["dielectric_constant"] == epsilon
    assert solvation["equilibrium_solvation"] is True
    assert solvation["polarization_energy_hartree"] == pytest.approx(reference.scf_summary["e_solvent"], abs=1e-10, rel=0)
    assert solvation["polarization_energy_hartree"] < 0
    assert result["integrated_electrons_ao"] == pytest.approx(10, abs=1e-10, rel=0)
    assert f"ddCOSMO ({solvent_name})" in result["density_reference"]
    with np.load(tmp_path / "orbitals.npz", allow_pickle=False) as orbitals:
        np.testing.assert_allclose(orbitals["density"], reference.make_rdm1(), atol=1e-10, rtol=0)

    expected = reference.e_tot
    if method == "DFT":
        dispersion = result["dispersion"]
        correction = float(DFTD3Dispersion(reference.mol, xc=functional, version="d3bj", atm=False).kernel()[0])
        assert dispersion["model"] == "D3(BJ)" and dispersion["atm"] is False
        assert dispersion["functional"] == functional and dispersion["library_version"]
        assert dispersion["energy_before_dispersion_hartree"] == pytest.approx(reference.e_tot, abs=1e-10, rel=0)
        assert dispersion["energy_hartree"] == pytest.approx(correction, abs=1e-13, rel=0)
        assert correction < 0
        expected += correction
    else:
        assert result["dispersion"] is None
    assert result["energy_hartree"] == pytest.approx(expected, abs=1e-10, rel=0)
    scf_energies = [event["energy_hartree"] for kind, event in events if kind == "scf_iteration"]
    assert scf_energies[-1] == pytest.approx(reference.e_tot, abs=1e-8, rel=0)


@pytest.mark.science
def test_gas_phase_d3bj_leaves_mean_field_density_unchanged(tmp_path):
    base = json.loads((ROOT / "examples" / "water.json").read_text())
    spec = {**base, "threads": 1, "dispersion": "d3bj"}
    result = run(spec, lambda *_: None, tmp_path)
    reference = direct_reference(spec, tmp_path)
    reference.kernel()
    assert reference.converged and result["converged"]
    assert result["solvation"] is None
    assert result["dispersion"]["energy_before_dispersion_hartree"] == pytest.approx(reference.e_tot, abs=1e-10, rel=0)
    assert result["energy_hartree"] < reference.e_tot
    with np.load(tmp_path / "orbitals.npz", allow_pickle=False) as orbitals:
        np.testing.assert_allclose(orbitals["density"], reference.make_rdm1(), atol=1e-10, rtol=0)


@pytest.mark.science
@pytest.mark.parametrize("solvated,dispersive", [(True, False), (False, True), (True, True)])
def test_corrected_cartesian_gradient_matches_displaced_total_energies(solvated, dispersive):
    lib.num_threads(1)
    molecule = gto.M(atom="O 0 0 0; H .12 -.76 .58; H 0 .8 .66", basis="sto-3g", verbose=0)
    coords = molecule.atom_coords(unit="Bohr")

    def reference_at(positions):
        mol = molecule.set_geom_(positions, unit="Bohr", inplace=False)
        if dispersive:
            reference = dft.RKS(mol)
            reference.xc = "PBE"
            reference.grids.level = 2
        else:
            reference = scf.RHF(mol)
        if solvated:
            reference = solvent.ddCOSMO(reference)
            reference.with_solvent.solvent = "water"
        reference.conv_tol = 1e-12
        reference.kernel()
        assert reference.converged
        return reference

    def total_at(positions):
        reference = reference_at(positions)
        if not dispersive:
            return reference.e_tot
        correction, _, _ = DFTD3Dispersion(reference.mol, xc="pbe", version="d3bj", atm=False).kernel()
        return reference.e_tot + correction

    spec = {"method": "DFT" if dispersive else "HF", "dispersion": "d3bj" if dispersive else None}
    scanner = CorrectedGradientScanner(reference_at(coords), spec)
    energy, gradient = scanner(molecule)
    assert energy == pytest.approx(total_at(coords), abs=1e-10, rel=0)
    step_bohr = 1e-4
    for index in np.ndindex(coords.shape):
        shift = np.zeros_like(coords)
        shift[index] = step_bohr
        numeric = (total_at(coords + shift) - total_at(coords - shift)) / (2 * step_bohr)
        assert gradient[index] == pytest.approx(numeric, abs=8e-8, rel=0)


@pytest.mark.science
@pytest.mark.parametrize("system,max_steps,expected_convergence", [
    ("water", 25, True), ("argon_dimer", 25, True), ("argon_dimer", 1, False),
])
def test_corrected_optimization_steps_and_final_checkpoint(tmp_path, system, max_steps, expected_convergence):
    spec = json.loads((ROOT / "examples" / "water.json").read_text())
    spec.update(task="optimize", dispersion="d3bj", threads=1, conv_tol=1e-10, max_steps=max_steps)
    if system == "water":
        spec["solvent"] = "water"
    else:
        spec["atoms"] = [{"symbol": "Ar", "position": [0, 0, z]} for z in (0, 3.4)]
    result = run(spec, lambda *_: None, tmp_path)
    assert result["geometry_converged"] is expected_convergence and result["scf_converged"]
    assert result["converged"] is expected_convergence
    steps = result["optimization"]
    for frame in steps:
        reference = direct_reference({**spec, "atoms": frame["atoms"]}, tmp_path)
        if system == "water":
            reference = solvent.ddCOSMO(reference)
            reference.with_solvent.solvent = "water"
        reference.kernel()
        assert reference.converged and frame["scf_converged"]
        correction, gradient, _ = DFTD3Dispersion(reference.mol, xc="PBE", version="d3bj", atm=False).kernel()
        derivatives = reference.nuc_grad_method()
        derivatives.grid_response = True
        assert frame["energy_before_dispersion_hartree"] == pytest.approx(reference.e_tot, abs=5e-9, rel=0)
        assert frame["dispersion_energy_hartree"] == pytest.approx(correction, abs=1e-12, rel=0)
        assert frame["energy_hartree"] == pytest.approx(reference.e_tot + correction, abs=5e-9, rel=0)
        assert frame["gradient_norm"] == pytest.approx(np.linalg.norm(derivatives.kernel() + gradient), abs=5e-6)
        if system == "water":
            assert frame["polarization_energy_hartree"] == pytest.approx(reference.scf_summary["e_solvent"], abs=2e-7)
    checkpoint, saved = scf.chkfile.load_scf(str(tmp_path / "checkpoint.chk"))
    np.testing.assert_allclose(checkpoint.atom_coords(unit="Angstrom"), [a["position"] for a in result["atoms"]], atol=1e-10)
    assert result["atoms"] == steps[-1]["atoms"]
    assert result["energy_hartree"] == pytest.approx(steps[-1]["energy_hartree"], abs=5e-9, rel=0)
    assert saved["e_tot"] == pytest.approx(result["dispersion"]["energy_before_dispersion_hartree"], abs=5e-9, rel=0)
    with np.load(tmp_path / "orbitals.npz") as orbitals:
        np.testing.assert_allclose(orbitals["density"], reference.make_rdm1(), atol=5e-6)
    if expected_convergence:
        assert steps[-1]["gradient_norm"] < 1e-4
        assert steps[-1]["energy_hartree"] < steps[0]["energy_hartree"]
