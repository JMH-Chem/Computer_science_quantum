"""Closed-shell singlet TDA state following and vertical absorption/emission."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pyscf
from ase import Atoms
from ase.calculators.calculator import Calculator, all_changes
from ase.optimize import BFGS
from pyscf import gto, lib
from pyscf.hessian import thermo
from scipy.constants import alpha, c, electron_volt, h, physical_constants
from scipy.stats import poisson

from ..models import JobSpec
from ..storage import atomic_json
from .molecular import HARTREE_EV, _atoms, _mean_field, make_molecule
from .properties import _checked_hessian

BOHR = lib.param.BOHR
ATOMIC_TIME = physical_constants["atomic unit of time"][0]
EV_NM = h * c * 1e9 / electron_volt
CM1_EV = EV_NM * 1e-7
PAIR_LIMIT = 384
FORCE_TOL = 3e-4  # Hartree/Bohr, maximum Euclidean norm per atom
OVERLAP_MIN = 0.65
GAP_MIN = 1e-5  # Hartree
DARK_F = 1e-8


@dataclass
class Transition:
    mol: gto.Mole
    occupied: np.ndarray
    virtual: np.ndarray
    x: np.ndarray  # unit Frobenius norm, unlike PySCF's spin-adapted amplitudes


def _match(previous, mol, occupied, virtual, vectors):
    """Project the old hole/particle amplitudes onto the new AO functions."""
    overlap = gto.intor_cross("int1e_ovlp", previous.mol, mol)
    holes = previous.occupied.T @ overlap @ occupied
    particles = previous.virtual.T @ overlap @ virtual
    projected = holes.T @ previous.x @ particles
    scores = np.abs(projected.ravel() @ vectors)  # insensitive to eigenvector sign
    index = int(np.argmax(scores))
    best = float(scores[index])
    other = float(np.max(np.delete(scores, index), initial=0.0))
    if not np.isfinite(best) or best < OVERLAP_MIN or best - other < 0.10:
        raise ValueError(f"인접 구조의 전이밀도 겹침이 모호합니다 ({best:.3f}, {other:.3f}). 상태 추적을 중단했습니다.")
    return index, best


def _transition(mf, state, previous):
    """Diagonalize the full singlet TDA operator for small response spaces."""
    occupied = mf.mo_coeff[:, mf.mo_occ == 2]
    virtual = mf.mo_coeff[:, mf.mo_occ == 0]
    nocc, nvir = occupied.shape[1], virtual.shape[1]
    size = nocc * nvir
    if not state <= size <= PAIR_LIMIT:
        raise ValueError(f"점유·가상 궤도 쌍 {size}개입니다. 선택한 상태 번호 이상, {PAIR_LIMIT}개 이하여야 합니다.")
    td = mf.TDA()
    td.singlet = True
    apply, _ = td.gen_vind()
    # Batch the trial vectors to bound memory for XC grid intermediates.
    basis = np.eye(size)
    matrix = np.vstack([apply(basis[i:i + 16]) for i in range(0, size, 16)])
    if not np.allclose(matrix, matrix.T, rtol=1e-9, atol=1e-10):
        raise ValueError("TDA 응답 행렬이 대칭이 아닙니다.")
    values, vectors = np.linalg.eigh((matrix + matrix.T) / 2)
    if values[0] <= GAP_MIN:
        raise ValueError("바닥상태와 TDA 여기 상태가 너무 가깝거나 응답이 불안정합니다.")
    if previous is None:
        index, score = state - 1, None
    else:
        index, score = _match(previous, mf.mol, occupied, virtual, vectors)
    omega = float(values[index])
    if np.any(np.abs(np.delete(values, index) - omega) < GAP_MIN):
        raise ValueError("선택한 상태가 다른 상태와 축퇴되어 한 상태를 따로 추적하기 어렵습니다.")
    vector = vectors[:, index]
    residual = float(np.linalg.norm(matrix.T @ vector - omega * vector))
    if not np.isfinite(residual) or residual > 1e-8:
        raise ValueError("선택한 TDA 상태가 잔차 기준을 넘습니다.")
    x = vector.reshape(nocc, nvir)
    # Pass just the tracked state to the gradient and transition moment routines.
    td.e = np.array([omega])
    td.xy = [(x / np.sqrt(2), 0)]
    td.converged = np.array([True])
    td.nstates = 1
    f = float(td.oscillator_strength(gauge="length")[0])
    if not np.isfinite(f) or f < 0:
        raise ValueError("유한한 전이 세기를 얻지 못했습니다.")
    point = {
        "state": index + 1, "overlap": score, "energy_ev": omega * HARTREE_EV,
        "wavelength_nm": EV_NM / (omega * HARTREE_EV), "oscillator_strength": f,
        "residual_norm": residual, "ground_energy_hartree": float(mf.e_tot),
        "excited_energy_hartree": float(mf.e_tot + omega),
    }
    return td, Transition(mf.mol, occupied, virtual, x), point


class _Surface(Calculator):
    """One BFGS evaluation advances the reference for the next overlap test."""

    implemented_properties = ["energy", "forces"]

    def __init__(self, mol, spec, workdir, emit, state=None):
        super().__init__()
        self.mol, self.spec, self.workdir, self.emit = mol, spec, workdir, emit
        self.state = state
        self.previous = None
        self.steps = []

    def reference(self, geometry):
        mol = self.mol.set_geom_(geometry, unit="Angstrom", inplace=False)
        mol.verbose = 0
        mf = _mean_field(mol, self.spec, self.workdir, None)
        mf.chkfile = None
        mf.conv_tol = min(1e-10, mf.conv_tol)
        mf.kernel()
        if not mf.converged or not np.isfinite(mf.e_tot):
            raise ValueError("최적화 중 SCF가 수렴하지 않았습니다.")
        return mf

    def calculate(self, atoms=None, properties=("energy",), system_changes=all_changes):
        super().calculate(atoms, properties, system_changes)
        mf = self.reference(self.atoms.positions)
        self.mf = mf
        step = len(self.steps)
        point = {}
        if self.state is None:
            gradient = mf.nuc_grad_method()
            if self.spec.get("method") == "DFT":
                gradient.grid_response = True
            grad = gradient.kernel()
            energy, phase = float(mf.e_tot), "바닥상태"
        else:
            td, self.previous, point = _transition(mf, self.state, self.previous)
            gradient = td.nuc_grad_method()
            gradient.cphf_max_cycle = self.spec.get("max_cycle", 80)
            gradient.cphf_conv_tol = 1e-10
            grad = gradient.kernel(state=1)
            energy, phase = point["excited_energy_hartree"], f"들뜬상태 S{point['state']}"
        if not np.isfinite(grad).all():
            raise ValueError("최적화 중 유한하지 않은 핵 기울기가 검출되었습니다.")
        point.update(step=step, energy_hartree=energy, atoms=_atoms(mf.mol),
                     gradient_max=float(np.max(np.linalg.norm(grad, axis=1))))
        self.steps.append(point)
        self.emit("stage", {"name": "emission_optimization",
                            "message": f"{phase} 구조 최적화 {step}단계 · {energy:.8f} Eh"})
        self.results = {"energy": energy * HARTREE_EV, "forces": -grad * HARTREE_EV / BOHR}

    def optimize(self):
        atoms = Atoms([a["symbol"] for a in _atoms(self.mol)],
                      positions=self.mol.atom_coords(unit="Angstrom"), calculator=self)
        with BFGS(atoms, logfile=None, maxstep=0.05) as optimizer:
            if not optimizer.run(fmax=FORCE_TOL * HARTREE_EV / BOHR, steps=self.spec.get("max_steps", 50)):
                stage = "바닥상태" if self.state is None else "들뜬상태"
                raise ValueError(f"{stage} 최적화가 지정한 최대 반복 횟수 안에 수렴하지 않았습니다.")
        return self.mf

    def verify_excited_gradient(self):
        """Recheck stationarity independently, including moving DFT grids."""
        self.emit("stage", {"name": "emission_check", "message": "들뜬상태 에너지를 수치 미분해 최종 구조를 확인합니다."})
        pos = self.atoms.positions
        step = 0.0005  # Bohr
        derivative = np.zeros_like(pos)
        for index in np.ndindex(pos.shape):
            energies = []
            for sign in (-1, 1):
                shifted = pos.copy()
                shifted[index] += sign * step * BOHR
                _, _, point = _transition(self.reference(shifted), self.state, self.previous)
                energies.append(point["excited_energy_hartree"])
            derivative[index] = (energies[1] - energies[0]) / (2 * step)
        maximum = float(np.max(np.linalg.norm(derivative, axis=1)))
        if not np.isfinite(maximum) or maximum > 4.5e-4:
            raise ValueError(f"들뜬상태 수치 기울기 {maximum:.3g} Eh/bohr가 기준을 넘습니다. 더 정밀한 계산 조건이 필요합니다.")
        return maximum


def _aligned_displacement(start, end, masses):
    """Mass-weighted Eckart alignment preserving atom order and handedness."""
    a = start - np.average(start, axis=0, weights=masses)
    b = end - np.average(end, axis=0, weights=masses)
    left, _, right = np.linalg.svd((b.T * masses) @ a)
    if np.linalg.det(left @ right) < 0:
        left[:, -1] *= -1
    return b @ left @ right - a


def _progression(factors, quanta_ev, origin_ev):
    # Keep the highest-probability combinations. Omitting weaker lines never
    # rescales the reported weights; retained_weight exposes the truncation.
    combinations = [(1., 0., [])]
    for factor, quantum in zip(factors, quanta_ev, strict=True):
        if factor > 200:
            raise ValueError("구조 변화가 너무 커서 평행 조화 진동 근사를 적용하기 어렵습니다.")
        orders = np.arange(int(poisson.ppf(1 - 1e-9, factor)) + 1)
        candidates = [
            (weight * probability, energy + n * quantum, numbers + [n])
            for n, probability in enumerate(poisson.pmf(orders, factor)) if probability > 1e-12
            for weight, energy, numbers in combinations
        ]
        combinations = sorted(candidates, reverse=True)[:100]
    return [
        {"weight": float(weight), "quanta": numbers, "absorption_ev": float(origin_ev + energy),
         "emission_ev": float(origin_ev - energy) if origin_ev > energy else None}
        for weight, energy, numbers in combinations
    ]


def _vibronic(ground, relaxed, origin_ev, directory, conversion=None):
    solver = ground.Hessian()
    solver.base = ground.copy()
    solver.base.conv_tol_cpscf = 1e-8  # harmonic modes, independent of the SCF stopping energy
    solver.max_cycle = ground.max_cycle
    hessian, checks = _checked_hessian(solver, directory)
    mass = ground.mol.atom_mass_list(isotope_avg=True)
    modes = thermo.harmonic_analysis(ground.mol, hessian, imaginary_freq=False, mass=mass)
    wavenumbers = np.asarray(modes["freq_wavenumber"])
    if not np.isfinite(wavenumbers).all() or np.any(wavenumbers <= 0):
        raise ValueError("바닥상태에 0 이하의 진동수가 있어 구조를 다시 확인해야 합니다.")
    displacement = _aligned_displacement(ground.mol.atom_coords(), relaxed.atom_coords(), mass)
    # PySCF norm_mode is normalized in the mass metric. The mass-weighted
    # squared displacement times the force constant gives twice lambda in Eh.
    projections = np.einsum("mir,ir,i->m", modes["norm_mode"], displacement, mass)
    reorganization = 0.5 * modes["force_const_au"] * projections**2 * HARTREE_EV
    quanta_ev = wavenumbers * CM1_EV
    factors = reorganization / quanta_ev
    if not np.isfinite(factors).all() or origin_ev <= 0:
        raise ValueError("진동 진행선 계산에는 유한한 변위와 양의 전자 에너지 차가 필요합니다.")
    lines = _progression(factors, quanta_ev, origin_ev)
    if conversion is not None:
        conversion(modes["norm_mode"], np.sign(projections)*np.sqrt(factors), quanta_ev)
    return {
        "model": "Franck–Condon, displaced parallel ground-state harmonic modes, 0 K",
        "hessian_response_checks": checks,
        "wavenumbers_cm1": wavenumbers.tolist(), "huang_rhys": factors.tolist(),
        "reorganization_ev": float(reorganization.sum()),
        "lines": lines, "retained_weight": sum(line["weight"] for line in lines),
    }


def _radiative(point):
    # Einstein A for nondegenerate singlets in vacuum, length gauge.
    f = point["oscillator_strength"]
    if f < DARK_F:
        return None
    omega = point["energy_ev"] / HARTREE_EV
    rate = 2 * alpha**3 * omega**2 * f / ATOMIC_TIME
    return {"rate_per_second": float(rate), "lifetime_ns": float(1e9 / rate)}


def run(spec, emit, workdir):
    if spec.get("task") != "emission":
        raise ValueError("흡수와 방출 작업을 선택하세요.")
    job = JobSpec.model_validate(spec)
    spec, options = job.model_dump(mode="json"), job.emission
    workdir = Path(workdir)
    workdir.mkdir(exist_ok=True, parents=True)
    lib.num_threads(int(spec.get("threads", 2)))
    atomic_json(workdir / "engine-spec.json", spec)
    mol, basis = make_molecule(spec, workdir)
    pairs = mol.nelectron // 2 * (mol.nao - mol.nelectron // 2)
    if not options.state <= pairs <= PAIR_LIMIT:
        raise ValueError(f"점유·가상 궤도 쌍 {pairs}개입니다. 선택한 상태 번호 이상, {PAIR_LIMIT}개 이하여야 합니다.")
    ground = _Surface(mol, spec, workdir, emit)
    reference = ground.optimize()
    excited = _Surface(reference.mol, spec, workdir, emit, options.state)
    relaxed = excited.optimize()
    max_gradient = excited.verify_excited_gradient()
    first, last = excited.steps[0], excited.steps[-1]
    origin = (last["excited_energy_hartree"] - first["ground_energy_hartree"]) * HARTREE_EV
    shift = first["energy_ev"] - last["energy_ev"]
    warnings = [
        "수직 전이 사이의 차이로 추정한 Stokes 이동입니다. 들뜬상태 Hessian을 확인하지 않아 국소 최소점은 보장되지 않습니다.",
    ]
    if any(point["state"] != options.state for point in excited.steps):
        warnings.append("전이밀도 겹침으로 추적한 상태의 에너지 순위가 최적화 중 바뀌었습니다.")
    if shift < -0.001 or origin < last["energy_ev"] - 0.001 or origin > first["energy_ev"] + 0.001:
        warnings.append("이완 전후 에너지 순서가 일반적인 경우와 다릅니다. 두 구조와 상태 추적 결과를 확인하세요.")
    radiative = _radiative(last)
    if radiative is None:
        warnings.append("방출 구조의 전이 세기가 10⁻⁸ 미만이므로 복사 수명을 표시하지 않습니다.")
    kinetics = None
    if options.nonradiative_rate_s is not None and radiative is not None:
        rate = radiative["rate_per_second"]
        total = rate + options.nonradiative_rate_s
        kinetics = {
            "supplied_nonradiative_rate_per_second": options.nonradiative_rate_s,
            "lifetime_ns": 1e9 / total,
            "quantum_yield": rate / total,
        }
    internal = None

    def estimate_rate(modes, shifts, quanta):
        nonlocal internal, kinetics
        from .internal_conversion import estimate
        try:
            if any(point["state"] != 1 for point in excited.steps):
                raise ValueError("이완 중 S₁ 순위가 바뀌었습니다.")
            internal = estimate(reference, ground, modes, shifts, quanta, origin,
                                options.internal_conversion_width_ev, emit)
            warnings.append("0 K 조화 모형의 S₁→S₀ 내부전환 추정입니다. 계간 전이, 용매 및 충돌 소광은 제외합니다.")
            rates = [r["rate_per_second"] for r in internal["sensitivity"]]
            if min(rates)*10 < max(rates):
                warnings.append("가정한 선폭에 따라 내부전환 속도가 10배 넘게 달라집니다. 수율의 정량 해석을 피하세요.")
            if radiative is not None:
                rate = radiative["rate_per_second"]
                total = rate+internal["rate_per_second"]
                kinetics = dict(estimated_internal_conversion_per_second=internal["rate_per_second"],
                                lifetime_ns=1e9/total, quantum_yield=rate/total)
                for row in internal["sensitivity"]:
                    row["quantum_yield"] = rate/(rate+row["rate_per_second"])
        except (ValueError, RuntimeError, np.linalg.LinAlgError) as error:
            warnings.append(f"내부전환 추정을 보류했습니다. {error}")

    vibronic = None
    if options.vibronic:
        emit("stage", {"name": "vibronic", "message": "바닥상태 조화 진동과 구조 변위에서 진동 진행선을 계산합니다."})
        try:
            vibronic = _vibronic(reference, relaxed.mol, origin, workdir,
                                 estimate_rate if options.internal_conversion_width_ev is not None else None)
            if vibronic["retained_weight"] < 0.95:
                warnings.append("표시한 진동선의 Franck–Condon 인자 합이 95%에 미치지 않습니다.")
        except (ValueError, RuntimeError, np.linalg.LinAlgError) as exc:
            warnings.append(f"진동 진행선을 얻지 못했습니다. {exc}")
    wavepacket = None
    if options.wavepacket:
        from .wavepacket import run_wavepacket

        wavepacket = run_wavepacket(mol, emit)
    report = {
        "wavepacket": wavepacket, "kinetics": kinetics, "internal_conversion": internal,
        "ground_steps": ground.steps, "excited_steps": excited.steps,
        "adiabatic_electronic_ev": origin, "stokes_shift_ev": shift, "stokes_shift_cm1": shift / CM1_EV,
        "radiative": radiative, "vibronic": vibronic, "numerical_gradient_max": max_gradient,
        "gradient_unit": "Eh/bohr", "state_overlap_minimum": OVERLAP_MIN, "pair_count": pairs,
        "radiative_model": "Vacuum electric dipole, length gauge, one nondegenerate singlet channel",
    }
    atomic_json(workdir / "emission.json", report)
    for warning in warnings:
        emit("warning", {"message": warning})
    return {
        "domain": "molecule", "task": "emission", "method": spec.get("method", "HF"),
        "converged": (not options.vibronic or vibronic is not None)
                     and (options.internal_conversion_width_ev is None or internal is not None), "scf_converged": True,
        "geometry_converged": True, "excited_converged": True, "energy_hartree": None,
        "atoms": last["atoms"], "lattice": None, "emission": report, "warnings": warnings,
        "engine": {"name": "PySCF singlet TDA / ASE BFGS", "version": pyscf.__version__},
        "provenance": {
            "time_dynamics": options.wavepacket, "basis_provider": basis["provider"],
            "basis_provider_version": basis["version"], "basis_definition_artifact": "basis.json",
            "basis_citations_artifact": "basis-references.txt",
            "solver": "Full singlet TDA matrix, cross-geometry transition density overlap",
            "optimization": "ASE BFGS, maximum 0.05 Å per atom and step",
            "gradient": "Analytic S0 and TDA; final TDA energy central differences ±0.0005 bohr",
            "scf_tolerance": reference.conv_tol, "max_force_hartree_per_bohr": FORCE_TOL,
        },
    }
