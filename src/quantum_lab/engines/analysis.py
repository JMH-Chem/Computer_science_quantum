"""Small-system analyses with explicit units and no implicit change in electronic model."""
from __future__ import annotations

import csv
import json
from pathlib import Path

import numpy as np
import pyscf
from pyscf import dft, gto, lib
from scipy.constants import Avogadro, physical_constants

from ..models import JobSpec
from . import molecular
from .correlated import METHODS, run_correlation

EH_KCAL = physical_constants["Hartree energy"][0] * Avogadro / 4184
EH_EV = physical_constants["Hartree energy in eV"][0]


def _scf(mol, spec, path):
    mf = molecular._mean_field(mol, spec, path, None)
    if spec["analysis"]["kind"] == "nmr" and spec["method"] == "DFT":
        # The GIAO grid kernel requires full SIMD blocks. Padding adds zero weights.
        mf.grids.alignment = dft.numint.BLKSIZE
        mf.small_rho_cutoff = 0
    mf.kernel()
    if not mf.converged or not np.isfinite(mf.e_tot):
        raise ValueError("기준 SCF가 수렴하지 않아 분석을 중단했습니다.")
    return mf


def _counterpoise(spec, emit, workdir):
    a = set(spec["analysis"]["fragment_a"])
    qa = spec["analysis"]["charge_a"]
    basis, _, _ = molecular.resolve_basis(spec, workdir)
    energies = {}
    diagnostics = {}
    for label, part, ghost, charge in (
        ("AB", None, False, spec["charge"]),
        ("A", True, False, qa), ("B", False, False, spec["charge"] - qa),
        ("A_AB", True, True, qa), ("B_AB", False, True, spec["charge"] - qa),
    ):
        emit("stage", {"name": "counterpoise", "message": f"Counterpoise · {label}"})
        atoms = []
        for i, atom in enumerate(spec["atoms"], 1):
            intrinsic = part is None or (i in a) == part
            if intrinsic or ghost:
                atoms.append((("" if intrinsic else "ghost-") + atom["symbol"], atom["position"]))
        mol = gto.M(atom=atoms, unit="Angstrom", basis=basis, charge=charge, spin=0,
                    max_memory=spec["memory_mb"], verbose=3)
        if np.linalg.eigvalsh(mol.intor_symmetric("int1e_ovlp"))[0] < 1e-8:
            raise ValueError("기저함수의 선형 종속이 감지됐습니다.")
        path = workdir / label
        path.mkdir(exist_ok=True)
        mf = _scf(mol, spec, path)
        energy = mf.e_tot
        if spec["method"] in METHODS:
            corr = run_correlation(mf, {**spec, "task": "single_point"}, emit, path)
            if not corr["converged"]:
                raise ValueError(f"{label} 전자 상관 계산이 수렴하지 않았습니다.")
            energy = corr["total_energy_hartree"]
        energies[label] = float(energy)
        diagnostics[label] = {"electrons": mol.nelectron, "basis_functions": mol.nao_nr()}
    raw = (energies["AB"] - energies["A"] - energies["B"]) * EH_KCAL
    corrected = (energies["AB"] - energies["A_AB"] - energies["B_AB"]) * EH_KCAL
    return dict(energies_hartree=energies, spaces=diagnostics, uncorrected_kcal_mol=raw,
                corrected_kcal_mol=corrected, correction_kcal_mol=corrected - raw,
                energy_hartree=energies["AB"])


def _resolved_basis(path, crystal):
    """Compare only the actual orbital and core definitions for these elements."""
    filename = "periodic_basis.json" if crystal else "basis.json"
    keys = ("basis", "pseudo") if crystal else ("resolved_pyscf_basis", "resolved_pyscf_ecp")
    data = json.loads((path / filename).read_text(encoding="utf-8"))
    if not data.get(keys[0]) or not isinstance(data.get(keys[1]), dict):
        raise ValueError("실제 기저와 핵심 전자 정의를 확인할 수 없어 수렴 판정을 중단했습니다.")
    return data[keys[0]], data[keys[1]]


def _convergence(spec, emit, workdir):
    from . import periodic
    options = spec["analysis"]
    axis, obs = options["axis"], options["observable"]
    crystal = spec["domain"] == "crystal"
    unit = {"energy": "meV/atom" if crystal else "kcal/mol", "gap": "eV", "dipole": "D"}[obs]
    rows = []
    warnings = []
    definitions = []
    distinct = []

    def inner(event, data):
        if event != "scf_iteration":
            emit(event, data)

    for i, x in enumerate(options["values"]):
        emit("stage", {"name": "convergence", "message": f"{axis} = {x}"})
        step = {**spec, "task": "single_point", axis: [x] * 3 if axis in {"kmesh", "mesh"} else x}
        step.pop("analysis")
        step = JobSpec.model_validate(step).model_dump(mode="json")
        path = workdir / f"step-{i+1}"
        result = (periodic if crystal else molecular).run(step, inner, path)
        if not result["converged"]:
            raise ValueError(f"{axis} = {x}에서 SCF 미수렴으로 수렴성 판정을 중단했습니다.")
        warnings.extend(f"{x} · {w}" for w in result.get("warnings", []))
        energy = result["energy_hartree"]
        if obs == "dipole":
            value = float(np.linalg.norm(result["dipole_debye"]))
        elif obs == "gap":
            value = result["sampled_scf_gap_ev"]
        else:
            value = energy * (EH_EV * 1000 / len(spec["atoms"]) if crystal else EH_KCAL)
        # A different basis name can resolve to exactly the same functions
        # (e.g. 6-31G and 6-31G* for H). Keep its result, never count it as
        # a refinement, even when it repeats a non-adjacent condition.
        duplicate = None
        if axis == "basis":
            definition = _resolved_basis(path, crystal)
            if definition in definitions:
                duplicate = distinct[definitions.index(definition)]["setting"]
                warnings.append(f"{x}와 {duplicate}의 실제 기저 정의가 같아 {x}를 판정에서 제외했습니다.")
            else:
                definitions.append(definition)
        previous = distinct[-1] if distinct and duplicate is None else None
        delta = abs(value - previous["value"]) if previous else None
        extra = {}
        if obs == "dipole":
            # An origin shift changes each ionic dipole by the same vector.
            vector = np.asarray(result["dipole_debye"])
            extra["dipole_debye"] = vector.tolist()
            if previous:
                delta = float(np.linalg.norm(vector - previous["dipole_debye"]))
        rows.append({"setting": x, **extra, "energy_hartree": energy, "value": value, "delta": delta,
                     "duplicate_of": duplicate, "compared_to": previous["setting"] if previous else None,
                     "basis_functions": result.get("basis_functions"),
                     "within_tolerance": None if delta is None else delta <= options["tolerance"]})
        if duplicate is None:
            distinct.append(rows[-1])
        for file in ("basis.json", "periodic_basis.json"):
            if (path / file).is_file():
                (path / file).replace(workdir / f"step-{i+1}-{file}")
    if obs == "dipole" and spec["charge"]:
        warnings.append("이온의 쌍극자 크기는 좌표 원점에 따라 달라집니다. 수렴은 두 쌍극자 벡터 차이의 크기로 판정합니다.")
    intervals = distinct[1:][-2:]
    if not intervals:
        warnings.append("서로 다른 기저가 두 개 미만이므로 판정을 보류합니다. 다른 기저를 추가하세요.")
    return dict(axis=axis, observable=obs, unit=unit, rows=rows, tolerance=options["tolerance"],
                distinct_settings=len(distinct), checked_intervals=len(intervals),
                passed=all(r["within_tolerance"] for r in intervals) if intervals else None,
                warnings=warnings)


def _stability(spec, emit, workdir):
    mol, _ = molecular.make_molecule(spec, workdir)
    mf = _scf(mol, spec, workdir)
    if mol.nao_nr() <= mol.nelectron // 2:
        raise ValueError("안정성 검사를 위해 비점유 궤도가 있는 기저를 선택하세요.")
    emit("stage", {"name": "stability", "message": "점유·비점유 오비탈 회전과 스핀 대칭 깨짐 검사"})
    _, _, internal, external = mf.stability(internal=True, external=True, return_status=True)
    n = mol.nelectron // 2
    gap = float((mf.mo_energy[n] - mf.mo_energy[n-1]) * EH_EV)
    warnings = []
    if not internal or not external:
        warnings.append("더 낮은 에너지를 갖는 방향을 찾았습니다. 다른 초기 상태와 비제한 해를 검토하세요.")
    data = dict(internal_stable=bool(internal), external_stable=bool(external), orbital_gap_ev=gap,
                energy_hartree=float(mf.e_tot), warnings=warnings)
    if spec["method"] == "HF" and internal and gap > 1e-4:
        from pyscf import mp
        solver = mp.MP2(mf)
        if (mol.nao_nr() - n)**2 * n**2 * 24 > spec["memory_mb"] * 2**20:
            warnings.append("메모리 제한으로 MP2 자연 점유수 검사를 생략했습니다.")
        else:
            solver.kernel()
            occ = np.linalg.eigvalsh(solver.make_rdm1())[::-1]
            data["mp2_natural_occupations"] = occ.tolist()
            if occ[n] > 0.1 or occ[n-1] < 1.9:
                warnings.append("점유수가 단일 배치에서 멉니다. 활성 공간과 다중참조 계산을 검토하세요.")
    return data


def _nmr(spec, emit, workdir):
    from importlib.metadata import version

    from pyscf.prop import nmr
    mol, _ = molecular.make_molecule(spec, workdir)
    mf = _scf(mol, spec, workdir)
    emit("stage", {"name": "giao", "message": "GIAO 자기 차폐 텐서와 등방 평균 계산"})
    calculator = (nmr.rks if spec["method"] == "DFT" else nmr.rhf).NMR(mf)
    calculator.conv_tol = min(spec["conv_tol"], 1e-9)
    calculator.max_cycle_cphf = spec["max_cycle"]
    # PySCF 2.15 can remove dependent Krylov vectors. The legacy property
    # adapter assumes all three field directions survive every iteration.
    coeff = mf.mo_coeff
    occupied = coeff[:, mf.mo_occ > 0]
    response = mf.gen_response(singlet=True, hermi=2)

    def induced(x):
        changes = x.reshape(-1, coeff.shape[1], occupied.shape[1])
        dm = 2 * coeff @ changes @ occupied.T
        v = response(dm - dm.transpose(0, 2, 1))
        return (coeff.T @ v @ occupied).ravel()

    coupled = spec["method"] == "HF" or dft.libxc.is_hybrid_xc(mf.xc)
    mo1, _ = nmr.rhf.solve_mo1(calculator, with_cphf=induced if coupled else False)
    tensors = calculator.kernel(mo1)
    rows = []
    for i, tensor in enumerate(tensors):
        symbol = mol.atom_symbol(i)
        ref = spec["analysis"]["reference_ppm"].get(symbol)
        iso = float(np.trace(tensor) / 3)
        rows.append(dict(atom=i + 1, symbol=symbol, tensor_ppm=tensor.tolist(), isotropic_ppm=iso,
                         reference_ppm=ref, shift_ppm=None if ref is None else ref - iso))
    return dict(rows=rows, energy_hartree=float(mf.e_tot), gauge="GIAO", properties_version=version("pyscf-properties"))


def run(spec, emit, workdir, *, job_id=None):
    from .ehrenfest import ehrenfest
    from .many_body import dmrg, gw_bse
    from .realtime import real_time
    from .strain_path import elastic, neb

    spec = JobSpec.model_validate(spec).model_dump(mode="json")
    lib.num_threads(spec["threads"])
    workdir = Path(workdir)
    workdir.mkdir(parents=True, exist_ok=True)
    kind = spec["analysis"]["kind"]
    fn = {"counterpoise": _counterpoise, "convergence": _convergence, "stability": _stability,
          "nmr": _nmr, "neb": neb, "elastic": elastic, "gw_bse": gw_bse,
          "dmrg": dmrg, "real_time": real_time, "ehrenfest": ehrenfest}[kind]
    data = fn(spec, emit, workdir)
    data["kind"] = kind
    warnings = data.pop("warnings", [])
    (workdir / "analysis.json").write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False))
    def save_rows(name, rows):
        with (workdir / name).open("w", newline="", encoding="utf-8") as stream:
            writer = csv.DictWriter(stream, fieldnames=list(rows[0]))
            writer.writeheader()
            writer.writerows(rows)

    if kind == "convergence":
        context = {key: data[key] for key in ("axis", "observable", "unit", "tolerance",
                                              "distinct_settings", "checked_intervals", "passed")}
        # Keep the complete series specification, including its ordered axis.
        # A base basis/mesh alone would be misleading for the individual rows.
        context.update(job_id=job_id, method=spec["method"], engine="PySCF", engine_version=pyscf.__version__,
                       charge=spec["charge"], spin=spec["spin"], restricted=spec["restricted"],
                       scf_tolerance_hartree=spec["conv_tol"], scf_max_cycle=spec["max_cycle"],
                       atoms_angstrom_json=json.dumps(spec["atoms"], separators=(",", ":")),
                       series_spec_json=json.dumps(spec, ensure_ascii=False, separators=(",", ":"), allow_nan=False))
        save_rows("analysis.csv", [{**row, **context} for row in data["rows"]])
    elif data.get("rows"):
        save_rows("analysis.csv", data["rows"])
    if data.get("excitations"):
        save_rows("bse.csv", data["excitations"])
    if spectrum := data.get("spectrum"):
        save_rows("response.csv", [dict(energy_ev=e, strength_per_ev=s) for e, s in
                                    zip(spectrum["energy_ev"], spectrum["strength_per_ev"], strict=True)])
    return dict(domain=spec["domain"], task="analysis", method=spec["method"],
                converged=data.get("converged", True), energy_hartree=data.get("energy_hartree"),
                engine={"name": "PySCF", "version": pyscf.__version__, "workflow": kind}, atoms=spec["atoms"], lattice=spec.get("lattice"),
                analysis=data, warnings=warnings)
