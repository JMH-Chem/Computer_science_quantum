"""Gas-phase first-order saddles and two independently followed IRC directions."""

from __future__ import annotations

import csv
from pathlib import Path
from tempfile import TemporaryDirectory

import geometric
import numpy as np
import pyscf
from geometric.errors import GeomOptNotConvergedError, IRCError
from geometric.internal import DelocalizedInternalCoordinates
from geometric.optimize import Optimizer
from geometric.params import OptParams
from pyscf import dft, lib, scf
from pyscf.geomopt.geometric_solver import PySCFEngine
from pyscf.hessian import thermo

from .molecular import _atoms, _json_write, _mean_field, _number, make_molecule
from .properties import (
    SPIN_WARNING,
    STATIONARITY_THRESHOLD,
    _checked_hessian,
    _grid_hessian,
    analyze_properties,
    moving_grid_hessian,
    nuclear_gradient,
    spin_diagnostics,
)
from .thermochemistry import NEAR_LINEAR_WARNING, rotor_type
from .tst import compute_tst, validate_temperatures, write_tst_csv

TASKS = {"transition_state", "irc"}


class _ReactionStepFailure(RuntimeError):
    pass


def _validate(spec):
    if spec.get("task") not in TASKS:
        raise ValueError("Select transition-state optimization or IRC.")
    if (spec.get("domain", "molecule") != "molecule" or spec.get("method", "HF") not in {"HF", "DFT"}
            or spec.get("restricted", True) != (spec.get("spin", 0) == 0) or spec.get("ecp")
            or spec.get("solvent") not in {None, "", "none"} or spec.get("dispersion") not in {None, "", "none"}):
        raise ValueError("Reaction calculations support gas-phase closed-shell RHF/RKS or open-shell UHF/UKS without ECP or dispersion.")
    if spec.get("method") == "DFT" and str(spec.get("functional", "PBE")).upper() not in {"PBE", "PBE0", "B3LYP"}:
        raise ValueError("Reaction calculations support the PBE, PBE0 and B3LYP DFT functionals.")
    if not 3 <= len(spec.get("atoms", ())) <= 30:
        raise ValueError("Reaction calculations support 3 to 30 atoms.")
    if (spec.get("tst_wigner") or spec.get("qrrho_cutoff_cm1") is not None) and not spec.get("tst_temperatures_kelvin"):
        raise ValueError("Wigner and qRRHO corrections require a TST temperature list.")
    if spec.get("tst_temperatures_kelvin") is not None:
        if spec["task"] != "irc":
            raise ValueError("TST requires a bidirectional IRC.")
        validate_temperatures(spec["tst_temperatures_kelvin"])
        if not 1 <= spec.get("pressure_pa", 101325) <= 1e8:
            raise ValueError("TST pressure must be between 1 and 100000000 Pa.")


def _hessian(mf, spec, workdir, stage):
    solver = mf.Hessian()
    solver.max_cycle = int(spec.get("max_cycle", mf.max_cycle))
    solver.base = mf.copy()
    solver.base.conv_tol_cpscf = min(float(mf.conv_tol_cpscf), float(mf.conv_tol))
    with TemporaryDirectory(prefix="hessian-", dir=workdir) as temporary:
        directory = Path(temporary)
        try:
            hessian, _ = _grid_hessian(mf, directory) if moving_grid_hessian(mf) else _checked_hessian(solver, directory)
        finally:
            report = directory / "hessian-response.json"
            if report.is_file():
                report.replace(workdir / f"reaction-{stage}-hessian-response.json")
    return hessian


def _stationary_analysis(mf, hessian):
    gradient = np.asarray(nuclear_gradient(mf).kernel(), dtype=float)
    harmonic = thermo.harmonic_analysis(mf.mol, hessian, imaginary_freq=False,
                                        mass=mf.mol.atom_mass_list(isotope_avg=True))
    frequencies = np.asarray(harmonic["freq_wavenumber"], dtype=float)
    if not frequencies.size or not np.isfinite(gradient).all() or not np.isfinite(frequencies).all():
        raise RuntimeError("Nuclear gradients and projected harmonic frequencies must be finite.")
    gradient_max = float(np.max(np.abs(gradient)))
    stationary = gradient_max <= STATIONARITY_THRESHOLD
    imaginary_count = int(np.count_nonzero(frequencies < 0))
    return {
        "stationary": stationary,
        "rotor_type": rotor_type(mf.mol),
        **spin_diagnostics(mf),
        "first_order_saddle": stationary and imaginary_count == 1 and not np.any(frequencies == 0),
        "minimum": stationary and bool(np.all(frequencies > 0)),
        "frequencies_cm1": frequencies.tolist(),
        "imaginary_mode_count": imaginary_count,
        "gradient_max_hartree_per_bohr": gradient_max,
        "stationarity_threshold_hartree_per_bohr": STATIONARITY_THRESHOLD,
    }


def _optimize(mf, hessian, max_steps, directory, emit, direction=None):
    """Run geomeTRIC with checked gradients and retain its recorded trajectory."""
    directory.mkdir(parents=True, exist_ok=True)
    hessian_path = directory / "initial-hessian.txt"
    size = 3 * mf.mol.natm
    np.savetxt(hessian_path, hessian.transpose(0, 2, 1, 3).reshape(size, size))
    scanner = nuclear_gradient(mf).as_scanner()
    scanner.base.chkfile = None
    engine = PySCFEngine(scanner)
    engine.mol = engine.mol.copy()
    engine.assert_convergence = True
    evaluation_limit = 4 * max_steps + 1
    # geomeTRIC can reject trial steps. Associate spin diagnostics with the
    # actual geometry and energy, never with a presumed optimizer step number.
    spins = {}

    def on_step(env):
        energy, gradient = float(env["energy"]), np.asarray(env["gradients"])
        if not env["g_scanner"].converged or not np.isfinite(energy) or not np.isfinite(gradient).all():
            raise _ReactionStepFailure("SCF or nuclear gradient did not converge along the reaction calculation.")
        spin = {}
        if mf.mol.spin:
            spin = spin_diagnostics(env["g_scanner"].base)
            xyz = env["mol"].atom_coords(unit="Angstrom")
            spins.setdefault(energy, []).append((xyz, spin))
        emit("reaction_step", {"step": engine.cycle, "direction": direction, "energy_hartree": energy, **spin,
                               "atoms": _atoms(env["mol"]), "gradient_norm": float(np.linalg.norm(gradient))})
        if engine.cycle >= evaluation_limit:
            raise _ReactionStepFailure("Reaction calculation reached the gradient evaluation limit.")

    engine.callback = on_step
    molecule = engine.M
    molecule.build_topology()
    coordinates = DelocalizedInternalCoordinates(molecule, build=True, connect=True, addcart=False)
    params = OptParams(transition=direction is None, irc=direction is not None,
                       irc_direction=direction or "forward", hessian=f"file:{hessian_path}",
                       frequency=direction is not None, maxiter=max_steps, subfrctor=2)
    params.xyzout = str(directory / "path.xyz")
    optimizer = Optimizer(mf.mol.atom_coords().ravel(), molecule, coordinates, engine,
                          str(directory), params)
    optimizer.checkStructure()
    problem = None
    try:
        optimizer.optimizeGeometry()
    except (GeomOptNotConvergedError, IRCError, _ReactionStepFailure) as exc:
        problem = str(exc)

    progress = optimizer.progress
    symbols = [mf.mol.atom_symbol(index) for index in range(mf.mol.natm)]
    points = []
    for step, (xyz, energy, gradient) in enumerate(zip(progress.xyzs, progress.qm_energies,
                                                         progress.qm_grads, strict=True)):
        spin = {}
        if mf.mol.spin:
            for geometry, diagnostic in spins.get(energy, []):
                if np.allclose(geometry, xyz, rtol=0, atol=1e-8):
                    spin = diagnostic
                    break
            else:
                problem = "Could not match the spin diagnostic to a reaction path geometry."
        points.append({"step": step, "energy_hartree": float(energy), **spin,
                       "relative_energy_hartree": float(energy - mf.e_tot),
                       "gradient_norm": float(np.linalg.norm(gradient)),
                       "atoms": [{"symbol": symbol, "position": position.tolist()}
                                 for symbol, position in zip(symbols, xyz, strict=True)]})
    final = mf.mol.set_geom_(optimizer.X.reshape(-1, 3), unit="Bohr", inplace=False)
    return final, points, problem


def _reaction_csv(path, groups):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle)
        writer.writerow(["direction", "step", "energy_hartree", "relative_energy_hartree", "gradient_norm_hartree_per_bohr"])
        for direction, points in groups:
            for point in points:
                writer.writerow([direction, point["step"], point["energy_hartree"],
                                 point["relative_energy_hartree"], point["gradient_norm"]])


def run(spec, emit, workdir):
    """Use an analytic stationary-point check independently of optimizer status."""
    _validate(spec)
    workdir = Path(workdir).resolve()
    workdir.mkdir(parents=True, exist_ok=True)
    lib.num_threads(int(spec.get("threads", 2)))
    _json_write(workdir / "engine-spec.json", spec)
    task = spec["task"]
    method = spec.get("method", "HF")
    max_steps = int(spec.get("max_steps", 50))
    emit("stage", {"name": "basis", "message": "Resolving molecular basis functions for reaction calculations."})
    mol, basis = make_molecule(spec, workdir)
    if mol.nelectron <= mol.spin:
        raise ValueError("Reaction calculations require both occupied alpha and beta orbitals.")
    iteration_count = 0

    def on_scf(env):
        nonlocal iteration_count
        iteration_count += 1
        emit("scf_iteration", {"iteration": int(env["cycle"]) + 1, "energy_hartree": _number(env.get("e_tot")),
                               "delta_energy": _number(env.get("e_tot", 0) - env.get("last_hf_e", 0)),
                               "gradient_norm": _number(env.get("norm_gorb")),
                               "density_change": _number(env.get("norm_ddm"))})

    def evaluate(geometry, checkpoint=True):
        state = _mean_field(geometry, spec, workdir, on_scf)
        if not checkpoint:
            state.chkfile = None
        state.kernel()
        return state

    warnings = ["반응 좌표의 단계는 실제 시간이 아닙니다. 결과는 선택한 기저와 전자 상태의 퍼텐셜 에너지 곡면을 따릅니다."]
    if mol.spin:
        warnings.append("열린껍질 계산은 선택한 스핀의 단일 전자 상태를 가정합니다. 스핀 오염과 상태 교차를 확인하세요.")
    if method == "DFT":
        warnings.append("이동 격자 기울기의 중앙 차분으로 Hessian을 계산합니다." if spec.get("grid_level", 2) == 0 else
                        "DFT 기울기에는 적분 격자의 좌표 응답을 포함했습니다. 해석적 Hessian에는 이 항이 없어 격자 수렴을 확인하세요.")
        if spec.get("grid_level", 2) < 2:
            warnings.append("성긴 DFT 격자에서 진동수와 속도가 크게 틀릴 수 있습니다. 2단계 이상에서 전이상태와 경로를 다시 확인하세요.")
    emit("stage", {"name": "scf", "message": "Computing the electronic ground state at the input geometry."})
    mf = evaluate(mol)
    reaction, optimization, groups = None, [], []
    temperatures = spec.get("tst_temperatures_kelvin")
    endpoints = {}
    converged = False
    if not mf.converged:
        warnings.append("입력 구조의 SCF가 수렴하지 않아 반응 계산을 시작하지 않았습니다.")
    else:
        emit("stage", {"name": "reaction_hessian", "message": "Computing the Cartesian starting Hessian."})
        hessian = _hessian(mf, spec, workdir, "start")
        with TemporaryDirectory(prefix="reaction-", dir=workdir) as scratch:
            scratch = Path(scratch)
            if task == "transition_state":
                emit("stage", {"name": task, "message": "Optimizing a transition-state geometry with geomeTRIC."})
                final, optimization, problem = _optimize(mf, hessian, max_steps, scratch / "saddle", emit)
                groups.append(("transition_state", optimization))
                emit("stage", {"name": "final_scf", "message": "Recomputing the electronic state and Hessian at the candidate saddle."})
                mf = evaluate(final)
                if mf.converged:
                    check = _stationary_analysis(mf, _hessian(mf, spec, workdir, "final"))
                    reaction = {"kind": task, **check, "optimizer_converged": problem is None}
                    converged = problem is None and check["first_order_saddle"]
                if problem:
                    warnings.append(problem)
                if not converged:
                    warnings.append("최종 SCF, 최적화 수렴, 정지점 및 허수 모드 한 개를 모두 확인해야 전이상태로 판정합니다.")
            else:
                check = _stationary_analysis(mf, hessian)
                reaction = {"kind": task, **check, "paths": []}
                if not check["first_order_saddle"]:
                    warnings.append("IRC는 정지점 기준을 충족하고 허수 진동수가 하나인 시작 구조가 필요합니다.")
                else:
                    for direction in ("forward", "backward"):
                        emit("stage", {"name": f"irc_{direction}", "message": f"Following the {direction} IRC direction."})
                        final, points, problem = _optimize(mf, hessian, max_steps, scratch / direction, emit, direction)
                        path = {"direction": direction, "points": points, "converged": False, "endpoint": None}
                        groups.append((direction, points))
                        if problem is None:
                            endpoint = evaluate(final, checkpoint=False)
                            if endpoint.converged:
                                checked = _stationary_analysis(endpoint, _hessian(endpoint, spec, workdir, direction))
                                path["endpoint"] = {**checked, "energy_hartree": float(endpoint.e_tot), "atoms": _atoms(endpoint.mol)}
                                path["converged"] = (checked["minimum"] and len(points) > 1
                                                     and float(endpoint.e_tot) < float(mf.e_tot))
                                if path["converged"] and temperatures is not None:
                                    endpoints[direction] = endpoint
                            else:
                                problem = "IRC endpoint SCF did not converge."
                        if not path["converged"]:
                            path["warning"] = problem or "IRC endpoint did not verify as a local minimum below the saddle."
                            warnings.append(f"{direction}: {path['warning']}")
                        reaction["paths"].append(path)
                    converged = all(path["converged"] for path in reaction["paths"])
                    warnings.append("IRC 끝점 수렴 과정에 국소 최적화 단계가 포함될 수 있습니다. 두 방향은 진동 모드 부호의 선택입니다.")

    if reaction:
        states = [reaction, *optimization]
        for path in reaction.get("paths", []):
            states.extend(path["points"])
            if path["endpoint"]:
                states.append(path["endpoint"])
        if any(state.get("spin_contaminated") for state in states) and temperatures is None:
            warnings.append(SPIN_WARNING)
        if any(state.get("rotor_type") == "near_linear" for state in states):
            warnings.append(NEAR_LINEAR_WARNING)

    if temperatures is not None:
        emit("stage", {"name": "tst", "message": "Evaluating thermal rates from the saddle and both IRC minima."})
        if reaction is None:
            reaction = {"kind": "irc", "first_order_saddle": False, "paths": []}
        tst = compute_tst(mf, reaction, endpoints, temperatures, spec.get("pressure_pa", 101325),
                          spec.get("qrrho_cutoff_cm1"), wigner=spec.get("tst_wigner", False))
        reaction["tst"] = tst
        _json_write(workdir / "tst.json", tst)
        warnings.extend(tst["warnings"])
        if tst["computed"]:
            write_tst_csv(workdir / "tst-rates.csv", tst["rows"])
        else:
            converged = False
            warnings.append(tst["reason"])

    properties = None
    if mf.converged:
        scf.chkfile.save_mol(mf.mol, str(workdir / "checkpoint.chk"))
        np.savez_compressed(workdir / "orbitals.npz", mo_coeff=mf.mo_coeff, mo_occ=mf.mo_occ,
                            mo_energy=mf.mo_energy, density=mf.make_rdm1())
        properties = analyze_properties(mf)
        warnings.extend(properties["warnings"])
    atoms = _atoms(mf.mol)
    (workdir / "geometry.xyz").write_text(
        f"{len(atoms)}\nQuantum Lab reaction geometry; Angstrom\n" + "\n".join(
            f"{atom['symbol']} " + " ".join(f"{coordinate:.12f}" for coordinate in atom["position"]) for atom in atoms
        ) + "\n", encoding="utf-8")
    if groups:
        _reaction_csv(workdir / "reaction-path.csv", groups)
    if reaction is not None:
        _json_write(workdir / "reaction.json", {**reaction, "optimization": optimization})
    result = {
        "task": task, "method": method, "converged": bool(converged), "scf_converged": bool(mf.converged),
        "geometry_converged": bool(converged) if task == "transition_state" else None,
        "energy_hartree": _number(mf.e_tot), "atoms": atoms, "lattice": None,
        "engine": {"name": "PySCF molecular", "version": pyscf.__version__},
        "orbital_reference": method, "density_reference": method,
        "orbital_energies_hartree": np.asarray(mf.mo_energy).tolist() if mf.converged else [],
        "occupations": np.asarray(mf.mo_occ).tolist() if mf.converged else [],
        "electron_count": int(mf.mol.nelectron), "basis_functions": int(mf.mol.nao_nr()),
        "iteration_count": iteration_count, "optimization": optimization, "reaction": reaction,
        "properties": properties, "warnings": warnings,
        "provenance": {"basis_provider": basis["provider"], "basis_provider_version": basis["version"],
                       "basis_definition_artifact": "basis.json", "basis_citations_artifact": "basis-references.txt",
                       "libxc_version": dft.libxc.__version__, "numpy_version": np.__version__,
                       "geometry_solver": "geomeTRIC", "geometry_solver_version": geometric.__version__,
                       "gradient_xc_grid_response": method == "DFT", "hessian_xc_grid_response": moving_grid_hessian(mf),
                       "hessian_method": "central differences of moving-grid gradients, 0.001 bohr" if moving_grid_hessian(mf) else
                                         "analytic UHF/UKS Hessian with translation and rotation projected" if mol.spin
                                         else "analytic RHF/RKS Hessian with translation and rotation projected",
                       "max_steps_per_direction": max_steps, "gradient_evaluation_limit": 4 * max_steps + 1,
                       "time_dynamics": False},
    }
    _json_write(workdir / "molecular-result.json", result)
    return result
