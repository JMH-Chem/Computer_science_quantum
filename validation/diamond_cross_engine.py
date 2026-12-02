"""Reproduce the fixed-cell PBE diamond comparison with native PWscf and Quantum Lab."""

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path
from xml.etree import ElementTree as ET

import ase
import numpy as np
import pyscf
from ase import Atoms
from ase.io import write
from ase.units import Bohr
from pyscf import lib
from pyscf.dft import libxc
from pyscf.pbc import dft
from pyscf.pbc.scf.hf import INVALID_ORBITAL_ENERGY

from quantum_lab.engines.periodic import _cell, _require_frontier_orbitals
from quantum_lab.engines.periodic_analysis import retained_orbital_mask

ROOT = Path(__file__).resolve().parents[1]
BASE_PATH = ROOT / "validation/literature/diamond-k4.json"
HARTREE_TO_EV = 27.211386245988
UPF_SHA256 = "1c674ec4fe19ee85db53e6b9ecf7cd40e70eda362cedd83f7c51c9c4081ea064"
UPF_URL = (
    "https://raw.githubusercontent.com/MaxGrossmann/mbpt_benchmark/"
    "1f1af6474ecb7b8c3d3bd8318d067022bb5b3019/g0w0_benchmark/pseudo/PBE/C.upf"
)
PYSCF_CASES = {**{f"pyscf-k{n}": (n, 33) for n in (2, 3, 4)}, "pyscf-k3-fft41": (3, 41)}
TZVP_CASE = "pyscf-native-k2-tzvp"
QE_CASES = {
    **{f"qe-k{n}": (n, 80, 480) for n in (2, 3, 4, 6, 8)},
    "qe-k4-wfc60": (4, 60, 480),
    "qe-k4-wfc100": (4, 100, 480),
    "qe-k4-rho320": (4, 80, 320),
}


def sha256(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def base_spec():
    return json.loads(BASE_PATH.read_text())


def atoms_and_path(spec):
    atoms = Atoms(
        symbols=[atom["symbol"] for atom in spec["atoms"]],
        positions=[atom["position"] for atom in spec["atoms"]],
        cell=spec["lattice"],
        pbc=True,
    )
    return atoms, atoms.cell.bandpath(npoints=spec["band_points"])


def run_command(command, cwd, log):
    # Each invocation has a private working directory and single-threaded BLAS/OpenMP.
    env = dict(os.environ, OPENBLAS_NUM_THREADS="1", OMP_NUM_THREADS="1", MKL_NUM_THREADS="1")
    with log.open("w") as stream:
        subprocess.run(command, cwd=cwd, env=env, stdout=stream, stderr=subprocess.STDOUT, check=True)


def run_pyscf(case, work, cli):
    k, fft = PYSCF_CASES[case]
    spec = dict(
        base_spec(), kmesh=[k] * 3, mesh=[fft] * 3, name=f"Independent diamond PBE PySCF k{k} FFT{fft}"
    )
    input_path = work / f"{case}-input.json"
    input_path.write_text(json.dumps(spec, indent=2) + "\n")
    run_command(
        [cli, "run", "--data-dir", work / case, "--json-events", input_path], work, work / f"{case}.log"
    )


def run_basis_probe(work):
    # Use the same cell construction and KRKS settings as the current app. The
    # validation-only basis is evaluated directly in PySCF.
    directory = work / TZVP_CASE
    directory.mkdir(exist_ok=True)
    spec = dict(base_spec(), name="Native PySCF diamond GTH-TZVP k2 FFT33", kmesh=[2] * 3, basis="gth-tzvp")
    _, path = atoms_and_path(spec)
    started = time.monotonic()
    lib.num_threads(spec["threads"])
    cell = _cell(spec)
    kpoints = cell.make_kpts(spec["kmesh"])
    mf = dft.KRKS(cell, kpts=kpoints)
    mf.xc, mf.max_cycle, mf.conv_tol = "PBE", spec["max_cycle"], spec["conv_tol"]
    mf.max_memory, mf.grids.mesh = spec["memory_mb"], cell.mesh
    mf.chkfile = str(directory / "checkpoint.chk")
    with (directory / "pyscf.out").open("w") as output:
        cell.stdout = mf.stdout = output
        mf.kernel()
        if not mf.converged or cell.nelectron != 8:
            raise ValueError("The native PySCF TZVP diagnostic did not converge with eight electrons.")
        path_energy, path_coeff = mf.get_bands(cell.get_abs_kpts(path.kpts))
    scf_valid = retained_orbital_mask(mf.mo_energy, mf.mo_coeff, INVALID_ORBITAL_ENERGY)
    path_valid = retained_orbital_mask(path_energy, path_coeff, INVALID_ORBITAL_ENERGY)
    _require_frontier_orbitals(scf_valid, 4)
    _require_frontier_orbitals(path_valid, 4)
    basis = directory / "periodic_basis.json"
    basis.write_text(json.dumps({"basis": cell._basis, "pseudo": cell._pseudo}, indent=2) + "\n")
    result = {
        "engine": {"name": "PySCF PBC, native validation", "version": pyscf.__version__},
        "input": spec,
        "scf_converged": bool(mf.converged),
        "libxc_version": libxc.__version__,
        "basis_definition_sha256": sha256(basis),
        "nominal_basis_functions": cell.nao_nr(),
        "scf_retained_orbitals": scf_valid.sum(axis=1).tolist(),
        "path_retained_orbitals": path_valid.sum(axis=1).tolist(),
        "path_kpoints_scaled": path.kpts.tolist(),
        "kpoints_scaled": cell.get_scaled_kpts(kpoints).tolist(),
        "scf_occupations": np.asarray(mf.mo_occ).tolist(),
        "scf_frontier_hartree": frontier_data(kpoints, mf.mo_energy).tolist(),
        "path_frontier_hartree": frontier_data(path.kpts, path_energy).tolist(),
        "elapsed_seconds": time.monotonic() - started,
    }
    (directory / "result.json").write_text(json.dumps(result, indent=2, allow_nan=False) + "\n")


def run_qe(case, work, executable, pseudo):
    k, wfc, rho = QE_CASES[case]
    atoms, bandpath = atoms_and_path(base_spec())
    directory = work / case
    directory.mkdir(exist_ok=True)
    source = directory / "C.UPF"
    if pseudo != source:
        shutil.copyfile(pseudo, source)
    if sha256(source) != UPF_SHA256:
        raise ValueError("C.UPF does not match the documented SG15 file.")
    executable_hash = sha256(executable)
    for step, kpoints in (
        ("scf", (k, k, k)),
        ("bands", np.column_stack((bandpath.kpts, np.ones(len(bandpath.kpts))))),
    ):
        control = {
            "calculation": step,
            "prefix": "diamond",
            "outdir": "./scratch",
            "pseudo_dir": ".",
            "disk_io": "low",
            "verbosity": "low",
        }
        system = {
            "input_dft": "PBE",
            "ecutwfc": wfc,
            "ecutrho": rho,
            "nspin": 1,
            "occupations": "fixed",
            "nbnd": 8,
        }
        electrons = {"conv_thr": 2e-9, "electron_maxstep": 100, "diago_thr_init": 1e-10}
        if step == "bands":
            system["nosym"] = True
            electrons["startingpot"] = "file"
        with (directory / f"{step}.in").open("w") as stream:
            write(
                stream,
                atoms,
                format="espresso-in",
                pseudopotentials={"C": "C.UPF"},
                input_data={"control": control, "system": system, "electrons": electrons},
                kpts=kpoints,
                koffset=(0, 0, 0),
            )
        log = directory / f"{step}.out"
        run_command([executable, "-in", f"{step}.in"], directory, log)
        if "JOB DONE." not in log.read_text():
            raise ValueError(f"{case} {step} did not report JOB DONE.")
        shutil.copyfile(directory / "scratch/diamond.save/data-file-schema.xml", directory / f"{step}.xml")
    (directory / "pw.sha256").write_text(executable_hash + "\n")


def check_path(measured, reference, label):
    delta = np.asarray(measured) - reference
    if not np.allclose(delta, 0, rtol=0, atol=1e-8):
        raise ValueError(
            f"{label} does not use the common ordered band path (max error {np.abs(delta).max()})."
        )


def check_mesh(points, k, reduced):
    fractions = np.asarray(points) * k
    if not np.allclose(fractions, np.rint(fractions), rtol=0, atol=1e-7):
        raise ValueError(f"An SCF point is outside the unshifted {k}³ mesh.")
    if not reduced and len(np.unique(np.rint(fractions).astype(int) % k, axis=0)) != k**3:
        raise ValueError(f"The {k}³ mesh is incomplete.")


def frontier_data(points, energies):
    frontier = np.asarray(energies, dtype=float)[:, [3, 4]]
    if (
        len(points) != len(frontier)
        or not np.isfinite(frontier).all()
        or np.any(frontier[:, 1] <= frontier[:, 0])
    ):
        raise ValueError("Missing or invalid fourth and fifth KS eigenvalues.")
    return frontier


def edges(points, frontier):
    iv, ic = int(np.argmax(frontier[:, 0])), int(np.argmin(frontier[:, 1]))
    return {
        "gap_ev": (frontier[ic, 1] - frontier[iv, 0]) * HARTREE_TO_EV,
        "vbm": {"index": iv, "kpoint_scaled": points[iv].tolist()},
        "cbm": {"index": ic, "kpoint_scaled": points[ic].tolist()},
    }


def measured_frontier(path, path_frontier, mesh, mesh_frontier):
    return {
        "path": edges(path, path_frontier),
        "scf_mesh": edges(mesh, mesh_frontier),
        "combined": edges(np.vstack((path, mesh)), np.vstack((path_frontier, mesh_frontier))),
        "path_frontier_hartree": path_frontier.tolist(),
        "scf_kpoints_scaled": mesh.tolist(),
        "scf_frontier_hartree": mesh_frontier.tolist(),
    }


def read_pyscf(case, work, spec, path):
    log = work / f"{case}.log"
    records = [json.loads(line) for line in log.read_text().splitlines() if line.startswith("{")]
    summary = records[-1]
    if summary["status"] != "succeeded":
        raise ValueError(f"{case} is not complete.")
    directory = work / case / "jobs" / summary["job_id"]
    file = directory / "result.json"
    result = json.loads(file.read_text())
    job_input = json.loads((directory / "input.json").read_text())
    bands = result["bands"]
    k, fft = PYSCF_CASES[case]
    if (
        result["atoms"] != spec["atoms"]
        or result["lattice"] != spec["lattice"]
        or result["mesh"] != [fft] * 3
        or result["kmesh"] != [k] * 3
        or result["engine"]["version"] != pyscf.__version__
        or result["provenance"]["functional"] != "PBE"
        or result["provenance"]["orbital_basis"] != spec["basis"]
        or result["provenance"]["pseudopotential"] != spec["pseudo"]
    ):
        raise ValueError(f"{case} differs from the declared geometry or numerical model.")
    if not result["scf_converged"] or result["electron_count"] != 8 or bands["n_occupied"] != 4:
        raise ValueError("Unexpected PySCF convergence or occupation.")
    mesh = np.asarray(result["kpoints_scaled"])
    check_mesh(mesh, k, reduced=False)
    check_path(bands["kpoints_scaled"], path, case)
    if not np.allclose(result["occupations"], [2] * 4 + [0] * (result["n_basis"] - 4)):
        raise ValueError("PySCF C₂ does not have four fully occupied bands at every SCF point.")
    band_frontier = (
        frontier_data(path, bands["energies_ev"]) / HARTREE_TO_EV + bands["reference_energy_hartree"]
    )
    scf_frontier = frontier_data(mesh, result["orbital_energies_hartree"])
    metrics = measured_frontier(path, band_frontier, mesh, scf_frontier)
    if not np.isclose(metrics["combined"]["gap_ev"], bands["gap_ev"], atol=1e-9, rtol=0):
        raise ValueError("Independent gap extraction disagrees with Quantum Lab's stored combined gap.")
    return {
        "engine": result["engine"],
        "provenance": result["provenance"],
        "input": job_input,
        "scf_converged": result["scf_converged"],
        "basis_definition_sha256": sha256(directory / "periodic_basis.json"),
        "result_sha256": sha256(file),
        "elapsed_seconds": result["elapsed_seconds"],
        "peak_memory_mb": result["peak_memory_mb"],
        **metrics,
    }


def read_basis_probe(work, spec, path):
    file = work / TZVP_CASE / "result.json"
    result = json.loads(file.read_text())
    expected_spec = dict(spec, name="Native PySCF diamond GTH-TZVP k2 FFT33", kmesh=[2] * 3, basis="gth-tzvp")
    if result["input"] != expected_spec or result["engine"]["version"] != pyscf.__version__:
        raise ValueError("The TZVP calculation differs from the declared basis sensitivity input.")
    mesh = np.asarray(result["kpoints_scaled"])
    check_mesh(mesh, 2, reduced=False)
    check_path(result["path_kpoints_scaled"], path, TZVP_CASE)
    if not result["scf_converged"] or not np.allclose(
        result["scf_occupations"],
        [2] * 4 + [0] * (result["nominal_basis_functions"] - 4),
    ):
        raise ValueError("The TZVP diagnostic has an invalid SCF status or occupations.")
    return {
        **result,
        "result_sha256": sha256(file),
        **measured_frontier(
            path,
            np.asarray(result["path_frontier_hartree"]),
            mesh,
            np.asarray(result["scf_frontier_hartree"]),
        ),
    }


def read_qe_xml(file, expected_atoms):
    root = ET.parse(file).getroot()
    output = root.find("output")
    if output.findtext("dft/functional").strip() != "PBE":
        raise ValueError("PWscf output does not identify PBE.")
    actual_cell = (
        np.asarray([np.fromstring(row.text, sep=" ") for row in output.findall("atomic_structure/cell/*")])
        * Bohr
    )
    actual_atoms = output.findall("atomic_structure/atomic_positions/atom")
    positions = np.asarray([np.fromstring(atom.text, sep=" ") for atom in actual_atoms]) * Bohr
    if (
        [atom.get("name") for atom in actual_atoms] != expected_atoms.get_chemical_symbols()
        or not np.allclose(actual_cell, expected_atoms.cell.array, atol=1e-7, rtol=0)
        or not np.allclose(positions, expected_atoms.positions, atol=1e-7, rtol=0)
    ):
        raise ValueError("PWscf returned a different fixed cell or positions.")
    bands = output.find("band_structure")
    if int(float(bands.findtext("nelec"))) != 8 or bands.findtext("lsda").strip() != "false":
        raise ValueError("Unexpected PWscf electron count or spin.")
    reciprocal = np.asarray(
        [np.fromstring(row.text, sep=" ") for row in output.findall("basis_set/reciprocal_lattice/*")]
    )
    samples = bands.findall("ks_energies")
    cart = np.asarray([np.fromstring(row.findtext("k_point"), sep=" ") for row in samples])
    points = np.linalg.solve(reciprocal.T, cart.T).T
    frontier = frontier_data(points, [np.fromstring(row.findtext("eigenvalues"), sep=" ") for row in samples])
    return root, output, samples, points, frontier


def read_qe(case, work, atoms, path):
    directory = work / case
    k, wfc, rho = QE_CASES[case]
    scf_root, scf, samples, mesh, mesh_frontier = read_qe_xml(directory / "scf.xml", atoms)
    band_root, _, _, measured_path, path_frontier = read_qe_xml(directory / "bands.xml", atoms)
    grid = scf.find("band_structure/starting_k_points/monkhorst_pack")
    weights = [float(row.find("k_point").get("weight")) for row in samples]
    if (
        grid is None
        or any(int(grid.get(f"nk{i}")) != k or int(grid.get(f"k{i}")) != 0 for i in (1, 2, 3))
        or not np.isclose(sum(weights), 2, atol=1e-8, rtol=0)
    ):
        raise ValueError("PWscf output does not identify the expected weighted, unshifted SCF mesh.")
    check_mesh(mesh, k, reduced=True)
    check_path(measured_path, path, case)
    if scf.findtext("convergence_info/scf_conv/convergence_achieved").strip() != "true":
        raise ValueError("The PWscf SCF step did not converge.")
    if not np.allclose(
        [np.fromstring(row.findtext("occupations"), sep=" ") for row in samples], [1] * 4 + [0] * 4
    ):
        raise ValueError("PWscf C₂ does not have four fully occupied bands at each SCF point.")
    version = scf_root.find("general_info/creator").get("VERSION")
    if version != band_root.find("general_info/creator").get("VERSION"):
        raise ValueError("Different PWscf versions ran SCF and bands.")
    if re.search(r"eigenvalues? not converged", (directory / "bands.out").read_text(), re.IGNORECASE):
        raise ValueError("PWscf bands output reported unfinished diagonalization.")
    if not np.allclose(
        [2 * float(scf.findtext("basis_set/" + key)) for key in ("ecutwfc", "ecutrho")], [wfc, rho]
    ):
        raise ValueError("PWscf output cutoffs differ from the requested values.")
    return {
        "engine": {"name": "Quantum ESPRESSO PWscf", "version": version},
        "executable_sha256": (directory / "pw.sha256").read_text().strip(),
        "kmesh": [k] * 3,
        "ecutwfc_ry": wfc,
        "ecutrho_ry": rho,
        "scf_converged": True,
        "scf_kpoint_weights": weights,
        "artifact_sha256": {
            name: sha256(directory / name) for name in ("scf.in", "scf.xml", "bands.in", "bands.xml")
        },
        **measured_frontier(path, path_frontier, mesh, mesh_frontier),
    }


def summarize(work, cases):
    spec = base_spec()
    atoms, bandpath = atoms_and_path(spec)
    basis_directory = Path(pyscf.__file__).parent / "pbc/gto"
    records = {}
    for case in cases:
        if case in PYSCF_CASES:
            records[case] = read_pyscf(case, work, spec, bandpath.kpts)
        elif case == TZVP_CASE:
            records[case] = read_basis_probe(work, spec, bandpath.kpts)
        else:
            records[case] = read_qe(case, work, atoms, bandpath.kpts)
    return {
        "schema_version": 1,
        "base_input": str(BASE_PATH.relative_to(ROOT)),
        "base_input_sha256": sha256(BASE_PATH),
        "lattice_angstrom": spec["lattice"],
        "atoms": spec["atoms"],
        "functional": "PBE",
        "path": bandpath.path,
        "path_kpoints_scaled": bandpath.kpts.tolist(),
        "ase_version": ase.__version__,
        "hartree_to_ev": HARTREE_TO_EV,
        "occupation_count": 4,
        "path_definition": "Common ordered finite ASE path; gap is min(band 5) minus max(band 4).",
        "pyscf_basis": {
            name: sha256(basis_directory / name)
            for name in ("basis/gth-dzvp.dat", "basis/gth-tzvp.dat", "pseudo/gth-pbe.dat")
        },
        "qe_upf": {"file": "C_ONCV_PBE-1.2.upf", "sha256": UPF_SHA256, "source": UPF_URL},
        "cases": records,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--work-dir", required=True, type=Path)
    parser.add_argument("--pw", type=Path)
    parser.add_argument("--carbon-upf", type=Path)
    parser.add_argument("--cli", default="quantum-lab")
    cases = [*PYSCF_CASES, TZVP_CASE, *QE_CASES]
    parser.add_argument("--cases", nargs="+", choices=cases, default=cases)
    parser.add_argument(
        "--replay-only", action="store_true", help="Evaluate and export previously completed calculations."
    )
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.replay_only and args.output is None:
        parser.error("--replay-only requires --output")
    work = args.work_dir.resolve()
    work.mkdir(parents=True, exist_ok=True)
    if not args.replay_only:
        for case in args.cases:
            print(case, flush=True)
            if case in PYSCF_CASES:
                cli = shutil.which(args.cli)
                if cli is None:
                    parser.error("--cli must point to an installed Quantum Lab executable")
                run_pyscf(case, work, Path(cli).resolve())
            elif case == TZVP_CASE:
                run_basis_probe(work)
            else:
                if args.pw is None or args.carbon_upf is None:
                    parser.error("running QE cases requires --pw and --carbon-upf")
                run_qe(case, work, args.pw.resolve(), args.carbon_upf.resolve())
    if args.output:
        args.output.write_text(json.dumps(summarize(work, args.cases), indent=2, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
