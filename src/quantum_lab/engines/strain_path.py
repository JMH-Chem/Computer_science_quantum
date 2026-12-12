"""Clamped-ion elastic curvature and isolated-molecule climbing-image NEB."""
from __future__ import annotations

from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from ase import Atoms
from ase.calculators.calculator import Calculator, all_changes
from ase.mep import NEB
from ase.optimize import FIRE
from ase.units import Bohr, GPa, Hartree

from ..analysis_options import align_product
from . import molecular, periodic
from .properties import nuclear_gradient


def strain_curvature(energy, step):
    """21 independent Voigt curvatures by 43 point evaluations; engineering shear."""
    zero = energy(np.eye(3))

    def pair(vector):
        xx, yy, zz, yz, xz, xy = vector
        strain = step * np.array([[xx, xy / 2, xz / 2], [xy / 2, yy, yz / 2], [xz / 2, yz / 2, zz]])
        plus, minus = [energy(np.eye(3) + s * strain) for s in (1, -1)]
        return (plus + minus - 2 * zero) / step**2, (plus - minus) / (2 * step)

    axes = np.eye(6)
    matrix, slope = np.zeros((6, 6)), np.zeros(6)
    for i in range(6):
        matrix[i, i], slope[i] = pair(axes[i])
        for j in range(i):
            total, _ = pair(axes[i] + axes[j])
            matrix[i, j] = matrix[j, i] = (total - matrix[i, i] - matrix[j, j]) / 2
    return matrix, slope, zero


def elastic(spec, emit, workdir):
    lattice = np.asarray(spec["lattice"])
    volume = abs(np.linalg.det(lattice))
    positions = np.array([a["position"] for a in spec["atoms"]])
    rows = []
    messages = set()
    reference_rank = None
    base = {**spec, "task": "single_point"}
    del base["analysis"]

    def inner(event, data):
        if event != "scf_iteration":
            emit(event, data)

    def energy(f):
        nonlocal reference_rank
        emit("stage", {"name": "elastic", "message": f"셀 변형 에너지 {len(rows)+1} / 43"})
        atoms = [{**a, "position": p.tolist()} for a, p in zip(spec["atoms"], positions @ f.T, strict=True)]
        current = {**base, "atoms": atoms, "lattice": (lattice @ f.T).tolist()}
        with TemporaryDirectory(dir=workdir) as path:
            result = periodic.run(current, inner, path)
            if not rows:
                (Path(path) / "periodic_basis.json").replace(workdir / "periodic_basis.json")
        if not result["converged"]:
            raise ValueError("변형 구조의 SCF가 수렴하지 않아 탄성 상수를 계산할 수 없습니다.")
        rank = result["provenance"]["overlap_rank"]["scf_retained_orbitals"]
        if reference_rank is None:
            reference_rank = rank
        elif rank != reference_rank:
            raise ValueError("셀 변형에 따라 k점별 독립 궤도 수가 달라져 탄성 비교를 중단했습니다.")
        messages.update(result.get("warnings", []))
        rows.append({"deformation": f.tolist(), "energy_hartree": result["energy_hartree"],
                     "retained_orbitals": rank})
        return result["energy_hartree"]

    h = spec["analysis"]["strain"]
    curvature, slope, e0 = strain_curvature(energy, h)
    scale = Hartree / (volume * GPa)
    eigenvalues = np.linalg.eigvalsh(curvature * scale)
    stress = slope * scale
    warnings = ["분율 좌표를 고정한 전자 에너지 곡률입니다. 변형 크기와 k점·FFT 수렴, 무응력 기준 셀을 확인하세요."]
    warnings.extend(sorted(messages))
    high_stress = np.max(np.abs(stress)) > 0.5
    if high_stress:
        warnings.append("기준 셀의 잔류 응력이 0.5 GPa를 넘습니다. 무응력 안정성 판정을 보류합니다.")
    return dict(stiffness_gpa=(curvature * scale).tolist(), eigenvalues_gpa=eigenvalues.tolist(),
                residual_stress_gpa=stress.tolist(), strain=h, rows=rows, energy_hartree=e0,
                positive_definite=None if high_stress else bool(eigenvalues[0] > 0), warnings=warnings)


def neb(spec, emit, workdir):
    from .analysis import EH_KCAL, _scf

    options = spec["analysis"]
    mol, _ = molecular.make_molecule(spec, workdir)
    if mol.nao_nr() > 200:
        raise ValueError("NEB는 200개 이하의 기저함수를 지원합니다.")

    class MolecularForces(Calculator):
        implemented_properties = ["energy", "forces"]

        def calculate(self, atoms=None, properties=("energy", "forces"), system_changes=all_changes):
            super().calculate(atoms, properties, system_changes)
            distances = atoms.get_all_distances()
            if np.min(distances + 100 * np.eye(len(atoms))) < 0.2:
                raise ValueError("경로에서 두 원자가 겹칩니다. 생성물 원자 순서와 방향을 확인하세요.")
            local = mol.set_geom_(atoms.positions, unit="Angstrom", inplace=False)
            mf = _scf(local, spec, workdir)
            self.results = {"energy": mf.e_tot * Hartree, "forces": -nuclear_gradient(mf).kernel() * Hartree / Bohr}

    first = Atoms([a["symbol"] for a in spec["atoms"]], positions=mol.atom_coords(unit="Angstrom"))
    images = [first.copy() for _ in range(options["images"])]
    images[-1].positions = align_product(first.positions, options["product"])
    for image in images:
        image.calc = MolecularForces()
    path = NEB(images, climb=True, method="improvedtangent")
    path.interpolate(method="linear")
    trajectory = []
    solver = FIRE(path, logfile=str(workdir / "neb.log"), maxstep=.08)

    def trace():
        item = {"step": solver.nsteps, "max_force_ev_angstrom": float(np.max(np.linalg.norm(path.get_forces(), axis=1)))}
        trajectory.append(item)
        emit("stage", {"name": "neb", "message": f"NEB {solver.nsteps} · 최대 힘 {item['max_force_ev_angstrom']:.4g} eV/Å"})

    solver.attach(trace)
    converged = bool(solver.run(fmax=options["fmax"], steps=spec["max_steps"]))
    energies = [float(image.get_potential_energy() / Hartree) for image in images]
    rows = [{"image": i+1, "energy_hartree": e, "relative_kcal_mol": (e-energies[0])*EH_KCAL,
             "positions": image.positions.tolist()} for i, (image, e) in enumerate(zip(images, energies, strict=True))]
    top = int(np.argmax(energies))
    warnings = ["양 끝 구조는 입력값에 고정했습니다. 경로의 최고점은 진동수와 IRC로 전이상태를 확인해야 합니다."]
    barrier = None
    if converged and 0 < top < len(rows)-1:
        barrier = rows[top]["relative_kcal_mol"]
    else:
        warnings.append("경로가 미수렴이거나 내부 최고점이 없어 장벽을 보류합니다.")
    return dict(rows=rows, trajectory=trajectory, converged=converged, barrier_kcal_mol=barrier, warnings=warnings)
