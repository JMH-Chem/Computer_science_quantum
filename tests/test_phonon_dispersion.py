"""Analytic force fields check reconstruction and Fourier interpolation independently of QE."""
import csv
import json

import numpy as np
import pytest
from ase import Atoms

from quantum_lab.engines.phonon_dispersion import _frequencies, _interactions
from quantum_lab.engines.phonons import run_gamma
from quantum_lab.models import JobSpec


def _spec(**patch):
    return JobSpec.model_validate({
        "domain": "crystal", "crystal_engine": "espresso", "method": "DFT",
        "task": "phonons", "atoms": [{"symbol": "Si", "position": [0, 0, 0]}],
        "lattice": np.diag([4, 4, 4]).tolist(), "kmesh": [4, 4, 4], "phonon_supercell": 2, **patch,
    })


@pytest.mark.parametrize("patch", [
    {"task": "single_point"}, {"phonon_supercell": 2.0}, {"phonon_supercell": 1}, {"kmesh": [4, 3, 4]},
    {"phonon_supercell": 4, "atoms": [{"symbol": "Si", "position": [i, i, i]} for i in range(2)]},
])
def test_invalid_supercell_rejected(patch):
    with pytest.raises(ValueError):
        _spec(**patch)


@pytest.mark.parametrize("factor", [2, 3, 4])
def test_periodic_cubic_springs_dispersion_and_dos(tmp_path, factor):
    spec = _spec(kmesh=[factor * 2] * 3, phonon_supercell=factor)
    atoms = Atoms("Si", positions=[[0, 0, 0]], cell=spec.lattice, pbc=True)
    spring = 1.3
    calls = []

    def calculate(job, geometry, directory, emit):
        assert job.task == "single_point" and job.phonon_supercell is None
        np.testing.assert_allclose(job.lattice, geometry.cell.array)
        np.testing.assert_allclose([a.position for a in job.atoms], geometry.positions)
        calls.append(job.kmesh)
        forces = np.zeros((len(geometry), 3))
        if len(geometry) > 1:
            assert len(geometry) == factor ** 3
            dx = geometry.positions[0]
            forces[0] = -6 * spring * dx
            # Two neighbors fold onto the same atom in a two-cell repeat.
            for stride in (1, factor, factor ** 2):
                for shift in (1, factor - 1):
                    forces[stride * shift] += spring * dx
        return {"converged": True, "forces_ev_angstrom": forces, "warnings": [], "analysis_artifacts": []}

    result = run_gamma(spec, atoms, lambda *_: None, tmp_path, tmp_path, calculate)
    assert calls == [spec.kmesh] + [(2, 2, 2)] * 6
    data = result["phonons"]["dispersion"]
    assert data["supercell_kmesh"] == [2, 2, 2]
    assert data["frequencies_cm1"][0] == result["phonons"]["frequencies_cm1"]
    q = np.array(data["q_fractional"])
    expected = 521.4709 * np.sqrt(4 * spring / atoms.get_masses()[0] * (np.sin(np.pi * q) ** 2).sum(axis=1))
    np.testing.assert_allclose(data["frequencies_cm1"], np.tile(expected[:, None], (1, 3)), rtol=1e-6, atol=1e-8)
    assert data["mesh_minimum_frequency_cm1"] == 0
    assert data["dos"]["integrated_modes_per_cell"] == pytest.approx(3, abs=1e-9)
    assert len(data["break_indices"]) == 1
    with (tmp_path / "phonon-dispersion.csv").open() as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == len(q) * 3
    assert sum(row["break_before"] == "True" for row in rows) == 3
    density = np.loadtxt(tmp_path / "phonon-dos.csv", delimiter=",", skiprows=1)
    assert np.trapezoid(density[:, 1], density[:, 0]) == pytest.approx(3, abs=1e-9)
    forces = json.loads((tmp_path / "phonon-forces.json").read_text())
    assert len(forces["cell_translations"]) == factor ** 3
    np.testing.assert_allclose(np.sum(forces["real_space_force_constants_ev_angstrom2"], axis=0),
                               np.zeros((3, 3)), atol=1e-12)


def test_nonorthogonal_binary_chain_nearest_pair_and_unstable_branch():
    atoms = Atoms("SiC", scaled_positions=[[0, 0, 0], [.4, 0, 0]],
                  cell=[[4, 0, 0], [1, 5, 0], [1, 1, 5]], pbc=True)
    # Intracell spring a and intercell spring b link unlike atoms along the first lattice axis.
    a, b = 1.8, -.1
    blocks = np.zeros((8, 6, 6))
    blocks[0, :3, :3] = blocks[0, 3:, 3:] = (a + b) * np.eye(3)
    blocks[0, :3, 3:] = blocks[0, 3:, :3] = -a * np.eye(3)
    blocks[4, :3, 3:] = blocks[4, 3:, :3] = -b * np.eye(3)
    vectors, weighted = _interactions(atoms, 2, blocks)
    q = np.array([[0, 0, 0], [.25, .3, .4], [.5, 0, 0], [.75, 0, 0]])
    actual = _frequencies(q, vectors, weighted)
    m, n = atoms.get_masses()
    trace = (a + b) * (1 / m + 1 / n)
    determinant = 4 * a * b * np.sin(np.pi * q[:, 0]) ** 2 / (m * n)
    root = np.sqrt(trace**2 - 4 * determinant)
    values = np.stack(((trace - root) / 2, (trace + root) / 2), axis=1)
    expected = 521.4709 * np.sign(values) * np.sqrt(np.abs(values))
    np.testing.assert_allclose(actual, np.repeat(expected, 3, axis=1), rtol=1e-6, atol=1e-8)
    assert actual[2, 0] < 0
