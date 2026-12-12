"""Real TDA, FC and nonadiabatic checks on small deterministic systems."""

import json
from types import SimpleNamespace

import numpy as np
import pytest
from pydantic import ValidationError
from pyscf import ao2mo, fci, gto, lib, scf
from scipy.constants import c, e, epsilon_0, m_e, pi

from quantum_lab.engines import emission, wavepacket
from quantum_lab.models import JobSpec

LIH = [
    {"symbol": "Li", "position": [0, 0, 0]},
    {"symbol": "H", "position": [0, 0, 1.6]},
]
SPEC = {"task": "emission", "emission": {}, "atoms": LIH, "basis": "6-31g", "threads": 1}


@pytest.mark.parametrize("patch", [
    {"emission": None}, {"task": "single_point"}, {"method": "DFT", "grid_level": 1},
    {"method": "DFT", "functional": "LDA"}, {"spin": 2}, {"restricted": False},
    {"emission": {"state": 0}}, {"emission": {"state": True}}, {"emission": {"state": 21}},
    {"emission": {"wavepacket": True}}, {"emission": {"nonradiative_rate_s": -1}},
    {"emission": {"nonradiative_rate_s": float("nan")}}, {"emission": {"nonradiative_rate_s": True}},
    {"basis": "sto-3g", "emission": {"wavepacket": True, "state": 2}},
    {"basis": "sto-3g", "emission": {"wavepacket": True}, "atoms": [LIH[1], {"symbol": "H", "position": [0, 0, 0]}]},
])
def test_invalid_combinations(patch):
    with pytest.raises(ValidationError):
        JobSpec.model_validate(SPEC | patch)


def test_tracking_selects_transition_character_across_swapped_roots_and_phase(monkeypatch):
    # The same physical state has moved from first to second in energy order.
    orbitals = np.eye(3)
    occ, vir = orbitals[:, :1], orbitals[:, 1:]
    previous = SimpleNamespace(mol=None, occupied=occ, virtual=vir, x=np.array([[1., 0.]]))
    monkeypatch.setattr(emission.gto, "intor_cross", lambda *_: np.eye(3))
    assert emission._match(previous, None, occ, vir, np.array([[0, -1], [1, 0]])) == (1, 1)
    with pytest.raises(ValueError, match="모호"):
        emission._match(previous, None, occ, vir, np.array([[1, -1], [1, 1]]) / np.sqrt(2))
    assert emission._radiative({"oscillator_strength": 0.}) is None


def test_franck_condon_invariants():
    lines = emission._progression([.6, .2], [.1, .2], .72)
    assert sum(line["weight"] for line in lines) == pytest.approx(1., abs=1e-7)
    assert lines[0]["weight"] == pytest.approx(np.exp(-.8))
    assert lines[0]["absorption_ev"] == lines[0]["emission_ev"] == .72
    assert all(x["emission_ev"] is None or x["emission_ev"] > 0 for x in lines)
    start = np.array([[0, 0, 0], [0, 1, 0], [1, 0, 0]])
    end = start[:, [2, 0, 1]] + 2
    np.testing.assert_allclose(emission._aligned_displacement(start, end, np.array([2., 1., 1.])), 0, atol=1e-14)


@pytest.mark.science
def test_real_lih_emission_vs_direct_pyscf_and_si(tmp_path):
    report = emission.run(SPEC | {"emission": {"nonradiative_rate_s": 2e7}}, lambda *_: None, tmp_path)
    assert report["converged"] and report["geometry_converged"]
    result = report["emission"]
    assert json.loads((tmp_path / "emission.json").read_text()) == result
    first, last = result["excited_steps"][0], result["excited_steps"][-1]
    assert first["energy_ev"] == pytest.approx(4.09866, abs=.001)
    assert last["energy_ev"] == pytest.approx(3.66177, abs=.001)
    assert result["stokes_shift_ev"] == pytest.approx(first["energy_ev"] - last["energy_ev"])
    assert result["numerical_gradient_max"] < 4.5e-4
    assert all(p["overlap"] > .95 for p in result["excited_steps"][1:])
    basis = json.loads((tmp_path / "basis.json").read_text())["resolved_pyscf_basis"]
    for point in [first, last]:
        mol = gto.M(atom=[(a["symbol"], a["position"]) for a in point["atoms"]], basis=basis, verbose=0)
        mf = scf.RHF(mol).run(conv_tol=1e-11)
        td = mf.TDA().run(nstates=1, conv_tol=1e-9)
        assert td.converged[0]
        assert point["energy_ev"] == pytest.approx(td.e[0] * emission.HARTREE_EV, abs=1e-6)
        assert point["oscillator_strength"] == pytest.approx(td.oscillator_strength()[0], abs=1e-6)
    rate = 2 * pi * e**2 * last["oscillator_strength"] / (epsilon_0 * m_e * c * (last["wavelength_nm"] * 1e-9)**2)
    assert result["radiative"]["rate_per_second"] == pytest.approx(rate, rel=1e-7)
    assert result["kinetics"]["quantum_yield"] == pytest.approx(rate / (rate + 2e7))
    assert result["kinetics"]["lifetime_ns"] == pytest.approx(1e9 / (rate + 2e7))
    vib = result["vibronic"]
    assert vib["retained_weight"] == pytest.approx(1., abs=1e-7)
    assert vib["huang_rhys"] == pytest.approx([2.15335], abs=.005)
    assert vib["lines"][0]["quanta"] == [2]
    assert result["wavepacket"] is None


@pytest.mark.science
def test_dft_optimization_and_ambiguous_transition(tmp_path):
    spec = SPEC | {"basis": "sto-3g", "method": "DFT", "functional": "PBE0", "emission": {"vibronic": False}}
    result = emission.run(spec, lambda *_: None, tmp_path)["emission"]
    assert result["stokes_shift_ev"] == pytest.approx(.12744, abs=.002)
    assert result["numerical_gradient_max"] < 4.5e-4
    assert result["vibronic"] is result["kinetics"] is None
    with pytest.raises(ValueError, match="축퇴"):
        emission.run(SPEC | {"emission": {"state": 2}}, lambda *_: None, tmp_path / "degenerate")
    with pytest.raises(ValueError, match="점유·가상"):
        emission.run(SPEC | {"basis": "sto-3g", "emission": {"state": 12}}, lambda *_: None, tmp_path / "too_many")


@pytest.mark.science
def test_sigma_energies_and_overlaps_against_direct_ci():
    lib.num_threads(1)
    mol = gto.M(atom="Li 0 0 0; H 0 0 1.6", basis="sto-3g", verbose=0)
    energies, x, ci = wavepacket._electronic_states(mol, wavepacket._singlet_sigma(mol))
    mf = scf.RHF(mol).run()
    h1 = mf.mo_coeff.T @ mf.get_hcore() @ mf.mo_coeff
    eri = ao2mo.kernel(mol, mf.mo_coeff)
    direct, vectors = fci.direct_spin0.FCI(mol).kernel(h1, eri, 6, 4, nroots=2, ecore=mol.energy_nuc(), tol=1e-12)
    np.testing.assert_allclose(energies, direct, atol=1e-8, rtol=0)
    overlap = x.T @ mf.get_ovlp() @ mf.mo_coeff
    det = wavepacket._determinant_overlap(overlap)
    np.testing.assert_allclose(abs(ci.T @ det @ np.array(vectors).reshape(2, -1).T), np.eye(2), atol=1e-6)


@pytest.mark.science
def test_wavepacket_populations_boundaries_and_refinement(tmp_path):
    spec = SPEC | {"basis": "sto-3g", "emission": {"wavepacket": True, "vibronic": False}}
    result = emission.run(spec, lambda *_: None, tmp_path)
    packet = result["emission"]["wavepacket"]
    assert result["provenance"]["time_dynamics"]
    assert packet["time_fs"][-1] == 30
    assert packet["upper_population"][0] == pytest.approx(1.)
    np.testing.assert_allclose(np.add(packet["lower_population"], packet["upper_population"]), 1., atol=1e-8)
    assert max(packet["lower_population"]) == pytest.approx(2.413e-5, rel=.01)
    assert max(packet["mean_r_angstrom"]) > 2.3
    drift = packet["diagnostics"]
    assert drift["energy_range_ev"] < 1e-6
    assert drift["max_time_population_difference"] < 1e-7
    assert drift["max_grid_population_difference"] < 1e-7
    assert drift["max_edge_probability"] < 1e-9
    dr = np.diff(packet["r_angstrom"])[0]
    np.testing.assert_allclose(np.sum(packet["density_per_angstrom"], axis=1) * dr, 1., atol=1e-8)
    assert "NaN" not in json.dumps(packet, allow_nan=False)


def test_uncoupled_states_do_not_transfer():
    r = np.linspace(1, 10, 63)
    potential = np.column_stack([.1 * (r - 3)**2, .1 * (r - 5)**2 + 1])
    frames = np.tile(np.eye(2), (len(r), 1, 1))
    rows = wavepacket._propagate(potential, frames, r, 1650, samples=10, stride=10, step_fs=.005)
    np.testing.assert_allclose(rows[:, 1], 0., atol=1e-14)
