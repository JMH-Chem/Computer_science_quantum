"""Response normalization, gauge invariance and real-space checks of periodic dipoles."""
import csv

import numpy as np
import pytest
from pyscf import lib
from pyscf.pbc import dft

from quantum_lab.engines.optical_dielectric import _periodic_overlap, _response, _transport
from quantum_lab.engines.periodic import HARTREE_TO_EV, _cell, run


def _spec(n=1):
    a = 3.5668
    return {
        "domain": "crystal", "task": "bands", "method": "DFT", "functional": "PBE",
        "atoms": [{"symbol": "C", "position": [0, 0, 0]}, {"symbol": "C", "position": [a / 4] * 3}],
        "lattice": [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]],
        "basis": "gth-szv", "pseudo": "gth-pbe", "mesh": [15] * 3,
        "kmesh": [n] * 3, "threads": 1, "memory_mb": 1000,
        "max_cycle": 80, "conv_tol": 1e-9, "band_points": 16, "optical_dielectric": True,
    }


def test_single_lorentz_pole_normalization_and_mesh_duplication():
    delta, volume = .3, 90.
    omega = np.array([0., delta * HARTREE_TO_EV, 1.e4])
    gradient = np.array([[.1j, .2, 0]])
    response = _response(np.array([delta]), gradient, volume, 1, omega, .2)
    weight = 16 * np.pi * np.abs(gradient[0])**2 / volume
    np.testing.assert_allclose(response[0], 1 + weight / delta)
    np.testing.assert_allclose(response[1].imag, weight / (.2 / HARTREE_TO_EV))
    np.testing.assert_allclose(response[1].real, 1)
    np.testing.assert_allclose(response[-1].real, 1, atol=1.e-6)
    twice = _response(np.array([delta, delta]), np.tile(gradient, (2, 1)), volume, 2, omega, .2)
    np.testing.assert_allclose(twice, response)


def test_parallel_transport_is_invariant_to_shifted_occupied_rotations():
    coeff = np.eye(3, dtype=complex)[None]
    shifted = coeff.copy()
    shifted[0, 0, 0] = np.cos(.1)
    shifted[0, 2, 0] = np.sin(.1)
    shifted[0, 2, 2] = np.cos(.1)
    shifted[0, 0, 2] = -np.sin(.1)
    projection, singular = _transport(coeff, shifted, coeff, 2)
    assert singular == pytest.approx(np.cos(.1))
    shifted[0, :, :2] = shifted[0, :, :2] @ np.array([[.6j, .8], [.8, .6j]])
    rotated, _ = _transport(coeff, shifted, coeff, 2)
    np.testing.assert_allclose(projection, rotated, atol=1.e-12)
    with pytest.raises(ValueError, match="점유"):
        _transport(coeff, shifted, coeff / 2, 2)


@pytest.mark.science
@pytest.mark.periodic
def test_analytic_periodic_part_overlap_against_direct_cell_quadrature():
    lib.num_threads(1)
    cell = _cell(_spec(2))
    points = cell.make_kpts([2] * 3)
    delta = np.array([.001, 0., 0.])
    overlap = _periodic_overlap(cell, points, delta)
    coords = cell.get_uniform_grids([21] * 3)
    for i in (0, 3):
        a, b = cell.pbc_eval_gto("GTOval_sph", coords, kpts=np.array([points[i], points[i] + delta]))
        quadrature = a.conj().T @ (b * np.exp(-1j * coords @ delta)[:, None]) * cell.vol / len(coords)
        np.testing.assert_allclose(overlap[i], quadrature, atol=1.e-8, rtol=0)


@pytest.mark.science
@pytest.mark.periodic
@pytest.mark.parametrize("n", (1, 2))
def test_diamond_interband_response_against_real_space_and_cubic_symmetry(tmp_path, n):
    spec = _spec(n)
    result = run(spec, lambda *_: None, tmp_path)
    data = result["optical_dielectric"]
    assert data["kpoint_count"] == n**3
    assert data["interband_pairs"] == 16 * n**3
    assert data["minimum_occupied_overlap"] > .9999
    assert np.min(data["epsilon2"]) >= 0
    for part in ("epsilon1", "epsilon2"):
        np.testing.assert_allclose(np.diff(data[part], axis=0), 0, atol=1.e-6)
    with (tmp_path / "optical-dielectric.csv").open() as f:
        rows = list(csv.DictReader(f))
    assert float(rows[0]["epsilon1_xx"]) == data["static_electronic"][0]
    assert float(rows[200]["epsilon2_zz"]) == data["epsilon2"][2][200]
    # Independently integrate the one-sided transition probability on a fine
    # spatial grid at half the k step, using a separate PySCF SCF calculation.
    if n == 1:
        cell = _cell(spec)
        reference = dft.RKS(cell)
        reference.xc, reference.conv_tol, reference.grids.mesh = "PBE", 1e-9, cell.mesh
        reference.kernel()
        assert reference.converged
        coords = cell.get_uniform_grids([21] * 3)
        step = .0005
        delta = np.array([step, 0., 0.])
        energies, shifted = reference.get_bands(delta)
        a, b = cell.pbc_eval_gto("GTOval_sph", coords, kpts=np.array([np.zeros(3), delta]))
        virtual = a @ reference.mo_coeff[:, 4:]
        occupied = (b @ shifted[:, :4]) * np.exp(-1j * coords @ delta)[:, None]
        weights = np.abs(virtual.conj().T @ occupied * cell.vol / len(coords) / step) ** 2
        gaps = reference.mo_energy[4:, None] - energies[None, :4]
        expected = 1 + 16 * np.pi / cell.vol * np.sum(weights / gaps)
        assert data["static_electronic"][0] == pytest.approx(expected, rel=1.e-4)
