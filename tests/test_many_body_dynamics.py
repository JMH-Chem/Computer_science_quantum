"""Closed-form and independent reference checks of the molecular workflows."""

import json
from itertools import product
from math import factorial

import numpy as np
import pytest
from pydantic import ValidationError
from pyscf import df, gto, mcscf, scf

from quantum_lab.engines import analysis, emission
from quantum_lab.engines.internal_conversion import HBAR_EV_S, _density
from quantum_lab.engines.molecular import HARTREE_EV
from quantum_lab.examples import examples
from quantum_lab.models import JobSpec


def spec(key):
    return next(e["spec"] for e in examples() if e["id"] == key)


def run(tmp_path, key, options, **kw):
    job = dict(spec(key), task="analysis", analysis=options, threads=1, **kw)
    r = analysis.run(job, lambda *_: None, tmp_path)
    assert r["converged"]
    assert json.loads((tmp_path / "analysis.json").read_text()) == r["analysis"]
    assert (tmp_path / "analysis.csv").exists()
    return r["analysis"]


@pytest.mark.parametrize("options", [
    dict(kind="gw_bse", bse=False, tda=True),
    dict(kind="dmrg", electrons=3), dict(kind="dmrg", electrons=8, orbitals=4),
    dict(kind="dmrg", bond_dimension=2000), dict(kind="real_time", steps=30000),
    dict(kind="real_time", dt_au=0), dict(kind="real_time", kick=True),
    dict(kind="ehrenfest", velocities=[[0., 0., 0.]]), dict(kind="ehrenfest", state=-1),
])
def test_options_reject_unphysical_or_excessive_inputs(options):
    with pytest.raises(ValidationError):
        JobSpec(**dict(spec("h2"), task="analysis", analysis=options))


def h2():
    return gto.M(atom="H 0 0 0; H 0 0 .74", basis="sto-3g", verbose=0)


@pytest.mark.science
def test_h2_one_pair_gw_and_bse(tmp_path):
    # Independent 1x1 RPA pole, linearized G0W0 correction and screened TDA.
    data = run(tmp_path, "h2", dict(kind="gw_bse", tda=True))
    mf = scf.RHF(h2()).run()
    eri = df.DF(mf.mol, auxbasis="def2-universal-jkfit").ao2mo(mf.mo_coeff, compact=False).reshape((2,)*4)
    gap = np.diff(mf.mo_energy)[0]
    v = eri[0, 1, 0, 1]
    omega = np.sqrt(gap*(gap+4*v))
    strength = 2*v**2*gap/omega
    z = 1/(1+strength/(gap+omega)**2)
    qp_gap = gap+2*z*strength/(gap+omega)
    assert data["gap_ev"] == pytest.approx(qp_gap*HARTREE_EV, abs=1e-6)
    # By inversion symmetry (ii|ia) = (aa|ia) = 0, so W_ii,aa = (ii|aa).
    root = qp_gap + 2*v - eri[0, 0, 1, 1]
    assert data["excitations"][0]["energy_ev"] == pytest.approx(root*HARTREE_EV, abs=1e-6)
    assert data["excitations"][0]["oscillator_strength"] > 0


@pytest.mark.science
def test_water_bse_full_and_gw_only(tmp_path):
    both = run(tmp_path / "bse", "water_gw", dict(kind="gw_bse"))
    gw = run(tmp_path / "gw", "water_gw", dict(kind="gw_bse", bse=False))
    assert "excitations" not in gw
    assert gw["gap_ev"] == pytest.approx(both["gap_ev"], abs=1e-6)
    assert len(both["excitations"]) == both["rpa_modes"] == 40
    assert 0 < both["excitations"][0]["energy_ev"] < both["gap_ev"]


@pytest.mark.science
def test_block2_matches_exact_casci(tmp_path):
    pytest.importorskip("pyblock2.driver.core")
    data = run(tmp_path, "water_dmrg", dict(kind="dmrg", bond_dimension=32))
    # Use identical contracted functions; PySCF's built-in STO-3G has rounded coefficients.
    basis = json.loads((tmp_path / "basis.json").read_text())["resolved_pyscf_basis"]
    mol = gto.M(atom="O 0 0 0; H 0 -.757 .587; H 0 .757 .587", basis=basis, verbose=0)
    energy = mcscf.CASCI(scf.RHF(mol).run(conv_tol=1e-10), 4, 4).kernel()[0]
    assert data["energy_hartree"] == pytest.approx(energy, abs=1e-8)
    assert data["rows"][-1]["discarded_weight"] < 1e-8
    assert data["active_orbitals"] == [4, 5, 6, 7]


@pytest.mark.science
def test_real_time_peak_agrees_with_linear_response(tmp_path):
    data = run(tmp_path, "h2", dict(kind="real_time", steps=1024, dt_au=.1))
    spectrum = data["spectrum"]
    peak = spectrum["energy_ev"][np.argmax(spectrum["strength_per_ev"])]
    td = scf.RHF(h2()).run().TDHF()
    td.nstates = 1
    assert peak == pytest.approx(td.kernel()[0][0]*HARTREE_EV, abs=.15)
    assert data["max_orthogonality_error"] < 1e-10
    assert data["energy_range_hartree"] < 1e-8


@pytest.mark.science
def test_adiabatic_pbe_weak_kick_and_axis(tmp_path):
    a, b = [run(tmp_path / str(k), "h2_realtime", dict(kind="real_time", steps=24, kick=k))
            for k in [.001, .002]]
    assert a["rows"][-1]["delta_z_debye"] != 0
    assert b["rows"][-1]["delta_z_debye"] == pytest.approx(2*a["rows"][-1]["delta_z_debye"], rel=5e-5)
    assert abs(a["rows"][-1]["delta_x_debye"]) < 1e-12


@pytest.mark.science
def test_nonadiabatic_triatomic_refinement_and_translation(tmp_path):
    def motion(label, dt, **updates):
        return run(tmp_path / label, "h3plus_motion", dict(kind="ehrenfest", dt_fs=dt,
                   steps=round(.4/dt), **updates))
    coarse = motion("coarse", .02)
    fine = motion("fine", .01)
    assert fine["energy_range_ev"] < .4*coarse["energy_range_ev"]
    rows = fine["rows"]
    assert rows[-1]["ground_probability"] > 1e-10
    assert max(r["norm_error"] for r in rows) < 1e-10
    np.testing.assert_allclose(rows[-1]["positions_angstrom"], coarse["rows"][-1]["positions_angstrom"], atol=1e-5)
    plus = motion("plus", .01, velocities=[[.001, 0., 0.]]*3)
    np.testing.assert_allclose(np.array(plus["rows"][-1]["positions_angstrom"]) - rows[-1]["positions_angstrom"],
                               np.tile([.0004, 0., 0.], (3, 1)), atol=1e-8)


def test_golden_rule_with_two_coherently_coupled_modes():
    q = np.array([.125, .25])
    shifts = np.array([.8, -.5])
    v = np.array([.005, .002])
    gap, width = .5, .0625
    rates, _ = _density(q, shifts, v, gap, [width])
    exact = 0.
    for n in product(range(16), repeat=2):
        weights = np.exp(-shifts**2)*shifts**(2*np.array(n))/[factorial(j) for j in n]
        matrix_sq = weights.prod()*np.dot(v, np.array(n)/shifts-shifts)**2
        exact += matrix_sq*np.exp(-.5*((np.dot(n,q)-gap)/width)**2)
    exact *= 2*np.pi/HBAR_EV_S/(width*np.sqrt(2*np.pi))
    assert rates[0] == pytest.approx(exact, rel=1e-10)


@pytest.mark.science
def test_internal_conversion_does_not_need_measured_rate(tmp_path):
    job = spec("lih_emission")
    job["emission"]["internal_conversion_width_ev"] = .08
    with pytest.raises(ValidationError):
        JobSpec(**dict(job, emission={**job["emission"], "nonradiative_rate_s": 1e6}))
    r = emission.run(job, lambda *_: None, tmp_path)["emission"]
    ic = r["internal_conversion"]
    assert ic["rate_per_second"] > 0
    assert len(ic["sensitivity"]) == 3
    assert ic["sensitivity"][1]["quantum_yield"] == r["kinetics"]["quantum_yield"]
    assert "supplied_nonradiative_rate_per_second" not in r["kinetics"]
