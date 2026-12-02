"""Raman selection rules, static response and finite-difference convergence."""
import csv
import json

import numpy as np
import pytest
from pyscf import dft, gto, lib, scf

from quantum_lab.engines import molecular, properties, raman
from quantum_lab.reports import numeric_table

BOND_ANGSTROM = 1.1879259626864929


@pytest.mark.science
def test_co2_activities_match_psi4_cphf_and_ir_selection_rules(tmp_path):
    # Fixed RHF/STO-3G equilibrium geometry. Reference values from Psi4 1.11
    # RHF/PK analytic dipole polarizabilities (CPHF residual tolerance 1e-11).
    # The reference stretch uses Q=±0.005 bohr sqrt(u), moving the two oxygens
    # by ±Q/sqrt(2*15.999) bohr and keeping carbon fixed.
    spec = {"task": "frequencies", "basis": "sto-3g", "method": "HF", "threads": 1,
            "ir_intensities": True, "raman_activities": True,
            "atoms": [{"symbol": s, "position": [0., 0., z]} for s, z in (
                ("O", -BOND_ANGSTROM), ("C", 0.), ("O", BOND_ANGSTROM))]}
    result = molecular.run(spec, lambda *_: None, tmp_path)
    vibrations = result["vibrations"]
    response = vibrations["raman"]
    assert result["converged"] and vibrations["stationary"] and response["computed"]
    assert response["field_scf_count"] == 54
    np.testing.assert_allclose(response["static_polarizability_au"],
                               np.diag([2.324182478, 2.324182478, 15.103670369]), atol=3e-5)
    assert response["isotropic_polarizability_au"] == pytest.approx((2*2.324182478+15.103670369)/3, abs=1e-5)
    bend1, bend2, symmetric, asymmetric = vibrations["modes"]
    assert symmetric["raman_activity_a4_amu"] == pytest.approx(7.87105876, rel=2e-4)
    assert symmetric["ir_intensity_km_mol"] < 1e-6
    for mode in [bend1, bend2, asymmetric]:
        assert mode["raman_activity_a4_amu"] < 1e-6 and mode["ir_intensity_km_mol"] > 10
    with (tmp_path / "vibrations.csv").open() as handle:
        rows = list(csv.DictReader(handle))
    assert float(rows[2]["raman_activity_a4_amu"]) == symmetric["raman_activity_a4_amu"]
    columns, rows = numeric_table(result, "frequencies")
    assert rows[2][columns.index("raman_activity_a4_amu")] == symmetric["raman_activity_a4_amu"]
    records = json.loads((tmp_path / "raman-response.json").read_text())
    assert len(records["geometries"]) == 9
    fields = records["geometries"][0]["fields"]
    axial = (fields[5]["dipole_au"][2] - fields[4]["dipole_au"][2]) / (fields[5]["field_au"] - fields[4]["field_au"])
    assert axial == pytest.approx(response["static_polarizability_au"][2][2])


@pytest.mark.science
@pytest.mark.parametrize("functional", ["PBE", "PBE0", "B3LYP"])
def test_rks_tilted_h2_tensor_field_and_displacement_convergence(tmp_path, functional):
    lib.num_threads(1)
    # Unit axis at 45 degrees in the x-z plane. In a minimal H-only basis
    # the perpendicular dipole integrals vanish, so tensor cross terms equal xx.
    mol = gto.M(atom="H 0 0 0; H 1 0 1", unit="Bohr", basis="sto-3g", verbose=0)
    mf = dft.RKS(mol)
    mf.xc = functional
    mf.grids.level = 1
    mf.kernel()
    assert mf.converged
    coords, grid = mol.atom_coords().copy(), mf.grids.coords.copy()
    unit = np.array([1., 0., 1.]) / np.sqrt(2)
    mode = np.stack((-unit, unit))[None, :, :] / np.sqrt(2 * mol.atom_mass_list(isotope_avg=True)[0])
    estimates = []
    for field, step in [(0.001, 0.02), (0.0005, 0.02), (0.001, 0.01)]:
        activities, response = raman.run_raman(mf, mode, np.array([1.]), {
            "raman_field_au": field, "raman_step_bohr_sqrt_amu": step,
        }, properties._displaced_reference, lambda *_: None, tmp_path)
        assert response["computed"] and response["field_scf_count"] == 18
        tensor = np.asarray(response["static_polarizability_au"])
        axial = unit @ tensor @ unit
        assert axial > 1 and activities[0] > 1
        np.testing.assert_allclose(tensor, axial * np.outer(unit, unit), atol=1e-6)
        estimates.append([axial, activities[0]])
    np.testing.assert_allclose(estimates[1], estimates[0], rtol=1e-3)
    np.testing.assert_allclose(estimates[2], estimates[0], rtol=1e-3)
    np.testing.assert_array_equal(mol.atom_coords(), coords)
    np.testing.assert_array_equal(mf.grids.coords, grid)


@pytest.mark.science
def test_failed_raman_displacement_preserves_frequency_and_static_tensor(tmp_path, monkeypatch):
    lib.num_threads(1)
    mol = gto.M(atom="H 0 0 0; H 0 0 0.712", basis="sto-3g", verbose=0)
    reference = scf.RHF(mol).run()
    displaced_reference = properties._displaced_reference

    def fail_at_displaced_geometry(mf, geometry):
        displaced = displaced_reference(mf, geometry)
        if not np.allclose(geometry.atom_coords(), mol.atom_coords()):
            displaced.max_cycle = 0
        return displaced

    monkeypatch.setattr(properties, "_displaced_reference", fail_at_displaced_geometry)
    result = properties.run_frequencies(reference, {"raman_activities": True}, lambda *_: None, tmp_path)
    assert not result["converged"] and result["frequencies_cm1"][0] > 0
    response = result["raman"]
    assert not response["computed"] and response["error"]
    assert response["field_scf_count"] == 7 and response["static_polarizability_au"] is not None
    assert result["modes"][0]["raman_activity_a4_amu"] is None
    records = json.loads((tmp_path / "raman-response.json").read_text())
    assert records["geometries"][-1]["mode_index"] == 0
    assert records["geometries"][-1]["fields"][0]["scf_converged"] is False
    assert records["raman_activities_angstrom4_per_amu"] == [None]


@pytest.mark.science
def test_imaginary_stretch_has_no_raman_activity(tmp_path):
    lib.num_threads(1)
    mol = gto.M(atom="H 0 0 0; H 0 0 2.5", unit="Angstrom", basis="sto-3g", verbose=0)
    reference = scf.RHF(mol).run()
    result = properties.run_frequencies(reference, {"raman_activities": True}, lambda *_: None, tmp_path)
    response = result["raman"]
    assert response["computed"] and response["field_scf_count"] == 6
    assert response["static_polarizability_au"] is not None
    assert result["modes"][0]["frequency_cm1"] < 0 and result["modes"][0]["raman_activity_a4_amu"] is None
