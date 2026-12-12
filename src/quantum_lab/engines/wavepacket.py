"""Two ¹Σ⁺ singlet curves and 1D nuclear wavepacket propagation in LiH."""

from __future__ import annotations

import numpy as np
from pyscf import ao2mo, fci, gto, lib, scf
from scipy.constants import physical_constants
from scipy.fft import dst

from .molecular import HARTREE_EV

U_IN_ELECTRON_MASS = physical_constants["atomic mass constant"][0] / physical_constants["electron mass"][0]
ATOMIC_TIME_FS = physical_constants["atomic unit of time"][0] * 1e15
# LiH/STO-3G has 4 electrons in 6 spatial orbitals. Keep every M_S=0 determinant.
OCC = fci.cistring.gen_occslst(range(6), 2)
NDET = len(OCC)**2


def _determinant_overlap(s):
    """αβ overlap from all occupied 2x2 minors in PySCF string order."""
    a, b = OCC.T
    minors = s[a[:, None], a] * s[b[:, None], b] - s[a[:, None], b] * s[b[:, None], a]
    return np.kron(minors, minors)


def _singlet_sigma(mol):
    """Project onto Σ⁺ by rotations around z and a reflection, then S²=0."""
    px, py = [next(i for i, label in enumerate(mol.ao_labels(fmt=False)) if label[-1] == axis)
              for axis in ("x", "y")]
    reflection = np.eye(6)
    reflection[py, py] = -1
    projector = np.zeros((NDET, NDET))
    # With s and p orbitals and four electrons |Λ|≤4, so eight samples
    # exactly project the axial Fourier order zero.
    for angle in np.arange(8) * np.pi / 4:
        rotation = np.eye(6)
        rotation[px, px] = rotation[py, py] = np.cos(angle)
        rotation[px, py], rotation[py, px] = np.sin(angle), -np.sin(angle)
        projector += (_determinant_overlap(rotation) + _determinant_overlap(rotation @ reflection)) / 16
    values, vectors = np.linalg.eigh(projector)
    sigma = vectors[:, values > 0.5]
    spin = np.column_stack([
        fci.spin_op.contract_ss(vector.reshape(len(OCC), len(OCC)), 6, 4).ravel()
        for vector in sigma.T
    ])
    s2, states = np.linalg.eigh(sigma.T @ spin)
    return sigma @ states[:, np.abs(s2) < 1e-9]


def _electronic_states(mol, sector):
    # Full CI is invariant to orthogonal orbital rotations. Symmetric Löwdin
    # orbitals allow the same spin/spatial projector at all separations.
    overlap = mol.intor_symmetric("int1e_ovlp")
    eigenvalues, vectors = np.linalg.eigh(overlap)
    if eigenvalues[0] < 1e-8:
        raise ValueError("FCI 격자에서 원자 궤도 기저가 선형 종속에 가깝습니다.")
    x = (vectors * eigenvalues**-0.5) @ vectors.T
    h = x.T @ scf.hf.get_hcore(mol) @ x
    eri = ao2mo.kernel(mol.intor("int2e", aosym="s8"), x)
    _, matrix = fci.direct_spin1.pspace(h, eri, 6, 4, np=NDET)
    energies, vectors = np.linalg.eigh(sector.T @ matrix @ sector)
    states = sector @ vectors[:, :2]
    if np.max(np.abs(matrix @ states - states * energies[:2])) > 1e-9:
        raise ValueError("두 FCI 상태가 전체 행렬의 잔차 기준을 충족하지 못했습니다.")
    return energies[:2] + mol.energy_nuc(), x, states


def _surfaces(mol, distances, emit):
    if mol.nao != 6 or mol.nelectron != 4:
        raise ValueError("이 계산에 필요한 LiH/STO-3G 궤도 수 또는 전자 수가 일치하지 않습니다.")
    mol = mol.copy()
    mol.verbose = 0
    masses = mol.atom_mass_list(isotope_avg=True)
    fraction = np.array([-masses[1], masses[0]]) / masses.sum()
    sector = _singlet_sigma(mol)
    energies, frames = [], []
    previous = None
    frame = np.eye(2)
    minimum = 1.
    for i, distance in enumerate(distances):
        if i % 32 == 0:
            emit("stage", {"name": "wavepacket_fci", "message": f"LiH 결합 길이별 FCI 계산 {i+1}/{len(distances)}"})
        coord = np.zeros((2, 3))
        coord[:, 2] = fraction * distance
        point = mol.set_geom_(coord, unit="Bohr", inplace=False)
        energy, x, states = _electronic_states(point, sector)
        if previous is not None:
            old, old_x, old_states = previous
            ao = gto.intor_cross("int1e_ovlp", old, point)
            overlap = old_states.T @ _determinant_overlap(old_x.T @ ao @ x) @ states
            # Fix electronic phases, then parallel-transport the two-state frame
            # using the orthogonal polar factor of the neighboring CI overlap.
            signs = np.where(np.diag(overlap) < 0, -1., 1.)
            states *= signs
            left, singular, right = np.linalg.svd(overlap * signs)
            minimum = min(minimum, float(singular[-1]))
            if minimum < .95 or min(abs(np.diag(overlap))) < .80:
                raise ValueError("인접 격자의 두 FCI 상태를 안정적으로 연결할 수 없습니다.")
            frame = (left @ right).T @ frame
        previous = point, x, states
        energies.append(energy)
        frames.append(frame)
    return np.asarray(energies), np.asarray(frames), minimum


def _propagate(energy, frames, r, mass, *, samples, stride, step_fs, snapshots=None):
    """Strang splitting. The sine basis imposes Dirichlet walls one step outside r."""
    dr = r[1] - r[0]
    kinetic = (np.arange(1, len(r) + 1) * np.pi / (dr * (len(r) + 1)))**2 / (2 * mass)
    transform = dst(np.eye(len(r)), type=1, norm="ortho")
    matrix = (transform * kinetic) @ transform.T + np.diag(energy[:, 0])
    _, vib = np.linalg.eigh(matrix)
    # Initial vertical Condon excitation of the lower vibrational ground state.
    psi = np.asarray(frames[:, 1, :] * vib[:, :1], dtype=complex)
    dt = step_fs / ATOMIC_TIME_FS
    half = np.exp(-.5j * dt * energy)
    potential = np.einsum("nji,nj,njk->nik", frames, half, frames)
    free = np.exp(-1j * dt * kinetic)
    rows = []
    for i in range(samples * stride + 1):
        if i % stride == 0:
            adiabatic = np.einsum("nij,nj->ni", frames, psi)
            probability = np.abs(adiabatic)**2
            density = probability.sum(axis=1)
            if snapshots is not None and i % (stride * 4) == 0:
                snapshots.append((density / (dr * lib.param.BOHR)).round(10).tolist())
            weight = np.abs(dst(psi, axis=0, type=1, norm="ortho"))**2
            total = (weight * kinetic[:, None]).sum() + np.sum(probability * energy)
            boundary = (r < r[0] + .2) | (r > r[-1] - .2)
            rows.append([i * step_fs, *probability.sum(axis=0), density @ r * lib.param.BOHR,
                         total * HARTREE_EV, density[boundary].sum()])
        if i < samples * stride:
            psi = np.einsum("nij,nj->ni", potential, psi)
            momentum = dst(psi, axis=0, type=1, norm="ortho")
            psi = dst(free[:, None] * momentum, axis=0, type=1, norm="ortho")
            psi = np.einsum("nij,nj->ni", potential, psi)
    return np.array(rows)


def run_wavepacket(mol, emit):
    """LiH J=0 vertical excitation, population dynamics and convergence checks."""
    mass = U_IN_ELECTRON_MASS / np.sum(1 / mol.atom_mass_list(isotope_avg=True))
    r = np.linspace(.55, 7., 257)[1:-1] / lib.param.BOHR
    energies, frames, minimum = _surfaces(mol, r, emit)
    lower_zero = float(energies[:, 0].min())
    energies -= lower_zero
    emit("stage", {"name": "wavepacket", "message": "두 전자 상태에서 핵 파동묶음을 전파하고 수치 오차를 확인합니다."})
    snapshots = []
    data = _propagate(energies, frames, r, mass, samples=120, stride=50, step_fs=.005, snapshots=snapshots)
    coarse_time = _propagate(energies, frames, r, mass, samples=120, stride=25, step_fs=.01)
    coarse_grid = _propagate(energies[1::2], frames[1::2], r[1::2], mass, samples=120, stride=50, step_fs=.005)
    diagnostics = {
        "max_norm_error": float(np.max(np.abs(data[:, 1:3].sum(axis=1) - 1))),
        "energy_range_ev": float(np.ptp(data[:, 4])),
        "max_edge_probability": float(np.max(data[:, 5])),
        "max_time_population_difference": float(np.max(np.abs(data[:, 1] - coarse_time[:, 1]))),
        "max_grid_population_difference": float(np.max(np.abs(data[:, 1] - coarse_grid[:, 1]))),
        "minimum_frame_singular_value": minimum,
    }
    if (
        not np.isfinite([*diagnostics.values()]).all()
        or diagnostics["max_norm_error"] > 1e-8 or diagnostics["energy_range_ev"] > 1e-5
        or diagnostics["max_edge_probability"] > 1e-8
        or diagnostics["max_time_population_difference"] > 1e-6
        or diagnostics["max_grid_population_difference"] > 1e-6
    ):
        raise ValueError("파동묶음의 보존량·경계·격자 세분 검증이 수치 허용 범위를 넘었습니다.")
    return {
        "model": "LiH STO-3G FCI, lowest two singlet Sigma+ states, J=0, vertical Condon preparation",
        "electronic_determinants": NDET, "ground_minimum_hartree": lower_zero,
        "reduced_mass_amu": float(mass / U_IN_ELECTRON_MASS),
        "r_angstrom": (r * lib.param.BOHR).tolist(), "potential_ev": (energies * HARTREE_EV).tolist(),
        "diabatic_frames": frames.tolist(), "time_step_fs": 0.005,
        "time_fs": data[:, 0].tolist(), "lower_population": data[:, 1].tolist(),
        "upper_population": data[:, 2].tolist(), "mean_r_angstrom": data[:, 3].tolist(),
        "energy_ev": data[:, 4].tolist(), "density_per_angstrom": snapshots,
        "snapshot_step_fs": 1., "diagnostics": diagnostics,
    }
