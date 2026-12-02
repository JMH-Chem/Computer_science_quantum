"""Canonical gas-phase, unimolecular TST on two verified IRC endpoints."""
from __future__ import annotations

import csv
import math

import numpy as np
from ase.data import covalent_radii
from pyscf import lib, symm
from pyscf.data import nist
from pyscf.hessian import thermo
from scipy.sparse.csgraph import connected_components

# Optimized, symmetry-unconstrained stationary coordinates have finite precision.
# Record the point-group detection tolerance and each resulting external symmetry number.
SYMMETRY_TOLERANCE_BOHR = 1e-3
HARTREE_TO_KJ_MOL = nist.HARTREE2J * nist.AVOGADRO / 1000
WAVENUMBER_PER_FREQUENCY_AU = math.sqrt(nist.HARTREE2J / (nist.ATOMIC_MASS * nist.BOHR_SI**2)) / (
    2 * math.pi * nist.LIGHT_SPEED_SI * 100
)


def validate_temperatures(temperatures):
    if (not isinstance(temperatures, (list, tuple)) or not 1 <= len(temperatures) <= 12
            or not all(isinstance(t, (int, float)) and not isinstance(t, bool)
                       and math.isfinite(t) and 1 <= t <= 5000 for t in temperatures)
            or len(set(temperatures)) != len(temperatures)):
        raise ValueError("TST 온도는 1–5000 K의 서로 다른 값 1–12개로 지정하세요.")


def _single_molecule(mol):
    positions = mol.atom_coords(unit="Angstrom")
    distances = np.linalg.norm(positions[:, None] - positions, axis=-1)
    radii = covalent_radii[mol.atom_charges()]
    bonded = distances <= 1.3 * (radii[:, None] + radii)
    return connected_components(bonded, directed=False, return_labels=False) == 1


def _rrho_state(mf, frequencies_cm1, temperatures, pressure):
    frequencies = np.asarray(frequencies_cm1, dtype=float)
    vibrations = frequencies[frequencies > 0] / WAVENUMBER_PER_FREQUENCY_AU
    gibbs = []
    with lib.temporary_env(symm.geom, TOLERANCE=SYMMETRY_TOLERANCE_BOHR):
        point_group = symm.detect_symm(mf.mol._atom)[0]
        for temperature in temperatures:
            values = thermo.thermo(mf, vibrations, temperature=temperature, pressure=pressure)
            gibbs.append(float(values["G_tot"][0]))
    if not np.isfinite(gibbs).all():
        raise ValueError("유한한 RRHO 자유에너지를 얻지 못했습니다.")
    return {"electronic_energy_hartree": float(mf.e_tot), "point_group": point_group,
            "rotational_symmetry_number": int(values["sym_number"][0]),
            "positive_mode_count": len(vibrations), "gibbs_hartree": gibbs}


def compute_tst(saddle, reaction, endpoints, temperatures, pressure):
    """Use the SCF models actually evaluated by this IRC and their matched Hessians."""
    validate_temperatures(temperatures)
    result = {"model": "gas-phase unimolecular canonical TST / RRHO", "computed": False, "rows": [],
              "temperatures_kelvin": list(temperatures), "pressure_pa": pressure,
              "transmission_coefficient": 1.0, "additional_path_degeneracy": 1, "rate_logarithm": "natural",
              "symmetry_tolerance_bohr": SYMMETRY_TOLERANCE_BOHR,
              "connectivity_test": "each minimum is one component at 1.30 × summed ASE covalent radii",
              "warnings": ["기체 RRHO·단일 경로의 고전 전이상태이론입니다. 터널링, 재교차, 추가 등가 경로를 보정하지 않습니다."]}
    paths = reaction.get("paths", [])
    if (not reaction.get("first_order_saddle") or len(paths) != 2 or set(endpoints) != {"forward", "backward"}
            or not all(path["converged"] and path["endpoint"]["minimum"] for path in paths)):
        return {**result, "reason": "허수 모드 하나인 전이상태와 양방향 IRC의 두 수렴된 최소점이 필요합니다."}
    if not all(_single_molecule(endpoint.mol) for endpoint in endpoints.values()):
        return {**result, "reason": "IRC 끝점이 여러 분자 조각으로 분리되어 단분자 속도상수를 계산할 수 없습니다."}

    frequencies = reaction["frequencies_cm1"]
    spectra = {p["direction"]: p["endpoint"]["frequencies_cm1"] for p in paths}
    if (not np.isfinite(frequencies).all() or sum(f < 0 for f in frequencies) != 1 or 0 in frequencies
            or not all(positive and all(math.isfinite(f) and f > 0 for f in positive)
                       for positive in spectra.values())):
        return {**result, "reason": "전이상태의 반응좌표 한 개를 제외한 모든 진동수가 양수여야 합니다."}
    if any(0 < f < 100 for spectrum in (frequencies, *spectra.values()) for f in spectrum):
        result["warnings"].append("100 cm⁻¹ 미만의 저주파 모드가 있습니다. 조화 엔트로피와 속도는 내부 회전에 민감합니다.")
    try:
        ts = _rrho_state(saddle, frequencies, temperatures, pressure)
        minima = {direction: _rrho_state(mf, spectra[direction], temperatures, pressure)
                  for direction, mf in endpoints.items()}
    except (ValueError, FloatingPointError, np.linalg.LinAlgError) as exc:
        return {**result, "reason": f"RRHO 자유에너지를 계산하지 못했습니다. {exc}"}
    rows = []
    for i, temperature in enumerate(temperatures):
        ts_g = ts["gibbs_hartree"][i]
        for direction, opposite in (("forward", "backward"), ("backward", "forward")):
            origin_g = minima[direction]["gibbs_hartree"][i]
            activation = ts_g - origin_g
            thermal_energy = nist.BOLTZMANN * temperature
            log_k = math.log(thermal_energy / nist.PLANCK) - activation * nist.HARTREE2J / thermal_energy
            if not math.isfinite(log_k):
                return {**result, "reason": "유한한 로그 속도상수를 얻지 못했습니다."}
            rate = math.exp(log_k) if log_k <= math.log(np.finfo(float).max) else None
            rows.append({"temperature_kelvin": temperature, "origin": direction,
                         "activation_gibbs_kj_mol": activation * HARTREE_TO_KJ_MOL,
                         "reaction_gibbs_kj_mol": (minima[opposite]["gibbs_hartree"][i] - origin_g) * HARTREE_TO_KJ_MOL,
                         "rate_s_inverse": rate if rate else None, "log_rate_s_inverse": log_k,
                         "endpoint_gibbs_hartree": origin_g, "ts_gibbs_hartree": ts_g})
    return {**result, "computed": True, "rows": rows, "excluded_imaginary_frequency_cm1": min(frequencies),
            "saddle": ts, "endpoints": minima}


def write_tst_csv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
