"""Optimize each candidate once, then evaluate gas-phase populations at several temperatures."""

import csv
import math
from pathlib import Path
from tempfile import TemporaryDirectory

import geometric
import numpy as np
import pyscf
from geometric.errors import Error as GeometryError
from pyscf import dft, lib
from rdkit import Chem
from rdkit.Chem import rdDetermineBonds, rdMolAlign
from scipy.constants import Avogadro, R, physical_constants

from ..models import JobSpec
from ..population_options import MAX_BASIS_FUNCTIONS
from ..sdf_conformers import SDFPrepareInput, sdf_records
from ..storage import atomic_json
from ..structure_prepare import _input_molecule, prepare_structure
from . import molecular
from .properties import run_frequencies

HARTREE_KJ_MOL = physical_constants["Hartree energy"][0] * Avogadro / 1000
DUPLICATE_RMSD_ANGSTROM = 0.05
MATCH_LIMIT = 20_000


def _source_graphs(preparation, count):
    if isinstance(preparation, SDFPrepareInput):
        graphs = [
            Chem.MolFromMolBlock("\n".join(record) + "\n", removeHs=False)
            for record in sdf_records(preparation.content)
        ]
        if any(graph is None for graph in graphs):
            raise ValueError("SDF의 분자 연결 정보를 확인할 수 없습니다.")
        return graphs
    _, graph = _input_molecule(preparation)
    return [Chem.AddHs(graph)] * count


def _positioned(graph, atoms):
    """Check the optimized structure against the supplied graph, including hydrogens."""
    if [a.GetSymbol() for a in graph.GetAtoms()] != [a["symbol"] for a in atoms]:
        raise ValueError("분자 그래프와 계산 좌표의 원자 순서가 다릅니다.")
    result = Chem.Mol(graph)
    result.RemoveAllConformers()
    conf = Chem.Conformer(len(atoms))
    for index, atom in enumerate(atoms):
        conf.SetAtomPosition(index, atom["position"])
        result.GetAtomWithIdx(index).SetAtomMapNum(0)
    result.AddConformer(conf)
    Chem.AssignStereochemistryFrom3D(result)
    return result


def _identity(graph):
    return Chem.MolToSmiles(Chem.RemoveHs(graph), isomericSmiles=True)


def _check_connectivity(graph):
    def edges(mol):
        return {frozenset((b.GetBeginAtomIdx(), b.GetEndAtomIdx())) for b in mol.GetBonds()}

    inferred = Chem.Mol(graph)
    rdDetermineBonds.DetermineConnectivity(inferred, useVdw=True, covFactor=1.3)
    if edges(graph) != edges(inferred):
        raise ValueError("최적화 후 거리로 추정한 연결이 입력과 다릅니다. 분해·결합 변화를 확인하세요.")


def _rmsd(probe, reference):
    """All atoms, graph-preserving permutations and proper rotations only."""
    matches = reference.GetSubstructMatches(
        probe, uniquify=False, useChirality=True, maxMatches=MATCH_LIMIT + 1
    )
    if not matches or len(matches) > MATCH_LIMIT:
        raise ValueError("원자 대응을 안전하게 열거할 수 없어 중복 판정을 보류합니다.")
    rmsd, _, _ = rdMolAlign.GetBestAlignmentTransform(
        probe, reference, map=[list(enumerate(match)) for match in matches], reflect=False
    )
    if not math.isfinite(rmsd):
        raise ValueError("중복 판정에 필요한 RMSD를 얻을 수 없습니다.")
    return float(rmsd)


def _weights(gibbs, degeneracies, temperature):
    """ΔG in kJ/mol and fractions. Shift before exponentiating to avoid overflow."""
    energies = np.asarray(gibbs, dtype=float)
    delta = (energies - energies.min()) * HARTREE_KJ_MOL
    log_weights = np.log(degeneracies) - delta * (1000 / (R * temperature))
    weights = np.exp(log_weights - log_weights.max())
    return delta.tolist(), (weights / weights.sum()).tolist()


def _evaluate(spec, candidate, graph, options, record, directory, emit):
    from .thermochemistry import thermal_state

    common = {**spec, "atoms": candidate["atoms"]}
    common.pop("population")
    optimized = molecular.run({**common, "task": "optimize"}, emit, directory)
    record["atoms"] = optimized["atoms"]
    record["optimization_steps"] = len(optimized["optimization"])
    if not optimized["converged"]:
        raise ValueError("구조 최적화 또는 마지막 SCF가 수렴하지 않았습니다.")
    final = _positioned(graph, record["atoms"])
    _check_connectivity(final)
    if _identity(final) != _identity(_positioned(graph, candidate["atoms"])):
        raise ValueError("최적화 중 입체화학이 달라졌습니다.")

    freq_spec = {
        **common, "atoms": record["atoms"], "task": "frequencies",
        "temperature_kelvin": options.temperatures_kelvin[0],
        "pressure_pa": options.pressure_pa,
        "qrrho_cutoff_cm1": options.qrrho_cutoff_cm1,
    }
    mol, _ = molecular.make_molecule(freq_spec, directory)
    mf = molecular._mean_field(mol, freq_spec, directory, None)
    mf.chkfile = None
    energy = float(mf.kernel())
    if not mf.converged or not math.isfinite(energy):
        raise ValueError("진동수 계산에서 SCF가 수렴하지 않았습니다.")
    if abs(energy - optimized["energy_hartree"]) > 1e-6:
        raise ValueError("최적화와 진동수 계산에서 같은 구조의 전자 에너지가 일치하지 않습니다.")
    record["energy_hartree"] = energy
    vibration = run_frequencies(mf, freq_spec, emit, directory)
    frequencies = vibration["frequencies_cm1"]
    record.update(
        gradient_max_hartree_per_bohr=vibration["gradient_max_hartree_per_bohr"],
        frequencies_cm1=frequencies,
        imaginary_modes=vibration["imaginary_modes"],
    )
    if not vibration["converged"] or not vibration["stationary"]:
        raise ValueError("최적화한 구조가 진동 계산의 정지점 기준을 만족하지 않습니다.")
    if not frequencies or not all(math.isfinite(f) and f > 0 for f in frequencies):
        raise ValueError("0 이하의 진동수가 있어 국소 최소점을 확인하지 못했습니다.")
    if not vibration["thermochemistry"]:
        raise ValueError("열화학 판정이 보류되었습니다. 선형성 및 진동 모드를 확인하세요.")

    states = [
        thermal_state(mol, energy, frequencies, t, options.pressure_pa, options.qrrho_cutoff_cm1)
        for t in options.temperatures_kelvin
    ]
    gibbs = [float(state["gibbs_energy_hartree"]) for state in states]
    if not all(math.isfinite(g) for g in gibbs):
        raise ValueError("요청 온도에서 자유 에너지를 계산할 수 없습니다.")
    record.update(
        gibbs_hartree=gibbs,
        rotational_symmetry_number=states[0]["rotational_symmetry_number"],
        model=states[0]["model"],
        point_group=states[0]["point_group"],
    )
    return final


def _duplicate(record, graph, references):
    for ref, ref_graph in references:
        rmsd = _rmsd(graph, ref_graph)
        if rmsd <= DUPLICATE_RMSD_ANGSTROM:
            if ref["degeneracy"] != record["degeneracy"]:
                raise ValueError(f"중복 구조인 후보 {ref['ordinal']}와 축퇴도를 같게 지정하세요.")
            if (
                abs(record["energy_hartree"] - ref["energy_hartree"]) > 1e-5
                or record["rotational_symmetry_number"] != ref["rotational_symmetry_number"]
                or any(abs(a - b) * HARTREE_KJ_MOL > 0.1
                       for a, b in zip(record["gibbs_hartree"], ref["gibbs_hartree"], strict=True))
            ):
                raise ValueError(f"후보 {ref['ordinal']}와 구조가 유사하나 에너지 또는 대칭 판정이 다릅니다.")
            record.update(duplicate_of=ref["ordinal"], rmsd_angstrom=rmsd)
            return True
    return False


def _rows(representatives, temperatures):
    rows = []
    for i, temperature in enumerate(temperatures):
        delta, fractions = _weights(
            [c["gibbs_hartree"][i] for c in representatives],
            [c["degeneracy"] for c in representatives],
            temperature,
        )
        for c, dg, fraction in zip(representatives, delta, fractions, strict=True):
            rows.append({
                "temperature_kelvin": temperature, "ordinal": c["ordinal"],
                "degeneracy": c["degeneracy"], "energy_hartree": c["energy_hartree"],
                "gibbs_hartree": c["gibbs_hartree"][i], "relative_gibbs_kj_mol": dg,
                "population_percent": 100 * fraction,
            })
    return rows


def run(spec, emit, workdir):
    request = JobSpec.model_validate(spec)
    options = request.population
    if request.task != "population" or options is None:
        raise ValueError("컨포머 점유율 계산 조건이 필요합니다.")
    spec = request.model_dump(mode="json")
    preview = prepare_structure(options.preparation)
    candidates = preview["conformers"]
    if (
        preview["fingerprint"] != options.preview_fingerprint
        or candidates[0]["atoms"] != spec["atoms"]
        or (preview["charge"], preview["spin"]) != (spec["charge"], spec["spin"])
    ):
        raise ValueError("미리보기와 구조·전하·스핀이 다릅니다. 후보를 다시 준비하세요.")
    if len(candidates) != len(options.degeneracies):
        raise ValueError("후보 수와 축퇴도 개수가 일치해야 합니다.")
    graphs = _source_graphs(options.preparation, len(candidates))
    if len({_identity(_positioned(g, c["atoms"])) for g, c in zip(graphs, candidates, strict=True)}) != 1:
        raise ValueError("같은 입체화학을 가진 후보만 함께 비교할 수 있습니다.")

    directory = Path(workdir).resolve()
    directory.mkdir(parents=True, exist_ok=True)
    lib.num_threads(spec["threads"])
    mol, basis = molecular.make_molecule(spec, directory)
    if mol.nao_nr() > MAX_BASIS_FUNCTIONS:
        raise ValueError(f"컨포머 점유율의 기저함수 한도는 {MAX_BASIS_FUNCTIONS}개입니다.")

    references, warnings = [], []
    records = []
    data = {
        "smiles": preview["smiles"], "pressure_pa": options.pressure_pa,
        "temperatures_kelvin": options.temperatures_kelvin, "qrrho_cutoff_cm1": options.qrrho_cutoff_cm1,
        "candidate_count": len(candidates), "candidates": records, "rows": [],
        "duplicate_rmsd_angstrom": DUPLICATE_RMSD_ANGSTROM,
        "converged": False,
    }
    for i, (candidate, graph, degeneracy) in enumerate(
        zip(candidates, graphs, options.degeneracies, strict=True), 1,
    ):
        record = {
            "ordinal": i, "name": candidate.get("name"), "degeneracy": degeneracy,
            "initial_atoms": candidate["atoms"], "duplicate_of": None, "warning": None,
        }
        records.append(record)
        emit("stage", {
            "name": "population", "message": f"컨포머 {i}/{len(candidates)} · 최적화와 진동수 검사",
            "point": i, "total": len(candidates),
        })

        def progress(kind, event):
            # SCF traces from separate candidates do not form a single convergence curve.
            if kind == "stage":
                emit(kind, {**event, "message": f"후보 {i} · {event['message']}", "candidate": i})

        try:
            with TemporaryDirectory(prefix=f"candidate-{i}-", dir=directory) as tmp:
                final = _evaluate(spec, candidate, graph, options, record, Path(tmp), progress)
            if not _duplicate(record, final, references):
                references.append((record, final))
        except (GeometryError, ValueError, RuntimeError, np.linalg.LinAlgError, FloatingPointError) as exc:
            record["warning"] = str(exc)
            warnings.append(f"후보 {i} · {exc}")
        atomic_json(directory / "population.json", data)

    complete = not warnings
    if complete:
        data["rows"] = _rows([record for record, _ in references], options.temperatures_kelvin)
        if len(references) == 1:
            warnings.append("모든 후보가 하나의 최소점으로 수렴했습니다. 다른 형태의 입력도 확인하세요.")
        with (directory / "population.csv").open("w", encoding="utf-8", newline="") as handle:
            writer = csv.DictWriter(handle, fieldnames=list(data["rows"][0]))
            writer.writeheader()
            writer.writerows(data["rows"])
    else:
        warnings.append("최소점 또는 중복 판정이 보류된 후보가 있어 전체 점유율을 제공하지 않습니다.")
    if not options.qrrho_cutoff_cm1 and any(
        0 < value < 100 for c in records for value in c.get("frequencies_cm1", [])
    ):
        warnings.append("100 cm⁻¹ 미만의 모드가 있습니다. 낮은 진동수의 엔트로피 보정에 따른 차이를 확인하세요.")
    data.update(converged=complete, warnings=warnings, unique_count=len(references))
    atomic_json(directory / "population.json", data)
    for warning in warnings:
        emit("warning", {"message": warning})
    return {
        "domain": "molecule", "task": "population", "method": request.method,
        "converged": complete, "energy_hartree": None, "atoms": records[0].get("atoms", spec["atoms"]),
        "lattice": None, "population": data, "warnings": warnings,
        "engine": {
            "name": "PySCF / geomeTRIC conformer populations", "version": pyscf.__version__,
            "geometric_version": geometric.__version__, "rdkit_version": preview["rdkit_version"],
        },
        "provenance": {
            "basis_provider": basis["provider"], "basis_provider_version": basis["version"],
            "basis_definition_artifact": "basis.json", "basis_citations_artifact": "basis-references.txt",
            "reference_method": "RKS" if request.method == "DFT" else "RHF",
            "functional_references": dft.libxc.xc_reference(request.functional) if request.method == "DFT" else [],
            "preview_fingerprint": preview["fingerprint"], "hartree_kj_mol": HARTREE_KJ_MOL,
            "gas_constant_j_mol_k": R,
        },
    }
