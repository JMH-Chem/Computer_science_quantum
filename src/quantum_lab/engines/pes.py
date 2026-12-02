"""One-dimensional relaxed scans using constrained geomeTRIC and PySCF gradients."""

import csv
import math
from pathlib import Path
from tempfile import TemporaryDirectory

import geometric
import numpy as np
import pyscf
from geometric.errors import Error as GeometryError
from pyscf import dft, lib
from pyscf.geomopt import geometric_solver
from scipy.constants import Avogadro, calorie_th, physical_constants
from scipy.spatial.transform import Rotation

from ..pes_options import PesScanOptions
from ..storage import atomic_json
from .molecular import _atoms, _mean_field, make_molecule

HARTREE_KCAL_MOL = physical_constants["Hartree energy"][0] * Avogadro / (calorie_th * 1000)
CLOSURE_TOLERANCE_EH = 1e-5
CLOSURE_RMSD_ANGSTROM = 0.01


def _coordinate(xyz, kind, indices):
    """Independently measure the realized coordinate in Å or signed degrees."""
    coords = xyz[np.asarray(indices) - 1]
    if not np.all(np.isfinite(coords)):
        return None
    a, b, *rest = coords
    ba = a - b
    if kind == "distance":
        return float(np.linalg.norm(ba))
    c = rest[0]
    bc = c - b
    if min(np.linalg.norm(ba), np.linalg.norm(bc)) < 1e-10:
        return None
    if kind == "angle":
        return float(np.degrees(np.arctan2(np.linalg.norm(np.cross(ba, bc)), ba @ bc)))
    axis = bc / np.linalg.norm(bc)
    n1, n2 = np.cross(axis, ba), np.cross(axis, rest[1] - c)
    if min(np.linalg.norm(n1), np.linalg.norm(n2)) < 1e-10:
        return None
    return float(np.degrees(np.arctan2(np.cross(n1, n2) @ axis, n1 @ n2)))


def _signed_angle(angle):
    return (angle + 180) % 360 - 180


def _profile(options, points):
    energies = [p["energy_hartree"] for p in points if p["converged"]]
    zero = min(energies, default=None)
    for p in points:
        p["relative_energy_kcal_mol"] = (
            (p["energy_hartree"] - zero) * HARTREE_KCAL_MOL if p["converged"] else None
        )
    complete = len(energies) == len(options.targets)
    closure = None
    endpoint_rmsd = None
    if (
        complete
        and options.coordinate == "dihedral"
        and len(points) >= 4
        and math.isclose(abs(options.targets[-1] - options.targets[0]), 360, abs_tol=1e-8, rel_tol=0)
    ):
        closure = abs(energies[-1] - energies[0])
        # Preserve atom identities and handedness when confirming return to the same geometry.
        endpoints = [np.array([atom["position"] for atom in points[i]["atoms"]]) for i in (0, -1)]
        start, end = [xyz - xyz.mean(axis=0) for xyz in endpoints]
        rotation, _ = Rotation.align_vectors(start, end)
        endpoint_rmsd = float(np.sqrt(np.mean(np.sum((rotation.apply(end) - start) ** 2, axis=1))))
    periodic = (
        closure is not None and closure <= CLOSURE_TOLERANCE_EH and endpoint_rmsd <= CLOSURE_RMSD_ANGSTROM
    )
    extrema, barriers = [], []
    if complete:
        values = energies[:-1] if periodic else energies
        for i in range(len(values)) if periodic else range(1, len(values) - 1):
            left, right, e = values[i - 1], values[(i + 1) % len(values)], values[i]
            if e < min(left, right):
                kind = "minimum"
            elif e > max(left, right):
                kind = "maximum"
            else:
                continue
            extrema.append(
                {
                    "kind": kind,
                    "point_index": i,
                    "target": points[i]["target"],
                    "relative_energy_kcal_mol": points[i]["relative_energy_kcal_mol"],
                }
            )
        pairs = list(zip(extrema, extrema[1:]))
        if periodic and len(extrema) > 2:
            pairs.append((extrema[-1], extrema[0]))
        for left, right in pairs:
            if left["kind"] == right["kind"]:
                continue
            low, high = (left, right) if left["kind"] == "minimum" else (right, left)
            barriers.append(
                {
                    "minimum_index": low["point_index"],
                    "maximum_index": high["point_index"],
                    "height_kcal_mol": high["relative_energy_kcal_mol"] - low["relative_energy_kcal_mol"],
                }
            )
    return {
        "coordinate": options.coordinate,
        "atom_indices": options.atom_indices,
        "targets": options.targets,
        "unit": "angstrom" if options.coordinate == "distance" else "degree",
        "points": points,
        "closed_periodic": periodic,
        "closure_error_kcal_mol": None if closure is None else closure * HARTREE_KCAL_MOL,
        "closure_tolerance_hartree": CLOSURE_TOLERANCE_EH,
        "closure_rmsd_angstrom": endpoint_rmsd,
        "closure_rmsd_tolerance_angstrom": CLOSURE_RMSD_ANGSTROM,
        "extrema": extrema,
        "barriers": barriers,
        "interpretation": "각 목표값에서 나머지 자유도를 이완한 국소 구조의 전자 에너지입니다. 극값과 장벽은 계산한 지점들에서 추정한 값입니다.",
        "sampled_span_kcal_mol": (max(energies) - min(energies)) * HARTREE_KCAL_MOL
        if len(energies) > 1 and complete
        else None,
    }


def _optimize_point(mol, spec, options, target, point, directory):
    coordinate = options.coordinate
    value = _signed_angle(target) if coordinate == "dihedral" else target
    tolerance = 1e-4 if coordinate == "distance" else 0.01
    constraint = directory / "constraint.txt"
    constraint.write_text(
        f"$set\n{coordinate} {' '.join(map(str, options.atom_indices))} {value:.14g}\n$end\n"
    )
    method = _mean_field(mol, spec, directory, None)
    method.chkfile = None

    def check_gradient(env):
        point["gradient_evaluations"] += 1
        if (
            not env["g_scanner"].converged
            or not math.isfinite(env["energy"])
            or not np.all(np.isfinite(env["gradients"]))
        ):
            raise ValueError("최적화 단계의 SCF 또는 핵 기울기를 확인할 수 없습니다.")

    gradient = method.nuc_grad_method()
    if spec.get("method") == "DFT":
        gradient.grid_response = True
    ok, final = geometric_solver.kernel(
        gradient,
        constraints=str(constraint),
        callback=check_gradient,
        enforce=0.1,
        convergence_cmax=tolerance,
        maxsteps=int(spec.get("max_steps", 50)),
    )
    point["atoms"] = _atoms(final)
    actual = _coordinate(final.atom_coords(unit="Angstrom"), coordinate, options.atom_indices)
    point["actual"] = actual
    if not ok:
        raise ValueError("지정한 반복 횟수 안에 제약 구조 최적화가 수렴하지 않았습니다.")
    error = None if actual is None else actual - value
    if error is None or abs(_signed_angle(error) if coordinate == "dihedral" else error) > tolerance:
        raise ValueError("최종 구조에서 측정한 좌표가 목표의 허용오차를 벗어났습니다.")
    final_method = _mean_field(final, spec, directory, None)
    final_method.chkfile = None
    energy = float(final_method.kernel())
    if not final_method.converged or not math.isfinite(energy):
        raise ValueError("최종 구조에서 SCF가 수렴하지 않았습니다.")
    point.update(converged=True, energy_hartree=energy)
    return final


def run(spec, emit, workdir):
    options = PesScanOptions.model_validate(spec["pes_scan"])
    if (
        spec.get("task") != "pes_scan"
        or spec.get("domain", "molecule") != "molecule"
        or spec.get("method", "HF") not in {"HF", "DFT"}
        or spec.get("spin", 0)
        or not spec.get("restricted", True)
        or spec.get("solvent")
        or spec.get("dispersion")
        or spec.get("ecp")
        or (
            spec.get("method") == "DFT"
            and spec.get("functional", "PBE").upper() not in {"PBE", "PBE0", "B3LYP"}
        )
    ):
        raise ValueError("제약 스캔은 기체상 닫힌껍질 HF 또는 PBE·PBE0·B3LYP 분자 계산을 지원합니다.")
    if not 2 <= len(spec["atoms"]) <= 40 or max(options.atom_indices) > len(spec["atoms"]):
        raise ValueError("2~40개 원자의 분자에서 실제 원자 번호를 선택하세요.")
    directory = Path(workdir).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    lib.num_threads(int(spec.get("threads", 2)))
    mol, basis = make_molecule(spec, directory)
    points = []
    for index, target in enumerate(options.targets):
        point = {
            "target": target,
            "actual": None,
            "energy_hartree": None,
            "atoms": [],
            "converged": False,
            "gradient_evaluations": 0,
            "warning": None,
        }
        emit(
            "stage",
            {
                "name": "pes_point",
                "point": index + 1,
                "total": len(options.targets),
                "target": target,
                "message": f"제약 최적화 {index + 1}/{len(options.targets)}",
            },
        )
        try:
            initial = _coordinate(mol.atom_coords(unit="Angstrom"), options.coordinate, options.atom_indices)
            if initial is None or (options.coordinate == "angle" and min(initial, 180 - initial) < 1e-7):
                raise ValueError("초기 구조에서 선택한 내부 좌표의 방향을 결정할 수 없습니다.")
            with TemporaryDirectory(prefix="pes-", dir=directory) as tmp:
                mol = _optimize_point(mol, spec, options, target, point, Path(tmp))
        except (GeometryError, ValueError, np.linalg.LinAlgError, FloatingPointError) as exc:
            point["warning"] = str(exc)
        points.append(point)
        profile = _profile(options, points)
        atomic_json(directory / "pes-scan.json", profile)
        # The zero of relative energy can move at a later point. Emit absolute energies in live history.
        emit(
            "pes_point",
            {
                "point": index + 1,
                **{k: v for k, v in point.items() if k not in {"atoms", "relative_energy_kcal_mol"}},
            },
        )
        if not point["converged"]:
            break
    with (directory / "pes-scan.csv").open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            [
                "coordinate",
                "unit",
                "atom_indices",
                "target",
                "actual",
                "converged",
                "energy_hartree",
                "relative_energy_kcal_mol",
                "gradient_evaluations",
                "warning",
            ],
        )
        writer.writeheader()
        for point in points:
            writer.writerow(
                {
                    "coordinate": options.coordinate,
                    "unit": profile["unit"],
                    "atom_indices": " ".join(map(str, options.atom_indices)),
                    **{k: v for k, v in point.items() if k != "atoms"},
                }
            )
    warnings = [p["warning"] for p in points if p["warning"]]
    if profile["closure_error_kcal_mol"] is not None and not profile["closed_periodic"]:
        warnings.append(
            "같은 이면각에 해당하는 양 끝점에서 에너지 차이 또는 구조 RMSD가 허용오차를 넘었습니다. 끝점의 구조를 비교하세요."
        )
    for warning in warnings:
        emit("warning", {"message": warning})
    return {
        "domain": "molecule",
        "task": "pes_scan",
        "method": spec.get("method", "HF"),
        "converged": len(points) == len(options.targets) and all(p["converged"] for p in points),
        "energy_hartree": points[0]["energy_hartree"] if len(options.targets) == 1 else None,
        "atoms": points[-1]["atoms"] or _atoms(mol),
        "pes_scan": profile,
        "provenance": {
            "basis_provider": basis["provider"],
            "basis_provider_version": basis["version"],
            "basis_definition_artifact": "basis.json",
            "basis_citations_artifact": "basis-references.txt",
            "reference_method": "RKS" if spec.get("method") == "DFT" else "RHF",
            "functional_references": dft.libxc.xc_reference(spec.get("functional", "PBE"))
            if spec.get("method") == "DFT"
            else [],
            "gradient": "PySCF analytical nuclear gradient",
            "xc_grid_response": spec.get("method") == "DFT",
        },
        "engine": {
            "name": "PySCF / geomeTRIC constrained optimization",
            "version": pyscf.__version__,
            "geometric_version": geometric.__version__,
        },
        "warnings": warnings,
    }
