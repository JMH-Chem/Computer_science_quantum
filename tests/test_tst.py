from types import SimpleNamespace

import numpy as np
import pytest
from pyscf import gto

from quantum_lab.engines.reaction import _validate
from quantum_lab.engines.tst import compute_tst, validate_temperatures


@pytest.mark.parametrize("temperatures", [[], [0], [5001], [float("nan")], [298, 298], [True], list(range(1, 14))])
def test_tst_temperature_rejection(temperatures):
    with pytest.raises(ValueError, match="TST"):
        validate_temperatures(temperatures)


def test_tst_only_with_irc():
    with pytest.raises(ValueError, match="IRC"):
        _validate({"task": "transition_state", "atoms": [None] * 3, "tst_temperatures_kelvin": [298]})


def test_tst_ignores_multifragment_endpoints():
    separated = gto.M(atom="He 0 0 0; He 0 0 5; He 0 0 10", verbose=0)
    endpoints = {name: SimpleNamespace(mol=separated) for name in ("forward", "backward")}
    reaction = {"first_order_saddle": True, "paths": [
        {"direction": name, "converged": True, "endpoint": {"minimum": True}} for name in endpoints
    ]}
    result = compute_tst(None, reaction, endpoints, [300], 101325)
    assert not result["computed"] and "분자 조각" in result["reason"] and result["rows"] == []


def test_tst_pressure_cancellation_and_extreme_rate():
    water = gto.M(atom="O 0 0 0; H 0.77 0 0.64; H -0.77 0 0.64", verbose=0)
    saddle = SimpleNamespace(mol=water, e_tot=-75)
    minima = {"forward": SimpleNamespace(mol=water, e_tot=-75.01),
              "backward": SimpleNamespace(mol=water, e_tot=-75.02)}
    reaction = {"first_order_saddle": True, "frequencies_cm1": [-100, 1000, 3000],
                "paths": [{"direction": name, "converged": True,
                           "endpoint": {"minimum": True, "frequencies_cm1": [500, 1000, 3000]}}
                          for name in minima]}
    first = compute_tst(saddle, reaction, minima, [1, 300], 101325)
    second = compute_tst(saddle, reaction, minima, [1, 300], 1e6)
    assert first["computed"] and second["computed"]
    assert first["rows"][0]["rate_s_inverse"] is None and np.isfinite(first["rows"][0]["log_rate_s_inverse"])
    for left, right in zip(first["rows"], second["rows"], strict=True):
        assert left["log_rate_s_inverse"] == pytest.approx(right["log_rate_s_inverse"], abs=1e-7)
        assert left["endpoint_gibbs_hartree"] != right["endpoint_gibbs_hartree"]
    f, b = first["rows"][2:]
    assert f["activation_gibbs_kj_mol"] - b["activation_gibbs_kj_mol"] == pytest.approx(f["reaction_gibbs_kj_mol"])


def test_wigner_keeps_classical_rate_and_flags_low_temperature():
    from scipy.constants import c, h, k

    water = gto.M(atom="O 0 0 0; H 0.77 0 0.64; H -0.77 0 0.64", verbose=0)
    saddle = SimpleNamespace(mol=water, e_tot=-75)
    minima = {name: SimpleNamespace(mol=water, e_tot=-75.01) for name in ("forward", "backward")}
    reaction = {"first_order_saddle": True, "frequencies_cm1": [-1000, 70, 3000],
                "paths": [{"direction": name, "converged": True,
                           "endpoint": {"minimum": True, "frequencies_cm1": [30, 1000, 3000]}}
                          for name in minima]}
    temperatures = [1, 300, 600]
    base = compute_tst(saddle, reaction, minima, temperatures, 101325)
    corrected = compute_tst(saddle, reaction, minima, temperatures, 101325, wigner=True)
    assert base["computed"] and corrected["computed"] and not base["wigner"]
    assert "wigner_rate_s_inverse" not in base["rows"][0]
    assert corrected["wigner_crossover_kelvin"] == pytest.approx(h * c * 100 * 1000 / (2 * np.pi * k))
    assert any("전환 온도" in w for w in corrected["warnings"])
    for plain, row in zip(base["rows"], corrected["rows"], strict=True):
        assert row["rate_s_inverse"] == plain["rate_s_inverse"]
        factor = 1 + (h * c * 100 * 1000 / (k * row["temperature_kelvin"]))**2 / 24
        assert row["wigner_factor"] == pytest.approx(factor)
        assert row["wigner_log_rate_s_inverse"] - row["log_rate_s_inverse"] == pytest.approx(np.log(factor))
        if row["temperature_kelvin"] == 1:
            assert row["wigner_below_crossover"] and row["wigner_rate_s_inverse"] is None
        else:
            assert not row["wigner_below_crossover"]
            assert row["wigner_rate_s_inverse"] == pytest.approx(row["rate_s_inverse"] * factor)

    quasi = compute_tst(saddle, reaction, minima, temperatures, 101325, qrrho_cutoff_cm1=100)
    assert quasi["computed"] and quasi["saddle"]["rrho_gibbs_hartree"] == base["saddle"]["gibbs_hartree"]
    assert quasi["endpoints"]["forward"]["rrho_gibbs_hartree"] == base["endpoints"]["forward"]["gibbs_hartree"]
    assert quasi["rows"][-1]["rate_s_inverse"] != pytest.approx(base["rows"][-1]["rate_s_inverse"])
    reaction["paths"][0]["points"] = [{"spin_contaminated": True}]
    rejected = compute_tst(saddle, reaction, minima, temperatures, 101325, wigner=True)
    assert not rejected["computed"] and "스핀" in rejected["reason"] and rejected["rows"] == []
