"""Analysis of finite, explicitly sampled periodic Kohn--Sham eigenvalues.

Only uniform SCF mesh points enter the DOS. A high-symmetry path is useful for
band edges but does not supply Brillouin-zone integration weights.
"""
from __future__ import annotations

import numpy as np
from ase.data import atomic_masses, atomic_numbers

HARTREE_TO_EV = 27.211386245988
AMU_PER_ANGSTROM3_TO_G_PER_CM3 = 1.66053906660
_DEFAULT_DOS_WIDTH_EV = 0.1
_STANDARD_DOS_GRID_LIMIT = 100_001
_EXTENDED_DOS_GRID_LIMIT = 125_001
_DOS_ORBITALS_PER_BLOCK = 64


class DOSResolutionError(ValueError):
    """Physical eigenvalues exceed the resolved DOS display grid budget."""


def retained_orbital_mask(energies, coefficients, invalid_energy: float) -> np.ndarray:
    """Identify engine padding, never infer missing orbitals from a large energy.

    PySCF pads rank-reduced periodic eigensystems with its exact invalid-energy
    constant AND all-zero coefficient columns. Neither condition alone proves
    that a state is padding. The returned mask always has a k-point dimension.
    """
    energies = np.atleast_2d(np.asarray(energies, dtype=float))
    coefficients = np.asarray(coefficients)
    if coefficients.ndim == 2:
        coefficients = coefficients[None, ...]
    if (energies.ndim != 2 or not energies.size or coefficients.ndim != 3
            or coefficients.shape[0] != energies.shape[0]
            or coefficients.shape[2] != energies.shape[1] or not coefficients.shape[1]
            or not np.isfinite(energies).all() or not np.isfinite(coefficients).all()
            or not np.isfinite(invalid_energy)):
        raise ValueError("Orbital energies and coefficients must be finite matching eigensystems.")
    sentinel = energies == invalid_energy
    zero_column = np.all(coefficients == 0, axis=1)
    if not np.array_equal(sentinel, zero_column):
        raise ValueError("Invalid orbital padding requires both the engine sentinel and zero coefficients.")
    valid = ~sentinel
    if (not valid.any(axis=1).all()
            or (np.diff(valid.astype(int), axis=1) > 0).any()):
        raise ValueError("Retained orbitals must precede trailing engine padding at every k point.")
    return valid


def sampled_dos(energies, occupations, reference_energy_hartree: float, *, width_ev=_DEFAULT_DOS_WIDTH_EV,
                valid_orbitals=None) -> dict:
    """Spin-summed Gaussian DOS per cell with equal full-mesh k weights.

    ``width_ev`` is the Gaussian standard deviation, not its FWHM. Occupied DOS
    uses the actual occupations before broadening; integrating the total DOS
    below VBM would incorrectly discard occupied Gaussian tails. A supplied
    mask excludes proven engine padding, retaining the original k-point weights.
    """
    energies = np.atleast_2d(np.asarray(energies, dtype=float))
    occupations = np.atleast_2d(np.asarray(occupations, dtype=float))
    if (energies.ndim != 2 or occupations.shape != energies.shape or not energies.size
            or not np.isfinite(energies).all() or not np.isfinite(occupations).all()):
        raise ValueError("DOS requires finite, matching k-point energy and occupation arrays.")
    if (occupations < 0).any() or (occupations > 2).any():
        raise ValueError("Restricted spin-summed occupations must be between zero and two.")
    if not np.isfinite(reference_energy_hartree) or not np.isfinite(width_ev) or width_ev <= 0:
        raise ValueError("DOS reference and positive Gaussian width must be finite.")
    npoints, norbitals = energies.shape
    valid = np.ones(energies.shape, dtype=bool) if valid_orbitals is None else np.asarray(valid_orbitals)
    if (valid.shape != energies.shape or valid.dtype != np.dtype(bool)
            or not valid.any(axis=1).all()):
        raise ValueError("DOS requires a boolean retained-orbital mask for every k point.")
    if np.any(occupations[~valid] != 0):
        raise ValueError("Occupied states cannot be excluded from the DOS as engine padding.")
    with np.errstate(over="ignore", invalid="ignore"):
        relative = (energies[valid] - reference_energy_hartree) * HARTREE_TO_EV
    lower, upper = float(relative.min() - 8 * width_ev), float(relative.max() + 8 * width_ev)
    grid_limit = _EXTENDED_DOS_GRID_LIMIT if width_ev == _DEFAULT_DOS_WIDTH_EV else _STANDARD_DOS_GRID_LIMIT
    # Keep at least eight intervals per sigma. With the default width, allow
    # up to 25% more output samples for a moderately wider spectrum.
    spacing = width_ev / 8
    intervals = (upper - lower) / spacing if spacing else np.inf
    if not 0 < intervals <= grid_limit - 1:
        raise DOSResolutionError("DOS energy span is too large for the supported resolved display grid.")
    count = max(401, int(np.ceil(intervals)) + 1)
    axis = np.linspace(lower, upper, count)
    total, occupied = np.zeros(count), np.zeros(count)
    flat_energy, flat_occ = relative, occupations[valid]
    prefactor = 1 / (width_ev * np.sqrt(2 * np.pi) * npoints)
    # Hold the block's matrix size below the previous worst case even when
    # the output axis is wider.
    block_size = min(_DOS_ORBITALS_PER_BLOCK, _DOS_ORBITALS_PER_BLOCK * _STANDARD_DOS_GRID_LIMIT // count)
    for first in range(0, len(flat_energy), block_size):
        last = first + block_size
        scaled = (axis[:, None] - flat_energy[None, first:last]) / width_ev
        gaussian = np.exp(-0.5 * scaled**2) * prefactor
        total += 2 * gaussian.sum(axis=1)
        occupied += gaussian @ flat_occ[first:last]
    return {
        "energy_ev": axis.tolist(),
        "density_states_per_ev": total.tolist(),
        "occupied_density_states_per_ev": occupied.tolist(),
        "width_ev": float(width_ev), "broadening": "Gaussian sigma",
        "kpoint_count": npoints, "kpoint_weights": [1 / npoints] * npoints,
        "spin_degeneracy": 2, "reference": "SCF-mesh VBM",
        "reference_energy_hartree": float(reference_energy_hartree),
        "state_integral": float(np.trapezoid(total, axis)),
        "expected_states": float(2 * valid.sum() / npoints),
        "nominal_states": 2 * norbitals,
        "retained_orbitals_per_kpoint": valid.sum(axis=1).tolist(),
        "electron_integral": float(np.trapezoid(occupied, axis)),
        "expected_electrons": float(occupations.sum() / npoints),
        "energy_step_ev": float(axis[1] - axis[0]),
        "grid_point_count": count, "grid_point_limit": grid_limit,
        "grid_extended": count > _STANDARD_DOS_GRID_LIMIT,
        "units": "states/(eV cell)", "sample": "uniform SCF k mesh",
        "limitations": [
            "유한한 기저와 SCF k점 격자의 KS 상태에 Gaussian 폭을 적용한 DOS입니다. 연속적인 bulk DOS의 수렴을 보장하지 않습니다.",
            "고대칭 경로 점은 Brillouin zone 적분 가중치가 없어 DOS에 포함하지 않습니다.",
            "폭은 Gaussian 표준편차입니다. 밴드갭으로 번진 꼬리는 실제 갭 내부 상태나 온도에 따른 점유를 뜻하지 않습니다.",
            "점유 DOS는 계산된 점유수로 가중한 뒤 넓힌 값입니다. 가전자 전자 수는 이 곡선의 전체 에너지 적분과 비교합니다.",
            "겹침 행렬의 선형 종속성으로 엔진이 제거한 궤도 슬롯은 상태 수에 포함하지 않습니다. 적분 목표는 k점 가중치를 적용한 실제 보존 상태 수입니다.",
        ],
    }


def sampled_band_edges(scf_energies, scf_points, noccupied: int, *,
                       path_energies=None, path_points=None) -> dict:
    """Direct and indirect gaps over the supplied points, without BZ claims."""
    samples, points, sources, indices = [], [], [], []
    datasets = [("scf_mesh", scf_energies, scf_points)]
    if path_energies is not None:
        datasets.append(("band_path", path_energies, path_points))
    for source, energy, kpoints in datasets:
        energy = np.atleast_2d(np.asarray(energy, dtype=float))
        kpoints = np.asarray(kpoints, dtype=float)
        if (energy.ndim != 2 or kpoints.shape != (len(energy), 3) or not energy.size
                or not 0 < noccupied < energy.shape[1] or not np.isfinite(energy).all()
                or not np.isfinite(kpoints).all()):
            raise ValueError("Band edges require finite energies and corresponding scaled k points.")
        if (np.diff(energy, axis=1) < -1e-10).any():
            raise ValueError("Band eigenvalues must be sorted in ascending order at each k point.")
        # Different samples may retain different numbers of virtual orbitals
        # after overlap rank reduction. Only the occupied/conduction frontier
        # enters these extrema; no absent high-energy columns are needed.
        samples.append(energy[:, noccupied - 1:noccupied + 1])
        points.extend(kpoints.tolist())
        sources.extend([source] * len(energy))
        indices.extend(range(len(energy)))
    energy = np.concatenate(samples)
    valence, conduction = energy[:, 0], energy[:, 1]
    iv, ic = int(np.argmax(valence)), int(np.argmin(conduction))
    vbm, cbm = float(valence[iv]), float(conduction[ic])
    direct = (conduction - valence) * HARTREE_TO_EV
    idir = int(np.argmin(direct))
    indirect_gap = (cbm - vbm) * HARTREE_TO_EV
    direct_gap = float(direct[idir])

    # One k-point necessarily makes these gaps equal. Points separated by a
    # reciprocal lattice vector are equivalent, including repeated path ends.
    offset = np.asarray(points) - points[0]
    if np.allclose(offset, np.rint(offset), rtol=0, atol=1e-9):
        classification = "undetermined on one k-point"
    elif abs(direct_gap - indirect_gap) < 1e-6:
        classification = "direct on sampled points"
    else:
        classification = "indirect on sampled points"

    def location(i):
        return {"kpoint_scaled": points[i], "source": sources[i], "index": indices[i]}

    return {
        "sample": "SCF mesh + high-symmetry path" if path_energies is not None else "SCF mesh",
        "indirect_gap_ev": indirect_gap, "direct_gap_ev": direct_gap,
        "vbm": {**location(iv), "energy_hartree": vbm, "energy_ev": 0.0,
                "band_index": noccupied - 1},
        "cbm": {**location(ic), "energy_hartree": cbm, "energy_ev": indirect_gap,
                "band_index": noccupied},
        "direct_gap_location": location(idir),
        "classification": classification,
        "reference": "VBM",
        "gap_kind": "sampled Kohn–Sham eigenvalue gap; not an optical or quasiparticle gap",
        "index_convention": "zero-based band and source-local k-point indices",
        "limitations": "유한한 표본 k점 밖의 극값은 포함하지 않으므로 전체 Brillouin zone의 직접·간접 갭을 확정하지 않습니다.",
    }


def crystal_properties(spec: dict, energy_hartree: float) -> dict:
    """Cell geometry and chemical mass; independent of pseudopotential cores."""
    count = len(spec["atoms"])
    volume = abs(float(np.linalg.det(np.asarray(spec["lattice"], dtype=float))))
    if count == 0 or not np.isfinite(volume) or volume <= 0:
        raise ValueError("Crystal properties require atoms and a nonzero finite cell volume.")
    mass = sum(float(atomic_masses[atomic_numbers[a["symbol"]]]) for a in spec["atoms"])
    return {
        "atom_count": count, "volume_angstrom3": volume,
        "energy_per_atom_hartree": float(energy_hartree) / count,
        "density_g_cm3": mass * AMU_PER_ANGSTROM3_TO_G_PER_CM3 / volume,
        "mass_convention": "ASE standard atomic masses; no isotope-specific mass selection",
    }


def sampled_pdos(dos, energies, occupations, coefficients, overlap, labels, valid_orbitals) -> dict:
    """Positive Löwdin projections grouped by site and angular momentum.

    Use the SCF mesh, energies, spin multiplicity, and Gaussian width from the
    total DOS. S(k) and C(k) are complex away from Gamma. Zero-padded overlap
    directions stay excluded, with no renormalization of the k weights.
    """
    energy = np.atleast_2d(energies)
    occ = np.atleast_2d(occupations)
    valid = np.asarray(valid_orbitals)
    coeff = np.asarray(coefficients)
    overlap = np.asarray(overlap)
    if coeff.ndim == 2:
        coeff = coeff[None]
    if overlap.ndim == 2:
        overlap = overlap[None]
    nk, nb = energy.shape
    nao = len(labels)
    if (occ.shape != energy.shape or valid.shape != energy.shape or valid.dtype != np.dtype(bool)
            or coeff.shape != (nk, nao, nb) or overlap.shape != (nk, nao, nao)
            or not np.isfinite(overlap).all() or not np.isfinite(coeff).all()
            or not np.allclose(overlap, overlap.conj().transpose(0, 2, 1), atol=1e-10, rtol=0)):
        raise ValueError("PDOS requires finite orbitals and Hermitian AO overlaps at each SCF k point.")
    groups = {}
    for index, (site, symbol, shell, _) in enumerate(labels):
        angular = shell.lstrip("0123456789")
        groups.setdefault((int(site), symbol, angular), []).append(index)

    axis = np.asarray(dos["energy_ev"])
    sigma = dos["width_ev"]
    if len(axis) * len(groups) > 2_000_000:
        raise DOSResolutionError("원자·궤도별 PDOS가 표시 격자 한도를 초과했습니다.")
    density = np.zeros((len(groups), len(axis)))
    electrons = np.zeros(len(groups))
    for k in range(nk):
        eigenvalues, vectors = np.linalg.eigh(overlap[k])
        if eigenvalues.min() < -1.e-9:
            raise ValueError("PDOS requires positive semidefinite AO overlaps.")
        s_half = (vectors * np.sqrt(eigenvalues.clip(min=0))) @ vectors.conj().T
        projections = np.abs(s_half @ coeff[k][:, valid[k]]) ** 2
        weights = np.array([projections[idx].sum(axis=0) for idx in groups.values()])
        if not np.allclose(weights.sum(axis=0), 1., atol=1e-7, rtol=0):
            raise ValueError("PDOS Löwdin orbital weights do not sum to one.")
        electrons += (weights @ occ[k, valid[k]]) / nk
        centers = (energy[k, valid[k]] - dos["reference_energy_hartree"]) * HARTREE_TO_EV
        for center, weight in zip(centers, weights.T, strict=True):
            first, last = np.searchsorted(axis, [center - 9 * sigma, center + 9 * sigma])
            profile = np.exp(-.5 * ((axis[first:last] - center) / sigma) ** 2)
            density[:, first:last] += np.outer(weight, profile)
    density *= 2 / (nk * sigma * np.sqrt(2 * np.pi))
    residual = np.max(np.abs(density.sum(axis=0) - dos["density_states_per_ev"]))
    if (not np.allclose(density.sum(axis=0), dos["density_states_per_ev"], atol=1.e-8, rtol=1.e-7)
            or not np.isclose(electrons.sum(), dos["electron_integral"], atol=1.e-7, rtol=1.e-7)):
        raise ValueError("PDOS does not reproduce the total DOS and valence electron count.")
    return {
        "method": "Symmetric Löwdin |S(k)^(1/2) C(k)|^2, grouped by site and angular momentum",
        "axis_source": "sampled_dos.energy_ev", "units": dos["units"],
        "max_density_sum_error": float(residual),
        "channels": [
            {"atom_index": site, "symbol": symbol, "angular_momentum": angular,
             "density_states_per_ev": density[i].tolist(), "state_integral": float(np.trapezoid(density[i], axis)),
             "electron_count": float(electrons[i])}
            for i, (site, symbol, angular) in enumerate(groups)
        ],
    }
