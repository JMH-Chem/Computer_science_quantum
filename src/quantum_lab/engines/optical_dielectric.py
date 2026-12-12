"""Independent-particle electronic dielectric response of a sampled insulator.

The length-gauge transition matrix is obtained from a symmetric derivative of
the occupied Bloch subspace. The analytic AO-pair transform includes the basis
derivative and the periodic Bloch phase. All k-space and energy calculations
use atomic units internally.
"""
from __future__ import annotations

import csv
from pathlib import Path

import numpy as np
from pyscf.pbc.df.ft_ao import ft_aopair_kpts
from pyscf.pbc.scf.hf import INVALID_ORBITAL_ENERGY

from .periodic_analysis import HARTREE_TO_EV, retained_orbital_mask

_STEP_BOHR_INV = 1.e-3
_DAMPING_EV = 0.2


def _periodic_overlap(cell, kpts, offset):
    # <u(k)|u(k+d)> = <psi(k)|exp(-i d.r)|psi(k+d)>.
    # Take the adjoint so PySCF's ket points stay on the unshifted BvK mesh.
    pairs = ft_aopair_kpts(cell, np.zeros((1, 3)), q=-offset, kptjs=kpts)
    return pairs[:, 0].conj().transpose(0, 2, 1)


def _transport(coeff, shifted, overlap, nocc):
    """Remove arbitrary occupied rotations, including degenerate-band mixing."""
    projected = coeff.conj().transpose(0, 2, 1) @ overlap @ shifted[:, :, :nocc]
    u, values, vh = np.linalg.svd(projected[:, :nocc])
    if values.min() < .95 or values.max() > 1.0001:
        raise ValueError("이웃 k점의 점유 부분공간을 안정적으로 연결할 수 없습니다.")
    align = (u @ vh).conj().transpose(0, 2, 1)
    return projected[:, nocc:] @ align, float(values.min())


def _transitions(mf, kpts, nocc, valid, emit, step=_STEP_BOHR_INV):
    energy = np.atleast_2d(mf.mo_energy)
    coeff = np.asarray(mf.mo_coeff)
    if coeff.ndim == 2:
        coeff = coeff[None]
    differences = energy[:, nocc:, None] - energy[:, None, :nocc]
    kept = valid[:, nocc:]
    energies = differences[kept].ravel()
    if not len(energies) or np.any(energies <= 0):
        raise ValueError("양의 수직 전이 에너지를 확인할 수 없습니다.")
    gradients = []
    minimum = 1.
    for direction, offset in zip("xyz", np.eye(3) * step, strict=True):
        emit("stage", {"name": "dielectric", "message": f"{direction}축 인접 k점에서 밴드 전이 행렬 계산"})
        neighbors = []
        for sign in (-1, 1):
            eig, vectors = mf.get_bands(kpts + sign * offset)
            shifted = np.asarray(vectors)
            shifted_valid = retained_orbital_mask(eig, shifted, INVALID_ORBITAL_ENERGY)
            if not np.array_equal(shifted_valid, valid):
                raise ValueError("인접 k점에서 보존된 기저 차원이 변해 광학 행렬을 신뢰할 수 없습니다.")
            levels = np.atleast_2d(eig)
            if (levels[:, nocc] - levels[:, nocc - 1] <= 1.e-7).any():
                raise ValueError("인접 k점의 점유 밴드와 비점유 밴드가 분리되지 않았습니다.")
            matrix = _periodic_overlap(mf.cell, kpts, sign * offset)
            block, singular = _transport(coeff, shifted, matrix, nocc)
            minimum = min(minimum, singular)
            neighbors.append(block)
        derivative = (neighbors[1] - neighbors[0]) / (2 * step)
        gradients.append(derivative[kept].ravel())
    return energies, np.stack(gradients, axis=1), minimum


def _response(energies, dipoles, volume, nk, axis_ev, damping_ev):
    """Spin-degenerate Lorentz response, with damping multiplying -iω."""
    if (not np.isfinite(energies).all() or not np.isfinite(dipoles).all() or (energies <= 0).any()
            or not volume > 0 or not nk > 0 or not damping_ev > 0):
        raise ValueError("광학 응답 계산에 필요한 에너지와 전이 행렬을 확인하세요.")
    omega = np.asarray(axis_ev) / HARTREE_TO_EV
    pole = omega * (omega + 1j * damping_ev / HARTREE_TO_EV)
    response = np.ones((len(axis_ev), 3), dtype=complex)
    # 4π/Ω for the macroscopic field, 2 for spin, 2 for both resonance terms.
    prefactor = 16 * np.pi / (volume * nk)
    for first in range(0, len(energies), 512):
        selection = slice(first, first + 512)
        delta = energies[selection]
        lorentz = delta / (delta**2 - pole[:, None])
        response += prefactor * (lorentz @ (np.abs(dipoles[selection]) ** 2))
    return response


def optical_dielectric(mf, kpts, nocc, valid, workdir: Path, emit):
    energies, dipoles, overlap = _transitions(mf, kpts, nocc, valid, emit)
    axis = np.linspace(0., 30., 1201)
    epsilon = _response(energies, dipoles, mf.cell.vol, len(kpts), axis, _DAMPING_EV)
    if not np.isfinite(epsilon).all() or (epsilon.imag < -1.e-10).any():
        raise ValueError("광학 응답이 유한하지 않거나 흡수 부호가 유효하지 않습니다.")
    with (workdir / "optical-dielectric.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["energy_ev", "epsilon1_xx", "epsilon1_yy", "epsilon1_zz",
                         "epsilon2_xx", "epsilon2_yy", "epsilon2_zz"])
        writer.writerows(np.column_stack((axis, epsilon.real, epsilon.imag)))
    return {
        "method": "Independent-particle interband response, length gauge, diagonal Cartesian components",
        "kpoint_count": len(kpts), "interband_pairs": len(energies), "damping_ev": _DAMPING_EV,
        "step_bohr_inverse": _STEP_BOHR_INV, "minimum_occupied_overlap": overlap,
        "energy_ev": axis.tolist(), "components": ["xx", "yy", "zz"],
        "epsilon1": epsilon.real.T.tolist(), "epsilon2": epsilon.imag.T.tolist(),
        "static_electronic": epsilon[0].real.tolist(),
        "direct_gap_scf_ev": float(energies.min() * HARTREE_TO_EV),
        "limitations": [
            "균일 SCF k점의 수직 전이만 사용합니다. 기저, k점 및 FFT 격자에 대한 수렴을 점검하세요.",
            "전자 응답의 대각 성분만 계산합니다. 엑시톤, 국소장, 이온 운동, 자유 전하 및 준입자 보정은 제외됩니다.",
        ],
    }
