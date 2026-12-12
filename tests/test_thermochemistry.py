"""Regressions for mass, symmetry, rotor, electronic spin and grid sensitivity."""
import numpy as np
import pytest
from pyscf import dft, gto, lib, scf
from scipy.constants import c, h, k, physical_constants

from quantum_lab.engines import molecular, properties
from quantum_lab.engines.thermochemistry import isotopologue, thermal_state


def test_qrrho_entropy_matches_grimme_interpolation():
    mol = gto.M(atom="H 0 0 0; H 0 0 .712", verbose=0)
    frequency, temperature, cutoff = 30., 298.15, 100.
    rrho = thermal_state(mol, -1.1, [frequency], temperature, 101325)
    corrected = thermal_state(mol, -1.1, [frequency], temperature, 101325, cutoff)
    assert corrected["rrho_gibbs_energy_hartree"] == rrho["gibbs_energy_hartree"]
    assert corrected["rrho_entropy_hartree_per_kelvin"] == rrho["entropy_hartree_per_kelvin"]
    for name in ("enthalpy_hartree", "internal_energy_hartree", "heat_capacity_cp_hartree_per_kelvin"):
        assert corrected[name] == rrho[name]

    hz = frequency * c * 100
    mu = h / (8 * np.pi**2 * hz)
    effective = 1 / (1 / mu + 1e44)
    x = h * hz / (k * temperature)
    s_rotor = .5 + .5 * np.log(8 * np.pi**3 * effective * k * temperature / h**2)
    s_osc = x / np.expm1(x) - np.log(-np.expm1(-x))
    weight = 1 / (1 + (cutoff / frequency)**4)
    delta_s = k / physical_constants["Hartree energy"][0] * (1 - weight) * (s_rotor - s_osc)
    assert corrected["entropy_hartree_per_kelvin"] - rrho["entropy_hartree_per_kelvin"] == pytest.approx(
        delta_s, rel=1e-6
    )
    assert corrected["gibbs_energy_hartree"] - rrho["gibbs_energy_hartree"] == pytest.approx(
        -temperature * delta_s, rel=1e-6
    )


@pytest.mark.parametrize("mass_numbers", [[2], [0, 0], [0, 99], [-1, 0], [True, 0], [1.3, 1]])
def test_isotopes_require_known_mass_at_each_substituted_site(mass_numbers):
    mol = gto.M(atom="H 0 0 0; H 0 0 .712", verbose=0)
    with pytest.raises(ValueError, match="동위원소"):
        isotopologue(mol, mass_numbers)


@pytest.mark.science
@pytest.mark.parametrize("numbers, sigma", [([0, 2], 1), ([2, 2], 2)])
def test_isotope_projection_matches_reduced_mass_and_symmetry(numbers, sigma, tmp_path):
    lib.num_threads(1)
    mol = gto.M(atom="H 0 0 0; H 0 0 .712", basis="sto-3g", verbose=0)
    mf = scf.RHF(mol).run()
    natural = mol.atom_mass_list(isotope_avg=True)
    result = properties.run_frequencies(
        mf, {"isotope_mass_numbers": numbers, "qrrho_cutoff_cm1": 100}, lambda *_: None, tmp_path
    )
    masses = np.array([2.01410178 if a else natural[0] for a in numbers])
    np.testing.assert_allclose(result["masses_amu"], masses, atol=1e-7)
    ratio = np.sqrt(np.sum(1 / masses) / np.sum(1 / natural))
    assert result["frequencies_cm1"][0] / result["reference_frequencies_cm1"][0] == pytest.approx(ratio)
    assert result["zero_point_energy_hartree"] == pytest.approx(
        ratio * result["reference_frequencies_cm1"][0] * properties.CM1_TO_HARTREE / 2
    )
    assert result["thermochemistry"]["rotational_symmetry_number"] == sigma
    assert result["thermochemistry"]["qrrho_cutoff_cm1"] == 100
    assert mf.mol.atom_symbol(1) == "H"
    np.testing.assert_array_equal(mf.mol.atom_mass_list(isotope_avg=True), natural)


@pytest.mark.science
@pytest.mark.parametrize("offset", [0, .0007, .0008])
def test_near_linear_co2_withholds_ambiguous_entropy_on_both_sides_of_projection_cutoff(offset, tmp_path):
    lib.num_threads(1)
    mol = gto.M(atom=f"O 0 0 -1.18792596; C {offset} 0 0; O 0 0 1.18792596", basis="sto-3g", verbose=0)
    mf = scf.RHF(mol).run(conv_tol=1e-7)
    result = properties.run_frequencies(mf, {"conv_tol": 1e-7}, lambda *_: None, tmp_path)
    assert result["stationary"] and result["imaginary_modes"] == 0
    if not offset:
        assert result["rotor_type"] == "linear" and len(result["modes"]) == 4
        assert result["thermochemistry"]["rotational_symmetry_number"] == 2
    else:
        assert result["rotor_type"] == "near_linear" and len(result["modes"]) in (3, 4)
        assert result["thermochemistry"] is None and result["zero_point_energy_hartree"] is None
        assert any("거의 직선" in warning for warning in result["warnings"])


@pytest.mark.science
def test_n2_moving_grid_derivative_and_reoptimized_stationarity(tmp_path):
    lib.num_threads(1)
    # This point was stationary to 1.2e-6 Eh/bohr when the quadrature was frozen.
    mol = gto.M(atom="N 0 0 0; N 0 0 1.19628665", basis="sto-3g", verbose=0)

    def reference(geometry):
        mf = dft.RKS(geometry)
        mf.grids.level = 0
        mf.xc = "PBE"
        mf.run(conv_tol=1e-11)
        assert mf.converged
        return mf

    step = 1e-4
    energies = []
    for sign in (-1, 1):
        coords = mol.atom_coords()
        coords[1, 2] += sign * step
        energies.append(reference(mol.copy().set_geom_(coords, unit="Bohr")).e_tot)
    derivative = abs(energies[1] - energies[0]) / (2 * step)
    spec = {"method": "DFT", "functional": "PBE", "grid_level": 0, "threads": 1, "basis": "sto-3g"}
    stale = properties.run_frequencies(reference(mol), spec, lambda *_: None, tmp_path / "stale")
    assert stale["gradient_max_hartree_per_bohr"] == pytest.approx(derivative, abs=2e-6)
    assert derivative > 10 * properties.STATIONARITY_THRESHOLD
    assert not stale["stationary"] and stale["thermochemistry"] is None
    atoms = [{"symbol": "N", "position": [0, 0, z]} for z in (0., 1.1)]
    optimized = molecular.run({**spec, "atoms": atoms, "task": "optimize"}, lambda *_: None, tmp_path / "opt")
    assert optimized["converged"] and optimized["provenance"]["optimization_gradient"]["xc_grid_response"]
    frequency = molecular.run(
        {**spec, "atoms": optimized["atoms"], "task": "frequencies"}, lambda *_: None, tmp_path / "freq"
    )["vibrations"]
    assert frequency["stationary"] and frequency["thermochemistry"]
    # Independent central difference of energies at r=1.19249979 Å, h=.001 bohr.
    assert frequency["frequencies_cm1"][0] == pytest.approx(2170.35, abs=1)
    assert frequency["gradient_xc_grid_response"] and frequency["hessian_xc_grid_response"]


@pytest.mark.science
@pytest.mark.parametrize("method, length, frequency", [("HF", 1.013907448, 4064.58), ("DFT", 1.06083, 3458.11)])
def test_open_shell_oh_stretch_and_ir(method, length, frequency, tmp_path):
    spec = {"method": method, "spin": 1, "restricted": False, "task": "frequencies", "grid_level": 2,
            "basis": "sto-3g", "threads": 1, "ir_intensities": True,
            "atoms": [{"symbol": "O", "position": [0, 0, 0]}, {"symbol": "H", "position": [0, 0, length]}]}
    result = molecular.run(spec, lambda *_: None, tmp_path)
    v = result["vibrations"]
    assert result["converged"] and v["stationary"] and v["thermochemistry"]
    assert v["expected_spin_square"] == .75
    assert not v["spin_contaminated"] and abs(v["spin_contamination"]) < .01
    assert v["frequencies_cm1"][0] == pytest.approx(frequency, abs=1)
    assert v["modes"][0]["ir_intensity_km_mol"] > 0


@pytest.mark.science
def test_spin_contamination_withholds_thermal_values(monkeypatch, tmp_path):
    lib.num_threads(1)
    mol = gto.M(atom="O 0 0 0; H 0 0 1.013907448", spin=1, basis="sto-3g", verbose=0)
    mf = scf.UHF(mol).run()
    monkeypatch.setattr(mf, "spin_square", lambda *_: (1.1, 2.32))
    v = properties.run_frequencies(mf, {"restricted": False}, lambda *_: None, tmp_path)
    assert v["stationary"] and v["spin_contaminated"] and v["thermochemistry"] is None
    assert properties.SPIN_WARNING in v["warnings"]
