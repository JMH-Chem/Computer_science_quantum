"""Shared gas-phase partition functions for frequencies, conformers and TST."""

from __future__ import annotations

import math
from types import SimpleNamespace

import numpy as np
from pyscf import lib, symm
from pyscf.data import nist
from pyscf.hessian import thermo

# Unconstrained optimizations leave small displacements from exact symmetry.
SYMMETRY_TOLERANCE_BOHR = 1e-3
WAVENUMBER_PER_FREQUENCY_AU = math.sqrt(nist.HARTREE2J / (nist.ATOMIC_MASS * nist.BOHR_SI**2)) / (
    2 * math.pi * nist.LIGHT_SPEED_SI * 100
)
NEAR_LINEAR_WARNING = (
    "거의 직선인 구조에서 굽힘 진동과 회전의 구분이 수치 오차에 민감해 열화학을 보류했습니다. "
    "선형 구조인지 확인한 뒤 더 엄격한 조건으로 구조를 최적화하세요."
)


def rotor_type(mol):
    """Flag the narrow region where 3N−5 vs 3N−6 can change on rounding."""
    if mol.natm == 2:
        return "linear"
    coords = mol.atom_coords()
    lengths = np.linalg.svd(coords - coords.mean(axis=0), compute_uv=False)
    ratio = lengths[1] / lengths[0]
    if ratio <= 1e-7:
        return "linear"
    if ratio < 2e-3:
        return "near_linear"
    return "nonlinear"


def isotopologue(mol, mass_numbers):
    """Return a mass/symmetry-only copy. Never change the electronic molecule."""
    from rdkit.Chem import GetPeriodicTable

    if (len(mass_numbers) != mol.natm or not any(mass_numbers)
            or any(type(a) is not int or not 0 <= a <= 300 for a in mass_numbers)):
        raise ValueError("원자마다 동위원소 질량수 또는 0을 입력하고 한 원자 이상을 치환하세요.")
    table = GetPeriodicTable()
    isotopes = mol.copy()
    isotopes._atom = list(mol._atom)
    isotopes.nucprop = dict(mol.nucprop or {})
    for i, number in enumerate(mass_numbers):
        if number == 0:
            continue
        symbol = mol.atom_pure_symbol(i)
        mass = table.GetMassForIsotope(int(mol.atom_charge(i)), number)
        if not math.isfinite(mass) or mass <= 0:
            raise ValueError(f"{i+1}번 원자 {symbol}-{number}의 동위원소 질량을 확인할 수 없습니다.")
        # PySCF reads site masses from 1-based nucprop, and distinguishes
        # decorated element symbols when finding symmetry-equivalent sites.
        isotopes.nucprop[i+1] = {"mass": mass}
        isotopes._atom[i] = (f"{symbol}{number}", mol._atom[i][1])
    return isotopes


def thermal_state(mol, energy_hartree, frequencies_cm1, temperature, pressure, qrrho_cutoff_cm1=None):
    """One state at one T,P. Pass only the physical positive modes of that state."""
    frequencies = np.asarray(frequencies_cm1, dtype=float)
    if frequencies.ndim != 1 or not frequencies.size or not np.isfinite(frequencies).all() or np.any(frequencies <= 0):
        raise ValueError("열화학에는 양의 진동수가 필요합니다.")
    if qrrho_cutoff_cm1 is not None and not 1 <= qrrho_cutoff_cm1 <= 500:
        raise ValueError("준조화 엔트로피 전환 진동수는 1~500 cm⁻¹입니다.")
    if rotor_type(mol) == "near_linear":
        raise ValueError(NEAR_LINEAR_WARNING)
    model = SimpleNamespace(mol=mol, e_tot=energy_hartree)
    modes = frequencies / WAVENUMBER_PER_FREQUENCY_AU
    with lib.temporary_env(symm.geom, TOLERANCE=SYMMETRY_TOLERANCE_BOHR):
        group = symm.detect_symm(mol._atom)[0]
        rrho = thermo.thermo(model, modes, temperature=temperature, pressure=pressure)
        values = rrho
        if qrrho_cutoff_cm1 is not None:
            values = thermo.thermo(model, modes, temperature=temperature, pressure=pressure,
                                   qrrho=True, qrrho_freq0=qrrho_cutoff_cm1, qrrho_enthalpy=False)
    result = {
        "model": "ideal-gas RRHO" if values is rrho else "ideal-gas RRHO + Grimme qRRHO entropy",
        "temperature_kelvin": temperature, "pressure_pa": pressure, "point_group": group,
        "symmetry_tolerance_bohr": SYMMETRY_TOLERANCE_BOHR,
        "rotational_symmetry_number": int(values["sym_number"][0]),
        "frequency_scaling_factor": 1,
        "internal_energy_hartree": float(values["E_tot"][0]),
        "enthalpy_hartree": float(values["H_tot"][0]),
        "gibbs_energy_hartree": float(values["G_tot"][0]),
        "entropy_hartree_per_kelvin": float(values["S_tot"][0]),
        "heat_capacity_cv_hartree_per_kelvin": float(values["Cv_tot"][0]),
        "heat_capacity_cp_hartree_per_kelvin": float(values["Cp_tot"][0]),
    }
    if qrrho_cutoff_cm1 is not None:
        result.update(qrrho_cutoff_cm1=qrrho_cutoff_cm1, qrrho_bav_kg_m2=float(values["qrrho_bav"][0]),
                      rrho_gibbs_energy_hartree=float(rrho["G_tot"][0]),
                      rrho_entropy_hartree_per_kelvin=float(rrho["S_tot"][0]))
    if any(not math.isfinite(x) for x in result.values() if isinstance(x, float)):
        raise ValueError("유한한 열화학 값을 얻지 못했습니다.")
    return result
