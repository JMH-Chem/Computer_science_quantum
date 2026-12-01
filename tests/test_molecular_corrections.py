"""Compare molecular corrections with explicit PySCF and s-dftd3 calls."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest
from dftd3.pyscf import DFTD3Dispersion
from pyscf import dft, gto, scf, solvent

from quantum_lab.engines.molecular import run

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
