"""Harmonic Gamma-point modes from central finite differences of periodic SCF forces."""
from __future__ import annotations

import csv
import json
import shutil
from pathlib import Path

import numpy as np
from scipy.constants import angstrom, atomic_mass, c, electron_volt

_WAVENUMBER_FACTOR = np.sqrt(electron_volt / (angstrom**2 * atomic_mass)) / (2 * np.pi * c * 100)
_STATIONARY_FORCE_EV_ANGSTROM = 0.01


def _modes(hessian: np.ndarray, masses: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    inv_sqrt_m = np.repeat(1 / np.sqrt(masses), 3)
    dynamic = inv_sqrt_m[:, None] * hessian * inv_sqrt_m[None, :]
    values, vectors = np.linalg.eigh(dynamic)
    # Suppress only eigenvalues below floating-point diagonalization accuracy.
    epsilon = np.finfo(float).eps * len(values) * np.max(np.abs(values))
    values[np.abs(values) <= epsilon] = 0
    return np.sign(values) * np.sqrt(np.abs(values)) * _WAVENUMBER_FACTOR, vectors


def _spectrum(hessian, masses):
    n = len(masses)
    if (not np.all(np.isfinite(masses)) or np.any(masses <= 0)
            or hessian.shape != (3 * n, 3 * n) or not np.isfinite(hessian).all()):
        raise ValueError("포논 힘 상수 및 원자 질량이 유효해야 합니다.")
    symmetric = (hessian + hessian.T) / 2
    # The three uniform Cartesian translations are null vectors of the force constants.
    translations = np.tile(np.eye(3), (n, 1)) / np.sqrt(n)
    projection = np.eye(3 * n) - translations @ translations.T
    corrected = projection @ symmetric @ projection
    raw, _ = _modes(symmetric, masses)
    frequencies, vectors = _modes((corrected + corrected.T) / 2, masses)
    return {
        "frequencies_cm1": frequencies.tolist(), "raw_frequencies_cm1": raw.tolist(),
        "mass_weighted_eigenvectors": vectors.T.reshape(3 * n, n, 3).tolist(),
        "max_hessian_asymmetry_ev_angstrom2": float(np.abs(hessian - hessian.T).max()),
        "max_asr_correction_ev_angstrom2": float(np.abs(symmetric - corrected).max()),
    }


def _forces(result, n):
    forces = np.asarray(result.get("forces_ev_angstrom"), dtype=float)
    if forces.shape != (n, 3) or not np.isfinite(forces).all():
        raise ValueError("포논 계산에는 모든 원자의 유한한 힘 벡터가 필요합니다.")
    return forces


def _preserve_failed_sample(directory, workdir):
    for name in ("pw.in", "pw.out", "pw.schema.xml"):
        source = directory / name
        if source.is_file():
            shutil.copyfile(source, workdir / f"failed-displacement-{name}")


def run_gamma(spec, atoms, emit, workdir: Path, scratch: Path, calculate):
    displacement = spec.phonon_displacement_angstrom or 0.01
    scf_spec = spec.model_copy(update={"task": "single_point", "phonon_displacement_angstrom": None})
    result = calculate(scf_spec, atoms, workdir, emit)
    result["task"] = "phonons"
    if not result["converged"]:
        result["warnings"].append("기준 구조의 SCF가 수렴하지 않아 포논 계산을 중단했습니다.")
        return result
    n = len(atoms)
    masses = atoms.get_masses()
    base_forces = _forces(result, n)
    max_force = float(np.linalg.norm(base_forces, axis=1).max())
    samples = []
    hessian = np.empty((3 * n, 3 * n))
    completed = 0
    for column in range(3 * n):
        site, axis = divmod(column, 3)
        forces = []
        for sign in (-1, 1):
            emit("stage", {"name": "phonons",
                           "message": f"Γ 포논 변위 {completed + 1}/{6*n} · 원자 {site + 1}, {'xyz'[axis]}"})
            displaced = atoms.copy()
            displaced.positions[site, axis] += sign * displacement
            directory = scratch / f"displacement-{completed + 1}"
            directory.mkdir()
            try:
                # Only the reference geometry contributes to the main SCF convergence trace.
                sample = calculate(scf_spec, displaced, directory, lambda *_: None)
                if not sample["converged"]:
                    raise RuntimeError("SCF가 수렴하지 않았습니다.")
                force = _forces(sample, n)
            except (ValueError, RuntimeError) as exc:
                _preserve_failed_sample(directory, workdir)
                raise RuntimeError(f"포논 변위 {completed + 1}/{6*n} 계산 실패. failed-displacement-pw.out 확인: {exc}") from exc
            forces.append(force)
            samples.append({"atom_index": site, "axis": "xyz"[axis], "offset_angstrom": sign * displacement,
                            "forces_ev_angstrom": force.tolist()})
            shutil.rmtree(directory)
            completed += 1
        hessian[:, column] = -(forces[1] - forces[0]).ravel() / (2 * displacement)
    phonons = {
        "q_fractional": [0, 0, 0], "displacement_angstrom": displacement, "displaced_calculations": completed,
        "masses_amu": masses.tolist(), "mass_source": "ASE atomic_masses (IUPAC standard atomic weights; "
                                                     "representative isotope where a standard weight is unavailable)",
        "reference_max_force_ev_angstrom": max_force,
        "stationary_force_threshold_ev_angstrom": _STATIONARY_FORCE_EV_ANGSTROM,
        "stationary": max_force <= _STATIONARY_FORCE_EV_ANGSTROM,
        "acoustic_sum_rule": "Orthogonal projection of the symmetrized Cartesian force constants onto the space "
                             "perpendicular to uniform translations.",
        **_spectrum(hessian, masses),
    }
    result["phonons"] = phonons
    result["warnings"].append("Γ점의 고정 셀 조화 진동입니다. 음수는 허수 진동수이며, 다른 파수의 불안정성과 극성 결정의 LO–TO 분리는 계산 범위 밖입니다.")
    if not phonons["stationary"]:
        result["warnings"].append("기준 구조의 최대 힘이 0.01 eV/Å을 초과합니다. 구조를 완화한 뒤 진동수를 해석하세요.")
    with (workdir / "phonons.csv").open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(["spectrum", "frequency_rank", "signed_frequency_cm-1"])
        for name, key in (("raw_symmetrized", "raw_frequencies_cm1"), ("acoustic_sum_rule", "frequencies_cm1")):
            writer.writerows((name, rank, v) for rank, v in enumerate(phonons[key], start=1))
    (workdir / "phonon-forces.json").write_text(json.dumps({
        "atom_index_base": 0, "reference_forces_ev_angstrom": base_forces.tolist(), "samples": samples,
        "cartesian_force_constants_ev_angstrom2": hessian.tolist(),
        "force_constant_index_order": "atom-major xyz; row = force component, column = displaced coordinate",
        "masses_amu": masses.tolist(),
    }, allow_nan=False), encoding="utf-8")
    result["analysis_artifacts"].extend(["phonons.csv", "phonon-forces.json"])
    return result
