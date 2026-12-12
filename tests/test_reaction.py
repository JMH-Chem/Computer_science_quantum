import csv
import json

import numpy as np
import pytest
from ase import Atoms
from scipy import constants

from quantum_lab.engines import molecular
from quantum_lab.engines.reaction import run


@pytest.mark.science
def test_ammonia_inversion_saddle_and_bidirectional_irc(tmp_path):
    atoms = [
        {"symbol": "N", "position": [0.0, 0.0, 0.04]},
        {"symbol": "H", "position": [1.0, 0.0, 0.0]},
        {"symbol": "H", "position": [-0.5, 0.8660254037844386, 0.0]},
        {"symbol": "H", "position": [-0.5, -0.8660254037844386, 0.0]},
    ]
    request = {"atoms": atoms, "method": "HF", "basis": "sto-3g", "threads": 1, "max_steps": 50}

    def compute(task, name, geometry, **options):
        return run({**request, "task": task, "atoms": geometry, **options}, lambda *event: None, tmp_path / name)

    ts = compute("transition_state", "ts", atoms)
    assert ts["converged"] and ts["reaction"]["first_order_saddle"]
    assert ts["reaction"]["imaginary_mode_count"] == 1
    assert ts["reaction"]["frequencies_cm1"][0] == pytest.approx(-1081.27, abs=1)
    assert ts["energy_hartree"] == pytest.approx(-55.4376653, abs=2e-6)
    assert json.loads((tmp_path / "ts/reaction-final-hessian-response.json").read_text())["completed"]

    temperatures = [200, 298.15, 400]
    irc = compute("irc", "irc", ts["atoms"], tst_temperatures_kelvin=temperatures)
    assert irc["converged"]
    assert irc["energy_hartree"] == pytest.approx(ts["energy_hartree"], abs=1e-9)
    paths = irc["reaction"]["paths"]
    assert [path["direction"] for path in paths] == ["forward", "backward"]

    displacement_signs = []
    for path in paths:
        assert path["converged"] and path["endpoint"]["minimum"] and len(path["points"]) > 5
        assert path["points"][0]["relative_energy_hartree"] == pytest.approx(0, abs=1e-9)
        assert path["endpoint"]["energy_hartree"] == pytest.approx(path["points"][-1]["energy_hartree"], abs=1e-8)
        assert path["endpoint"]["energy_hartree"] < ts["energy_hartree"]
        positions = np.array([atom["position"] for atom in path["endpoint"]["atoms"]])
        assert [atom["symbol"] for atom in path["endpoint"]["atoms"]] == ["N", "H", "H", "H"]
        normal = np.cross(positions[2] - positions[1], positions[3] - positions[1])
        displacement_signs.append(np.sign(np.dot(normal, positions[0] - positions[1])))
    assert displacement_signs[0] * displacement_signs[1] == -1
    with (tmp_path / "irc/reaction-path.csv").open(newline="", encoding="utf-8") as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == sum(len(path["points"]) for path in paths)
    assert {row["direction"] for row in rows} == {"forward", "backward"}

    tst = irc["reaction"]["tst"]
    assert tst["computed"] and tst["pressure_pa"] == 101325
    assert tst["excluded_imaginary_frequency_cm1"] == pytest.approx(-1081.27, abs=1)
    assert tst["saddle"]["positive_mode_count"] == 5 and tst["saddle"]["rotational_symmetry_number"] == 6
    assert all(s["positive_mode_count"] == 6 and s["rotational_symmetry_number"] == 3
               for s in tst["endpoints"].values())
    assert tst == json.loads((tmp_path / "irc/tst.json").read_text())
    with (tmp_path / "irc/tst-rates.csv").open(newline="", encoding="utf-8") as stream:
        assert len(list(csv.DictReader(stream))) == 2 * len(temperatures)
    for i, temperature in enumerate(temperatures):
        forward, backward = tst["rows"][2 * i:2 * i + 2]
        assert [forward["origin"], backward["origin"]] == ["forward", "backward"]
        assert forward["temperature_kelvin"] == temperature
        assert forward["reaction_gibbs_kj_mol"] == pytest.approx(0, abs=0.01)
        assert forward["activation_gibbs_kj_mol"] == pytest.approx(backward["activation_gibbs_kj_mol"], abs=0.01)
        for row, path in zip((forward, backward), paths, strict=True):
            reference = _nh3_log_rate(irc, path["endpoint"], temperature)
            assert row["log_rate_s_inverse"] == pytest.approx(reference, abs=0.0002)
            assert row["rate_s_inverse"] == pytest.approx(np.exp(reference), rel=0.0002)
    assert np.all(np.diff([r["rate_s_inverse"] for r in tst["rows"][::2]]) > 0)

    # Re-analyzing the exact IRC minimum in the frequency tool previously
    # changed sigma from 3 to 1, shifting G by RT ln(3) = 2.72 kJ/mol at 298 K.
    freq = molecular.run({**request, "task": "frequencies", "atoms": paths[0]["endpoint"]["atoms"]},
                         lambda *_: None, tmp_path / "frequencies")
    thermal = freq["vibrations"]["thermochemistry"]
    assert thermal["rotational_symmetry_number"] == 3
    assert thermal["point_group"] == tst["endpoints"]["forward"]["point_group"]
    assert thermal["gibbs_energy_hartree"] == pytest.approx(tst["endpoints"]["forward"]["gibbs_hartree"][1], abs=1e-9)

    rejected = compute("irc", "minimum", paths[0]["endpoint"]["atoms"], tst_temperatures_kelvin=[298.15])
    assert not rejected["converged"] and rejected["scf_converged"]
    assert not rejected["reaction"]["first_order_saddle"] and rejected["reaction"]["paths"] == []
    assert not rejected["reaction"]["tst"]["computed"]
    assert not (tmp_path / "minimum/tst-rates.csv").exists()


def _nh3_log_rate(saddle, endpoint, temperature):
    """Independent nonlinear-rotor partition-function ratio for D3h/C3v NH3."""
    thermal = constants.k * temperature

    def log_q(atoms, frequencies, symmetry):
        geometry = Atoms([a["symbol"] for a in atoms], positions=[a["position"] for a in atoms])
        x = constants.h * constants.c * 100 * np.asarray([n for n in frequencies if n > 0]) / thermal
        log_vib = np.sum(-x / 2 - np.log(-np.expm1(-x)))
        log_rot = 0.5 * np.log(geometry.get_moments_of_inertia()).sum() - np.log(symmetry)
        return log_vib + log_rot

    electronic_barrier = (saddle["energy_hartree"] - endpoint["energy_hartree"])
    hartree = constants.physical_constants["Hartree energy"][0]
    return (np.log(thermal / constants.h) - electronic_barrier * hartree / thermal
            + log_q(saddle["atoms"], saddle["reaction"]["frequencies_cm1"], 6)
            - log_q(endpoint["atoms"], endpoint["frequencies_cm1"], 3))


@pytest.mark.science
def test_silyl_doublet_inversion_open_shell_tst(tmp_path):
    spec = {"atoms": [
        {"symbol": "Si", "position": [0., 0., .035]},
        {"symbol": "H", "position": [1.48, 0., 0.]},
        {"symbol": "H", "position": [-.74, 1.2817175976009691, 0.]},
        {"symbol": "H", "position": [-.74, -1.2817175976009691, 0.]},
    ], "spin": 1, "restricted": False, "method": "HF", "basis": "sto-3g", "threads": 1, "max_steps": 50}
    ts = run({**spec, "task": "transition_state"}, lambda *_: None, tmp_path / "ts")
    assert ts["converged"] and ts["reaction"]["first_order_saddle"]
    assert ts["reaction"]["frequencies_cm1"][0] == pytest.approx(-1171.35, abs=2)
    assert ts["reaction"]["expected_spin_square"] == .75
    assert ts["reaction"]["spin_square"] == pytest.approx(.768, abs=.002)
    assert all(not point["spin_contaminated"] for point in ts["optimization"])
    irc = run({**spec, "task": "irc", "atoms": ts["atoms"], "tst_temperatures_kelvin": [180, 350],
               "qrrho_cutoff_cm1": 100, "tst_wigner": True}, lambda *_: None, tmp_path / "irc")
    assert irc["converged"]
    for path in irc["reaction"]["paths"]:
        assert path["converged"] and path["endpoint"]["minimum"]
        assert not path["endpoint"]["spin_contaminated"]
        assert all(abs(step["spin_square"] - .75) < .1 for step in path["points"])
    tst = irc["reaction"]["tst"]
    assert tst["computed"] and tst["wigner"] and tst["qrrho_cutoff_cm1"] == 100
    assert tst["rows"][0]["wigner_below_crossover"] and not tst["rows"][-1]["wigner_below_crossover"]
    assert all(row["wigner_rate_s_inverse"] > row["rate_s_inverse"] > 0 for row in tst["rows"])
