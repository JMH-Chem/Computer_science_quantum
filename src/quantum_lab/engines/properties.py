"""Reference-density populations and molecular harmonic analysis.

Normal modes are mass-normalized Cartesian displacements, not trajectories.
Thermochemistry uses an ideal gas, rigid rotor and unscaled harmonic oscillator;
it is withheld for a nonstationary structure or nonpositive vibrational modes.
"""
from __future__ import annotations

import csv
import inspect
from copy import copy
from pathlib import Path

import numpy as np
from pyscf import lib
from pyscf.data import nist
from pyscf.hessian import thermo
from scipy.constants import Avogadro, atomic_mass, c, elementary_charge, epsilon_0

from ..storage import atomic_json
from .raman import run_raman
from .thermochemistry import NEAR_LINEAR_WARNING, isotopologue, rotor_type, thermal_state

STATIONARITY_THRESHOLD = 4.5e-4  # maximum Cartesian gradient, Eh/bohr
SPIN_CONTAMINATION_THRESHOLD = 0.1
SPIN_WARNING = "목표 스핀 대비 ⟨S²⟩ 차이가 0.1을 초과해 열화학·반응속도를 보류했습니다. 전자 상태를 확인하세요."
IR_STEP_BOHR = 0.005
# d(mu/e bohr)/d(r/bohr) contracted with modes normalized in amu^-1/2.
# SI integrated molar intensity, converted from m/mol to km/mol.
IR_INTENSITY_FACTOR = Avogadro * elementary_charge**2 / (12 * epsilon_0 * c**2 * atomic_mass) / 1000
CM1_TO_HARTREE = nist.PLANCK * nist.LIGHT_SPEED_SI * 100 / nist.HARTREE2J


def _finite_array(value, description: str) -> np.ndarray:
    array = np.asarray(value, dtype=float)
    if not np.isfinite(array).all():
        raise ValueError(f"Nonfinite {description}; no successful property result was produced.")
    return array


def nuclear_gradient(mf):
    """Use the derivative of the same moving atom-centered quadrature as the SCF."""
    gradient = mf.nuc_grad_method()
    if hasattr(mf, "xc"):
        gradient.grid_response = True
    return gradient


def spin_diagnostics(mf):
    square, multiplicity = mf.spin_square()
    expected = mf.mol.spin / 2 * (mf.mol.spin / 2 + 1)
    if not np.isfinite([square, multiplicity]).all():
        raise ValueError("전자 스핀을 확인할 수 없습니다.")
    return {"spin_square": float(square), "spin_multiplicity": float(multiplicity),
            "expected_spin_square": expected, "spin_contamination": float(square - expected),
            "spin_contamination_threshold": SPIN_CONTAMINATION_THRESHOLD,
            "spin_contaminated": bool(abs(square - expected) > SPIN_CONTAMINATION_THRESHOLD)}


def analyze_properties(mf) -> dict:
    """Analyze the supplied converged mean-field density without new SCF work.

    Mulliken and symmetric Löwdin populations depend on the selected AO basis.
    When the caller subsequently computes a correlated energy, these continue
    to describe the HF reference and must retain that explicit model label.
    """
    if not mf.converged:
        raise ValueError("Population analysis requires a converged SCF reference.")
    mol = mf.mol
    dm = _finite_array(mf.make_rdm1(), "density matrix")
    unrestricted = dm.ndim == 3
    total_dm = dm.sum(axis=0) if unrestricted else dm
    overlap = _finite_array(mf.get_ovlp(), "overlap matrix")
    eigenvalues, eigenvectors = np.linalg.eigh(overlap)
    if np.min(eigenvalues) <= 0:
        raise ValueError("Löwdin populations require a positive-definite overlap matrix.")
    root_overlap = (eigenvectors * np.sqrt(eigenvalues)) @ eigenvectors.T
    mulliken_ao = np.diag(total_dm @ overlap)
    lowdin_ao = np.diag(root_overlap @ total_dm @ root_overlap)
    slices = mol.aoslice_by_atom()
    nuclear = mol.atom_charges()
    mulliken = [float(z - mulliken_ao[p0:p1].sum()) for z, (_, _, p0, p1) in zip(nuclear, slices)]
    lowdin = [float(z - lowdin_ao[p0:p1].sum()) for z, (_, _, p0, p1) in zip(nuclear, slices)]
    dipole = _finite_array(mf.dip_moment(unit="Debye", verbose=0), "dipole moment")
    is_dft = hasattr(mf, "xc")
    model = ("UKS" if unrestricted else "RKS") if is_dft else ("UHF" if unrestricted else "RHF")
    warnings = ["Mulliken·Löwdin 부분 전하는 기저와 분할 방식에 의존하며 직접 관측되는 원자 전하가 아닙니다."]
    if mol.charge:
        warnings.append("전하를 띤 분자의 쌍극자 모멘트는 좌표 원점에 의존합니다.")
    if getattr(mol, "_ecp", None):
        warnings.append("ECP 계산의 전자밀도와 population은 명시적으로 남긴 가전자와 유효 핵전하를 사용합니다.")
    return {
        "reference_model": model,
        "mulliken_charges": mulliken,
        "lowdin_charges": lowdin,
        "mulliken_charge_sum": float(sum(mulliken)),
        "lowdin_charge_sum": float(sum(lowdin)),
        "dipole_debye": dipole.tolist(),
        "dipole_magnitude_debye": float(np.linalg.norm(dipole)),
        **spin_diagnostics(mf),
        "units": {"charges": "elementary_charge", "dipole": "debye"},
        "warnings": warnings,
    }


def _displaced_reference(mf, mol):
    """Retain numerical settings while giving the displaced SCF separate caches."""
    displaced = mf.copy()
    # SCF.copy is shallow. Resetting shared DFT grids would otherwise mutate the
    # parent's grids and associate its density with the final displaced geometry.
    for name in ("grids", "nlcgrids", "second_grids"):
        grid = getattr(mf, name, None)
        if grid is not None:
            setattr(displaced, name, copy(grid))
    displaced.reset(mol)
    displaced.chkfile = None
    displaced.callback = None
    displaced.verbose = 0
    return displaced


def moving_grid_hessian(mf):
    return hasattr(mf, "xc") and mf.grids.level == 0


def _grid_hessian(mf, workdir, emit=None):
    """Differentiate moving-grid gradients where a frozen-grid Hessian is especially unsafe."""
    h = .001
    reference = mf.mol.atom_coords()
    n = reference.size
    density = mf.make_rdm1()
    matrix = np.zeros((n, n))
    info = {"step_bohr": h, "completed": False, "gradient_evaluations": 0,
            "method": "central differences of moving-grid gradients"}
    try:
        for i in range(n):
            for sign in (-1, 1):
                displacement = reference.copy()
                displacement.flat[i] += sign * h
                mol = mf.mol.set_geom_(displacement, unit="Bohr", inplace=False)
                displaced = _displaced_reference(mf, mol)
                displaced.conv_tol = min(1e-11, mf.conv_tol)
                displaced.kernel(dm0=density)
                if not displaced.converged:
                    raise RuntimeError("변위 구조의 SCF 미수렴으로 수치 Hessian을 계산할 수 없습니다.")
                gradient = _finite_array(nuclear_gradient(displaced).kernel(), "displaced gradient")
                matrix[i] += sign * gradient.ravel() / (2*h)
                info["gradient_evaluations"] += 1
            if emit:
                emit("stage", {"name": "hessian", "message": f"이동 격자 기울기 {2*i+2}/{2*n}"})
        mismatch = float(np.max(np.abs(matrix - matrix.T)))
        info["max_asymmetry_hartree_bohr2"] = mismatch
        if mismatch > 1e-3:
            raise RuntimeError("수치 Hessian의 비대칭이 큽니다. 격자와 SCF 조건을 강화하세요.")
        info["completed"] = True
        symmetric = (matrix + matrix.T) * .5
        return symmetric.reshape(mf.mol.natm, 3, mf.mol.natm, 3).transpose(0, 2, 1, 3), []
    finally:
        atomic_json(workdir / "hessian-response.json", info)


def _checked_hessian(solver, workdir: Path) -> tuple[np.ndarray, list[dict]]:
    """Verify every returned CPSCF Krylov solution against its actual equation.

    Some Krylov paths warn and return when their subspace becomes dependent
    before the residual meets tolerance. A finite Hessian alone cannot certify
    that response solution. Calls are scoped to this calculation process and
    the original library function is restored even when a solver raises.
    """
    original = lib.krylov
    signature = inspect.signature(original)
    checks = []

    def checked(aop, b, *args, **kwargs):
        bound = signature.bind(aop, b, *args, **kwargs)
        bound.apply_defaults()
        tolerance = float(bound.arguments["tol"])
        # The Krylov solver thresholds *squared* norms. A machine-epsilon
        # floor can discard corrections of norm 1e-8 when 1e-10 was requested.
        bound.arguments["lindep"] = min(float(bound.arguments["lindep"]), tolerance**2)
        result = original(*bound.args, **bound.kwargs)
        target = np.asarray(b)
        solution = np.asarray(result)
        image = np.asarray(aop(solution)).reshape(target.shape)
        residual = target - solution.reshape(target.shape) - image
        norms = np.linalg.norm(residual.reshape(-1, target.shape[-1]), axis=1)
        maximum = float(np.max(norms))
        check = {"requested_tolerance": tolerance, "max_residual_norm": maximum,
                 "lindep": bound.arguments["lindep"],
                 "right_hand_sides": int(len(norms)), "max_cycle": int(bound.arguments["max_cycle"])}
        checks.append(check)
        if not np.isfinite(maximum) or maximum > tolerance:
            raise RuntimeError(f"CPSCF response residual {maximum:.6g} exceeds requested tolerance {tolerance:.6g}.")
        return result

    try:
        with lib.temporary_env(lib, krylov=checked):
            hessian = _finite_array(solver.kernel(), "Hessian")
    except Exception as exc:
        atomic_json(workdir / "hessian-response.json", {"completed": False, "checks": checks, "error": str(exc)})
        raise RuntimeError(f"Analytic Hessian response failed; no frequencies were accepted: {exc}") from exc
    atomic_json(workdir / "hessian-response.json", {"completed": True, "checks": checks})
    return hessian, checks


def _ir_intensities(mf, modes: np.ndarray, emit, workdir: Path) -> tuple[np.ndarray | None, dict]:
    coordinates = mf.mol.atom_coords(unit="Bohr")
    derivatives = np.zeros((mf.mol.natm, 3, 3))
    records = []
    initial_density = np.asarray(mf.make_rdm1())
    total = mf.mol.natm * 6
    metadata = {
        "requested": True, "computed": False, "finite_difference_step_bohr": IR_STEP_BOHR,
        "displaced_calculations": 0,
        "method": "central finite difference of total SCF dipole; 6N displacements",
        "intensity_factor_km_mol": IR_INTENSITY_FACTOR,
    }
    for atom in range(mf.mol.natm):
        for axis in range(3):
            dipoles = []
            for sign in (-1, 1):
                positions = coordinates.copy()
                positions[atom, axis] += sign * IR_STEP_BOHR
                mol = mf.mol.copy()
                mol.set_geom_(positions, unit="Bohr")
                displaced = _displaced_reference(mf, mol)
                emit("stage", {"name": "ir_displacement", "completed": len(records), "total": total,
                               "atom": atom, "axis": axis, "sign": sign,
                               "message": "Computing a displaced SCF dipole for IR intensities."})
                displaced.kernel(dm0=initial_density)
                record = {"atom": atom, "axis": axis, "displacement_bohr": sign * IR_STEP_BOHR,
                          "scf_converged": bool(displaced.converged),
                          "energy_hartree": float(displaced.e_tot)}
                records.append(record)
                metadata["displaced_calculations"] = len(records)
                if not displaced.converged or not np.isfinite(displaced.e_tot):
                    metadata["error"] = "A displaced SCF did not converge; IR intensities are unavailable."
                    atomic_json(workdir / "ir-displacements.json", {"settings": metadata, "calculations": records})
                    return None, metadata
                dipole = _finite_array(displaced.dip_moment(unit="AU", verbose=0), "displaced dipole")
                record["dipole_atomic_units"] = dipole.tolist()
                dipoles.append(dipole)
                atomic_json(workdir / "ir-displacements.json", {"settings": metadata, "calculations": records})
            derivatives[atom, axis] = (dipoles[1] - dipoles[0]) / (2 * IR_STEP_BOHR)
    # derivatives[atom, coordinate, dipole_component]; modes[mode, atom, coordinate].
    normal_derivatives = np.einsum("acp,mac->mp", derivatives, modes)
    intensities = IR_INTENSITY_FACTOR * np.einsum("mp,mp->m", normal_derivatives, normal_derivatives)
    metadata["computed"] = True
    atomic_json(workdir / "ir-displacements.json", {
        "settings": metadata, "calculations": records,
        "dipole_derivatives_e": derivatives.tolist(),
        "normal_dipole_derivatives_e_per_sqrt_amu": normal_derivatives.tolist(),
    })
    emit("stage", {"name": "ir_displacement", "completed": total, "total": total,
                   "message": "All displaced SCF dipoles converged."})
    return intensities, metadata


def run_frequencies(mf, spec: dict, emit, workdir: Path) -> dict:
    """Compute an analytic Hessian, projected modes, optional IR and valid RRHO data."""
    if not mf.converged:
        raise ValueError("Frequencies require a converged SCF reference.")
    if getattr(mf.mol, "_ecp", None) or (mf.mol.spin == 0) != spec.get("restricted", True):
        raise ValueError("Use a closed-shell restricted or spin-polarized unrestricted reference without ECP.")
    if mf.mol.spin and (mf.mol.nelectron <= mf.mol.spin or spec.get("raman_activities")):
        raise ValueError("Open-shell vibrations require occupied alpha and beta orbitals and support IR only.")
    if spec.get("method", "HF") not in {"HF", "DFT"}:
        raise ValueError("Analytic frequencies support HF and DFT references, not correlated energies.")
    if hasattr(mf, "xc") and str(mf.xc).upper() not in {"PBE", "PBE0", "B3LYP"}:
        raise ValueError("The frequency path supports PBE, PBE0 and B3LYP.")
    temperature, pressure = float(spec.get("temperature_kelvin", 298.15)), float(spec.get("pressure_pa", 101325))
    if not np.isfinite([temperature, pressure]).all() or temperature <= 0 or pressure <= 0:
        raise ValueError("Thermochemistry temperature and pressure must be finite and positive.")
    mass_numbers = spec.get("isotope_mass_numbers")
    analysis_mol = mf.mol if mass_numbers is None else isotopologue(mf.mol, mass_numbers)
    workdir = Path(workdir)
    workdir.mkdir(parents=True, exist_ok=True)
    numeric = moving_grid_hessian(mf)
    emit("stage", {"name": "hessian", "message": "이동 격자 수치 Hessian" if numeric else "Computing the analytic Cartesian Hessian."})
    hessian_solver = mf.Hessian()
    hessian_solver.max_cycle = int(spec.get("max_cycle", mf.max_cycle))
    hessian_solver.base = mf.copy()
    hessian_solver.base.conv_tol_cpscf = min(float(mf.conv_tol_cpscf), float(spec.get("conv_tol", mf.conv_tol)))
    hessian, response_checks = _grid_hessian(mf, workdir, emit) if numeric else _checked_hessian(hessian_solver, workdir)
    gradient = _finite_array(nuclear_gradient(mf).kernel(), "nuclear gradient")
    gradient_max = float(np.max(np.abs(gradient)))
    stationary = gradient_max <= STATIONARITY_THRESHOLD
    masses = _finite_array(analysis_mol.atom_mass_list(isotope_avg=True), "atomic masses")
    harmonic = thermo.harmonic_analysis(mf.mol, hessian, imaginary_freq=False, mass=masses)
    frequencies = _finite_array(harmonic["freq_wavenumber"], "harmonic frequencies")
    modes = _finite_array(harmonic["norm_mode"], "normal modes")
    reduced_masses = _finite_array(harmonic["reduced_mass"], "reduced masses")
    imaginary_count = int(np.sum(frequencies < 0))
    positive_modes = bool(np.all(frequencies > 0))
    rotor = rotor_type(analysis_mol)
    spin = spin_diagnostics(mf)
    warnings = [
        "조화 진동은 입력 구조에서의 국소 곡률입니다. 모드 애니메이션은 임의 진폭의 모식도이며 실제 시간 동역학이 아닙니다.",
        "동위원소 평균 원자 질량을 사용하며 주파수 경험적 보정 계수는 1입니다." if mass_numbers is None else
        "선택한 동위원소의 질량으로 같은 전자 Hessian을 다시 투영했습니다. 나머지 원자는 평균 질량입니다.",
    ]
    if rotor == "near_linear":
        warnings.append(NEAR_LINEAR_WARNING)
    if spin["spin_contaminated"]:
        warnings.append(SPIN_WARNING)
    if hasattr(mf, "xc"):
        warnings.append("0단계에서 이동 격자 기울기를 ±0.001 bohr 변위로 중앙 차분했습니다." if numeric else
                        "정지점 판정에 DFT 적분 격자의 좌표 응답을 포함합니다. 해석적 Hessian에는 이 항이 없어 격자 수렴을 별도로 확인하세요.")
        if mf.grids.level < 2:
            warnings.append("성긴 DFT 격자에서 진동수와 열화학 값이 크게 틀릴 수 있습니다. 2단계 이상에서 재최적화와 진동수 비교를 권합니다.")
    if not stationary:
        warnings.append("입력 구조의 최대 힘이 정지점 기준을 넘습니다. 먼저 구조를 최적화하세요. 열화학 값은 제공하지 않습니다.")
        warnings.append("양의 모드로 구한 ZPE 합도 이 비정지 구조의 국소 조화 값이며, 평형 구조의 영점 에너지로 확정하지 않습니다.")
    if not positive_modes:
        warnings.append("0 이하의 진동 모드가 있습니다. 허수 진동은 음수 cm⁻¹로 표시하며 ZPE·열화학 합산에서 임의로 제외하지 않습니다.")
    if np.any((frequencies > 0) & (frequencies < 100)):
        warnings.append("낮은 진동수의 조화 진동자 엔트로피는 민감합니다. RRHO는 내부 회전·비조화성을 다루지 않습니다.")
    zero_point = float(0.5 * frequencies.sum() * CM1_TO_HARTREE) if positive_modes and rotor != "near_linear" else None
    thermochemistry = None
    if stationary and positive_modes and rotor != "near_linear" and not spin["spin_contaminated"]:
        thermochemistry = thermal_state(analysis_mol, mf.e_tot, frequencies, temperature, pressure,
                                       spec.get("qrrho_cutoff_cm1"))
        warnings.append("열화학은 지정한 온도·압력의 이상 기체 RRHO 근사입니다. 용액·고체·비조화 효과는 포함하지 않습니다.")
        if spec.get("qrrho_cutoff_cm1") is not None:
            warnings.append("Grimme 준조화 보정은 진동 엔트로피와 Gibbs 에너지에 적용했습니다. 엔탈피·열용량·ZPE는 RRHO 값입니다.")
    intensities = None
    ir = {"requested": bool(spec.get("ir_intensities", False)), "computed": False,
          "finite_difference_step_bohr": IR_STEP_BOHR, "displaced_calculations": 0}
    if ir["requested"]:
        intensities, ir = _ir_intensities(mf, modes, emit, workdir)
        if not ir["computed"]:
            warnings.append("IR 유한 차분 중 수렴하지 않은 SCF가 있어 세기를 제공하지 않습니다. 진동 결과와 부분 기록은 보존합니다.")
        else:
            warnings.append("IR 세기는 ±0.005 bohr 중앙 유한 차분으로 계산했습니다. 격자·SCF·변위 크기 오차의 별도 수렴 검사가 필요합니다.")
    artifacts = ["vibrations.json", "vibrations.csv", "vibrations.npz", "hessian-response.json"]
    if ir["requested"]:
        artifacts.append("ir-displacements.json")
    activities = None
    if spec.get("raman_activities", False):
        activities, raman = run_raman(mf, modes, frequencies, spec, _displaced_reference, emit, workdir)
        artifacts.append("raman-response.json")
        warnings.append("Raman 활동도는 정적 분극률 미분의 비공명 Placzek 값(Å⁴/u)입니다. 레이저 파장·온도에 따른 산란 세기는 별도입니다.")
        if not raman["computed"]:
            warnings.append("Raman 전기장 응답 계산이 완료되지 않아 활동도는 제공하지 않습니다.")
        elif not raman["positive_mode_count"]:
            warnings.append("양의 진동수가 없어 정적 분극률만 계산했습니다.")
    result = {
        "converged": not ir["requested"] or ir["computed"],
        "frequencies_cm1": frequencies.tolist(),
        "modes": [{"index": index, "frequency_cm1": float(freq), "imaginary": bool(freq < 0),
                   "reduced_mass_amu": float(reduced_masses[index]), "displacements": modes[index].tolist(),
                   "ir_intensity_km_mol": float(intensities[index]) if intensities is not None and freq > 0 else None}
                  for index, freq in enumerate(frequencies)],
        "masses_amu": masses.tolist(), "rotor_type": rotor, **spin,
        "gradient_xc_grid_response": hasattr(mf, "xc"), "hessian_xc_grid_response": numeric,
        "gradient_max_hartree_per_bohr": gradient_max,
        "stationary": stationary,
        "stationarity_threshold_hartree_per_bohr": STATIONARITY_THRESHOLD,
        "imaginary_modes": imaginary_count,
        "zero_point_energy_hartree": zero_point,
        "thermochemistry": thermochemistry,
        "ir": ir,
        "hessian_method": "central differences of moving-grid gradients, 0.001 bohr" if numeric else
                          "analytic UHF/UKS Hessian; translation/rotation projected" if mf.mol.spin else
                          "analytic RHF/RKS Hessian; translation/rotation projected",
        "response_solver": {"step_bohr": .001, "gradient_evaluations": 6 * mf.mol.natm} if numeric else
                           {"cpscf_tolerance": hessian_solver.base.conv_tol_cpscf,
                            "max_cycle": hessian_solver.max_cycle, "residual_checks": response_checks},
        "mode_normalization": "sum_atom mass_amu * dot(displacement,displacement) = 1",
        "units": {"hessian": "hartree/bohr^2", "frequency": "cm^-1", "mass": "amu",
                  "displacements": "amu^-1/2", "ir_intensity": "km/mol", "energy": "hartree"},
        "constants_providers": {"frequency_and_thermochemistry": "pyscf.data.nist",
                                "ir_intensity": "scipy.constants"},
        "warnings": warnings, "artifacts": artifacts,
    }
    if mass_numbers is not None:
        natural = thermo.harmonic_analysis(mf.mol, hessian, imaginary_freq=False)
        result["isotope_mass_numbers"] = mass_numbers
        result["isotope_mass_source"] = "RDKit isotope masses, PySCF average for unlabelled sites"
        result["reference_frequencies_cm1"] = natural["freq_wavenumber"].tolist()
    if activities is not None:
        result["raman"] = raman
        result["converged"] = result["converged"] and raman["computed"]
        result["units"].update(static_polarizability="atomic units (bohr³)", raman_activity="angstrom^4/u")
        for mode, activity in zip(result["modes"], activities, strict=True):
            mode["raman_activity_a4_amu"] = activity
    atomic_json(workdir / "vibrations.json", result)
    np.savez_compressed(workdir / "vibrations.npz", hessian_hartree_per_bohr2=hessian,
                        gradient_hartree_per_bohr=gradient, frequencies_cm1=frequencies,
                        modes=modes, masses_amu=masses)
    with (workdir / "vibrations.csv").open("w", newline="", encoding="utf-8") as handle:
        columns = ["index", "frequency_cm1", "imaginary", "reduced_mass_amu", "ir_intensity_km_mol"]
        if activities is not None:
            columns.append("raman_activity_a4_amu")
        writer = csv.DictWriter(handle, fieldnames=columns, extrasaction="ignore")
        writer.writeheader()
        writer.writerows(result["modes"])
    emit("stage", {"name": "frequencies", "modes": len(frequencies), "imaginary_modes": imaginary_count,
                   "message": "Harmonic analysis complete; stationarity and thermochemistry checks recorded."})
    return result
