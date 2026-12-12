"""Canonical gas-phase, unimolecular TST on two verified IRC endpoints."""
from __future__ import annotations

import csv
import math

import numpy as np
from ase.data import covalent_radii
from pyscf.data import nist
from scipy.sparse.csgraph import connected_components

from .properties import SPIN_WARNING
from .thermochemistry import SYMMETRY_TOLERANCE_BOHR, thermal_state

HARTREE_TO_KJ_MOL = nist.HARTREE2J * nist.AVOGADRO / 1000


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


def _rrho_state(mf, frequencies_cm1, temperatures, pressure, qrrho_cutoff_cm1):
    frequencies = np.asarray(frequencies_cm1, dtype=float)
    vibrations = frequencies[frequencies > 0]
    states = [thermal_state(mf.mol, float(mf.e_tot), vibrations, t, pressure, qrrho_cutoff_cm1)
              for t in temperatures]
    result = {"electronic_energy_hartree": float(mf.e_tot), "point_group": states[0]["point_group"],
              "rotational_symmetry_number": states[0]["rotational_symmetry_number"],
              "positive_mode_count": len(vibrations),
              "gibbs_hartree": [s["gibbs_energy_hartree"] for s in states]}
    if qrrho_cutoff_cm1 is not None:
        result["rrho_gibbs_hartree"] = [s["rrho_gibbs_energy_hartree"] for s in states]
    return result


def compute_tst(saddle, reaction, endpoints, temperatures, pressure, qrrho_cutoff_cm1=None, *, wigner=False):
    """Use the SCF models actually evaluated by this IRC and their matched Hessians."""
    validate_temperatures(temperatures)
    result = {"model": "gas-phase unimolecular canonical TST / RRHO", "computed": False, "rows": [],
              "temperatures_kelvin": list(temperatures), "pressure_pa": pressure,
              "transmission_coefficient": 1.0, "additional_path_degeneracy": 1, "rate_logarithm": "natural",
              "symmetry_tolerance_bohr": SYMMETRY_TOLERANCE_BOHR,
              "connectivity_test": "each minimum is one component at 1.30 × summed ASE covalent radii",
              "wigner": wigner,
              "warnings": ["기본 속도는 기체 RRHO·단일 경로의 고전 전이상태이론입니다. 재교차와 추가 등가 경로를 보정하지 않습니다."]}
    if qrrho_cutoff_cm1 is not None:
        result["model"] += " + Grimme qRRHO entropy"
        result["qrrho_cutoff_cm1"] = qrrho_cutoff_cm1
        result["warnings"].append("전이상태와 두 최소점 모두 진동 엔트로피에만 Grimme 준조화 보정을 적용했습니다.")
    paths = reaction.get("paths", [])
    if (not reaction.get("first_order_saddle") or len(paths) != 2 or set(endpoints) != {"forward", "backward"}
            or not all(path["converged"] and path["endpoint"]["minimum"] for path in paths)):
        return {**result, "reason": "허수 모드 하나인 전이상태와 양방향 IRC의 두 수렴된 최소점이 필요합니다."}
    if reaction.get("spin_contaminated") or any(
        path["endpoint"].get("spin_contaminated") or any(p.get("spin_contaminated") for p in path.get("points", []))
        for path in paths
    ):
        return {**result, "reason": SPIN_WARNING}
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
        ts = _rrho_state(saddle, frequencies, temperatures, pressure, qrrho_cutoff_cm1)
        minima = {direction: _rrho_state(mf, spectra[direction], temperatures, pressure, qrrho_cutoff_cm1)
                  for direction, mf in endpoints.items()}
    except (ValueError, FloatingPointError, np.linalg.LinAlgError) as exc:
        return {**result, "reason": f"RRHO 자유에너지를 계산하지 못했습니다. {exc}"}
    if wigner:
        # h*c*|wavenumber|/k_B, with c in m/s and the imaginary mode in cm^-1.
        barrier_temperature = nist.PLANCK * nist.LIGHT_SPEED_SI * 100 * abs(min(frequencies)) / nist.BOLTZMANN
        crossover = barrier_temperature / (2 * math.pi)
        result["wigner_crossover_kelvin"] = crossover
        result["warnings"].append(
            "Wigner 터널링은 포물선 장벽의 고온 2차 근사입니다. 보정 계수가 1에서 크게 벗어나면 정량 해석에 주의하세요."
        )
        if min(temperatures) <= crossover:
            result["warnings"].append("터널링 전환 온도 이하의 Wigner 값은 정량적인 속도 예측에 적합하지 않습니다.")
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
            if wigner:
                factor = 1 + (barrier_temperature / temperature)**2 / 24
                corrected_log = log_k + math.log(factor)
                corrected = math.exp(corrected_log) if corrected_log <= math.log(np.finfo(float).max) else None
                rows[-1].update(wigner_factor=factor, wigner_below_crossover=temperature <= crossover,
                                wigner_rate_s_inverse=corrected if corrected else None,
                                wigner_log_rate_s_inverse=corrected_log)
    return {**result, "computed": True, "rows": rows, "excluded_imaginary_frequency_cm1": min(frequencies),
            "saddle": ts, "endpoints": minima}


def write_tst_csv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)
