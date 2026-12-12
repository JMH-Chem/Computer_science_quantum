"""Real-space interpolation of finite-displacement supercell force constants."""
from __future__ import annotations

import csv
from itertools import product
from pathlib import Path

import numpy as np
from ase.geometry import minkowski_reduce

from .phonons import _WAVENUMBER_FACTOR, _project_translations

_DOS_MESH = 12
_WIDTH_CM1 = 8.0


def _interactions(atoms, factor, force_constants):
    """Enforce pair reciprocity, restore the acoustic sum and unfold periodic images.

    Each supercell block sums images of one pair modulo the supercell. Share
    that sum over all equally short pair vectors, including zone boundaries
    of even supercells. Cartesian separation includes both basis positions.
    """
    cells = np.indices((factor,) * 3).reshape(3, -1).T
    opposite = np.ravel_multi_index((-cells.T) % factor, (factor,) * 3)
    symmetric = (force_constants + force_constants[opposite].transpose(0, 2, 1)) * 0.5
    gamma = symmetric.sum(axis=0)
    symmetric[0] += _project_translations(gamma) - gamma
    reduced, transform = minkowski_reduce(atoms.cell.array * factor)
    inverse = np.linalg.inv(reduced)
    neighbors = np.array(list(product((-1, 0, 1), repeat=3)))
    interactions = {}
    for i, first in enumerate(atoms.positions):
        for j, second in enumerate(atoms.positions):
            # A reduced basis needs only these 27 neighboring images.
            vectors = cells @ atoms.cell.array + first - second
            shifts = neighbors[None, :, :] - np.rint(vectors @ inverse).astype(int)[:, None, :]
            distances = np.linalg.norm(vectors[:, None, :] + shifts @ reduced, axis=2)
            nearest = distances <= distances.min(axis=1, keepdims=True) + 1e-8
            multiplicity = nearest.sum(axis=1)
            rows, cols = slice(3*i, 3*i+3), slice(3*j, 3*j+3)
            for cell, image in zip(*np.nonzero(nearest), strict=True):
                key = tuple(cells[cell] + factor * (shifts[cell, image] @ transform))
                if key not in interactions:
                    interactions[key] = np.zeros_like(gamma)
                interactions[key][rows, cols] += symmetric[cell, rows, cols] / multiplicity[cell]
    translations = np.asarray(list(interactions))
    inverse_mass = np.repeat(atoms.get_masses() ** -0.5, 3)
    weighted = np.asarray(list(interactions.values())) * np.outer(inverse_mass, inverse_mass)
    return translations, weighted


def _frequencies(points, translations, weighted):
    frequencies = []
    # A single-atom cell has no optical mode to set a scale at Gamma.
    tolerance = np.finfo(float).eps * weighted.shape[1] * np.abs(weighted).sum(axis=(0, 2)).max()
    # Bound the complex matrix workspace even for skew cells with many images.
    for offset in range(0, len(points), 128):
        q = points[offset:offset + 128]
        phases = np.exp(-2j * np.pi * q @ translations.T)
        matrix = (phases @ weighted.reshape(len(weighted), -1)).reshape(len(q), *weighted.shape[1:])
        if not np.allclose(matrix, matrix.conj().transpose(0, 2, 1), atol=1e-9):
            raise ValueError("포논 동역학 행렬의 에르미트 대칭을 확인할 수 없습니다.")
        values = np.linalg.eigvalsh(matrix)
        values[np.abs(values) <= tolerance] = 0
        frequencies.append(np.sign(values) * np.sqrt(np.abs(values)) * _WAVENUMBER_FACTOR)
    return np.vstack(frequencies)


def _density(frequencies):
    lower = float(frequencies.min() - 8 * _WIDTH_CM1)
    upper = float(frequencies.max() + 8 * _WIDTH_CM1)
    intervals = max(400, int(np.ceil((upper - lower) * 6 / _WIDTH_CM1)))
    if intervals > 50000:
        raise ValueError("진동수 범위가 지나치게 넓습니다. 입력 구조와 변위 힘을 확인하세요.")
    axis = np.linspace(lower, upper, intervals + 1)
    density = np.zeros_like(axis)
    # Gaussian broadening with one unit of weight per mode per input cell.
    for frequency in frequencies.ravel():
        i, j = np.searchsorted(axis, [frequency - 8 * _WIDTH_CM1, frequency + 8 * _WIDTH_CM1])
        density[i:j] += np.exp(-0.5 * ((axis[i:j] - frequency) / _WIDTH_CM1)**2)
    density /= len(frequencies) * np.sqrt(2 * np.pi) * _WIDTH_CM1
    return {
        "qmesh": [_DOS_MESH] * 3, "width_cm1": _WIDTH_CM1,
        "frequency_cm1": axis.tolist(), "density_modes_per_cm1_cell": density.tolist(),
        "integrated_modes_per_cell": float(np.trapezoid(density, axis)),
    }


def dispersion(atoms, factor, mesh, force_constants, workdir: Path):
    translations, weighted = _interactions(atoms, factor, force_constants)
    path = atoms.cell.bandpath(npoints=120)
    distance, ticks, labels = path.get_linear_kpoint_axis()
    breaks = [int(i + 1) for i in np.flatnonzero(np.isclose(np.diff(distance), 0, atol=1e-10))]
    axis = []
    for tick, label in zip(ticks, labels, strict=True):
        label = "Γ" if label == "G" else label
        if axis and abs(axis[-1]["distance"] - tick) < 1e-10:
            axis[-1]["label"] += "|" + label
        else:
            axis.append({"distance": float(tick), "label": label})
    bands = _frequencies(path.kpts, translations, weighted)
    qpoints = np.indices((_DOS_MESH,) * 3).reshape(3, -1).T / _DOS_MESH
    qpoints[qpoints >= .5] -= 1
    mesh_modes = _frequencies(qpoints, translations, weighted)
    dos = _density(mesh_modes)
    if not np.isclose(dos["integrated_modes_per_cell"], 3 * len(atoms), rtol=0, atol=1e-8):
        raise ValueError("진동 상태 밀도 적분이 입력 셀의 모드 수와 일치하지 않습니다.")
    minimum = int(mesh_modes[:, 0].argmin())
    with (workdir / "phonon-dispersion.csv").open("w", encoding="utf-8", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["path_index", "qx", "qy", "qz", "distance_angstrom_inverse", "break_before",
                         "mode_rank", "signed_frequency_cm1"])
        for i, (q, modes) in enumerate(zip(path.kpts, bands, strict=True)):
            writer.writerows([i, *q, distance[i], i in breaks, rank, f] for rank, f in enumerate(modes, 1))
    with (workdir / "phonon-dos.csv").open("w", encoding="utf-8", newline="") as out:
        writer = csv.writer(out)
        writer.writerow(["signed_frequency_cm1", "density_modes_per_cm1_cell"])
        writer.writerows(zip(dos["frequency_cm1"], dos["density_modes_per_cm1_cell"], strict=True))
    return {
        "supercell_repeats": [factor] * 3, "supercell_kmesh": list(mesh),
        "method": "Reciprocal pair symmetrization, on-cell ASR correction, shortest-image Fourier interpolation",
        "path": path.path, "labels": axis, "break_indices": breaks, "distance_angstrom_inverse": distance.tolist(),
        "q_fractional": path.kpts.tolist(), "frequencies_cm1": bands.tolist(),
        "dos": dos, "mesh_minimum_frequency_cm1": float(mesh_modes[minimum, 0]),
        "mesh_minimum_q_fractional": qpoints[minimum].tolist(),
    }
