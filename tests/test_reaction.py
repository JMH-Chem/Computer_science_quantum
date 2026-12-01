import csv
import json

import numpy as np
import pytest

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

    def compute(task, name, geometry):
        return run({**request, "task": task, "atoms": geometry}, lambda *event: None, tmp_path / name)

    ts = compute("transition_state", "ts", atoms)
    assert ts["converged"] and ts["reaction"]["first_order_saddle"]
    assert ts["reaction"]["imaginary_mode_count"] == 1
    assert ts["reaction"]["frequencies_cm1"][0] == pytest.approx(-1081.27, abs=1)
    assert ts["energy_hartree"] == pytest.approx(-55.4376653, abs=2e-6)
    assert json.loads((tmp_path / "ts/reaction-final-hessian-response.json").read_text())["completed"]

    irc = compute("irc", "irc", ts["atoms"])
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

    rejected = compute("irc", "minimum", paths[0]["endpoint"]["atoms"])
    assert not rejected["converged"] and rejected["scf_converged"]
    assert not rejected["reaction"]["first_order_saddle"] and rejected["reaction"]["paths"] == []
