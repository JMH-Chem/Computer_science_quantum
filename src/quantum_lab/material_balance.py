"""Energy balances from local periodic single points, with explicit reference states."""
from __future__ import annotations

import math
from collections import Counter
from typing import Annotated, Literal
from uuid import UUID

import numpy as np
from ase.geometry import minkowski_reduce
from ase.units import Hartree
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from scipy.constants import elementary_charge

from .models import QE_DEFAULT_ECUTRHO_RY, QE_DEFAULT_ECUTWFC_RY
from .qe_convergence import STRUCTURE_ATOL_ANGSTROM, _energy, _execution_identity, _matches_structure

router = APIRouter(prefix="/material-balance", tags=["material energies"])
EV_A2_TO_J_M2 = elementary_charge * 1e20


class MaterialBalance(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    kind: Literal["surface", "defect", "adsorption"]
    target_job_id: UUID
    reference_job_id: UUID
    adsorbate_job_id: UUID | None = None
    chemical_potentials_ev: dict[str, Annotated[float, Field(strict=True, ge=-1e7, le=1e7)]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def check_references(self):
        if (self.kind == "adsorption") != (self.adsorbate_job_id is not None):
            raise ValueError("흡착 에너지에만 독립된 흡착종의 기준 작업이 필요합니다.")
        if len({self.target_job_id, self.reference_job_id, self.adsorbate_job_id}) != 3:
            raise ValueError("서로 다른 작업을 선택하세요.")
        if self.kind != "defect" and self.chemical_potentials_ev:
            raise ValueError("화학 퍼텐셜은 결함 형성 에너지에서만 지정하세요.")
        return self


def _source(job, pseudopotentials):
    spec = job["spec"]
    result = job.get("result") or {}
    provenance = result.get("provenance") or {}
    engine = result.get("engine") or {}
    units = result.get("units") or {}
    if (job["status"] != "succeeded" or result.get("scf_converged") is not True
            or result.get("converged") is not True or _energy(result) is None):
        raise ValueError("유한한 총에너지가 있고 SCF가 수렴한 완료 작업을 선택하세요.")
    if (spec["domain"] != "crystal" or spec["task"] != "single_point" or result.get("task") != spec["task"]
            or spec["charge"] or spec["spin"] or not spec["restricted"] or spec["method"] != "DFT"
            or result.get("method") != "DFT" or spec["functional"].upper() != "PBE"
            or provenance.get("functional") != "PBE"):
        raise ValueError("중성 주기계의 PBE 단일점 작업만 비교할 수 있습니다.")
    if any(record.get("qe_relativistic") is not None for record in (spec, result, provenance)):
        raise ValueError("재료 에너지 비교는 Hubbard U와 스핀-궤도 결합(SOC)을 제외한 PBE만 지원합니다.")
    if units.get("energy") != "hartree" or units.get("coordinates") != "angstrom":
        raise ValueError("저장된 에너지와 구조의 단위가 Hartree 및 Å인지 확인할 수 없습니다.")
    if (not engine.get("version") or result.get("kmesh") != spec["kmesh"]
            or not _matches_structure(result, spec)):
        raise ValueError("실행 버전, k점, 격자와 원자 좌표를 입력과 대조할 수 없습니다.")
    counts = Counter(a["symbol"] for a in spec["atoms"])
    settings = {"engine": engine, "functional": "PBE", "conv_tol": spec["conv_tol"]}
    if spec.get("crystal_engine") == "espresso":
        # Unlike convergence series, ordinary jobs may omit both default cutoffs.
        actual = {"qe_ecutwfc_ry": QE_DEFAULT_ECUTWFC_RY, "qe_ecutrho_ry": QE_DEFAULT_ECUTRHO_RY, **spec}
        identity, error = _execution_identity({**job, "spec": actual}, actual)
        if not identity:
            raise ValueError(error)
        seeds = spec.get("qe_starting_magnetizations")
        nspin = 2 if seeds else 1
        if (provenance.get("nspin", 1) != nspin or (seeds and (
                provenance.get("starting_magnetization_fractions") != seeds
                or (result.get("magnetism") or {}).get("nspin") != 2))):
            raise ValueError("QE의 스핀 설정과 자기 상태를 확인할 수 없습니다.")
        expected = 0.
        for symbol, upf in identity["pseudopotentials"].items():
            valence = upf.get("z_valence")
            if upf.get("element") != symbol or type(valence) not in (int, float) or not valence > 0:
                raise ValueError(f"{symbol} UPF의 원소 또는 가전자 수를 확인할 수 없습니다.")
            expected += counts[symbol] * valence
            if pseudopotentials.setdefault(symbol, upf["sha256"]) != upf["sha256"]:
                raise ValueError(f"{symbol}의 UPF SHA-256이 작업마다 다릅니다.")
        if not math.isclose(result.get("electron_count", -1), expected, rel_tol=0, abs_tol=1e-6):
            raise ValueError("UPF 가전자 수 합이 저장된 전자 수와 다릅니다.")
        settings.update(nspin=nspin, **{k: provenance.get(k) for k in (
            "executable_sha256", "ecutwfc_ry", "ecutrho_ry", "occupations", "smearing_ev",
        )})
    else:
        if (engine.get("name") != "PySCF PBC" or result.get("mesh") != spec["mesh"]
                or provenance.get("orbital_basis") != spec["basis"]
                or provenance.get("pseudopotential") != "gth-pbe" or spec["pseudo"].lower() != "gth-pbe"
                or provenance.get("density_fitting") != "FFTDF" or provenance.get("conv_tol") != spec["conv_tol"]
                or not provenance.get("libxc_version") or provenance.get("basis_provider_version") != engine["version"]):
            raise ValueError("PySCF 주기계 기저, GTH-PBE, FFT 및 실행 이력을 확인할 수 없습니다.")
        settings.update(basis=spec["basis"].lower(), pseudo="gth-pbe", libxc_version=provenance["libxc_version"])
    return settings, {
        "job_id": job["id"], "name": spec["name"], "composition": dict(counts),
        "lattice_angstrom": spec["lattice"], "kmesh": spec["kmesh"], "mesh": result.get("mesh"),
        "energy_hartree": result["energy_hartree"], "energy_ev": result["energy_hartree"] * Hartree,
    }


def _surface_vectors_match(bulk, slab):
    """The two slab vectors must be rotated integer bulk translations, including non-(001) cuts."""
    a, b = slab[:2]
    lengths = np.linalg.norm([a, b], axis=1)
    reduced = np.asarray(minkowski_reduce(bulk)[0])
    limits = np.ceil(lengths.max() * np.linalg.norm(np.linalg.inv(reduced), axis=0))
    if np.prod(2 * limits + 1) > 300_000:
        raise ValueError("면내 격자 대응 후보가 너무 많습니다. 비슷한 크기의 벌크 초격자를 선택하세요.")
    ranges = [np.arange(-n, n + 1) for n in limits.astype(int)]
    vectors = np.stack(np.meshgrid(*ranges), axis=-1).reshape(-1, 3) @ reduced
    norms = np.linalg.norm(vectors, axis=1)
    first, second = (vectors[np.isclose(norms, length, atol=1e-5, rtol=0)] for length in lengths)
    return any(np.isclose(second @ vec, a @ b, atol=1e-5 * lengths.sum(), rtol=0).any() for vec in first)


def calculate_balance(body, store):
    ids = {"target": body.target_job_id, "reference": body.reference_job_id}
    if body.adsorbate_job_id:
        ids["adsorbate"] = body.adsorbate_job_id
    sources, upfs = {}, {}
    settings = None
    for role, job_id in ids.items():
        actual, sources[role] = _source(store.get(str(job_id)), upfs)
        if settings is not None and actual != settings:
            raise ValueError("엔진·버전, 기저, 수렴 조건, QE 실행 파일·컷오프·점유 및 스핀 설정을 일치시키세요.")
        settings = actual

    target, reference = sources["target"], sources["reference"]
    cell, base = np.asarray(target["lattice_angstrom"]), np.asarray(reference["lattice_angstrom"])
    counts = Counter(target["composition"])
    clean = Counter(reference["composition"])
    delta = {s: counts[s] - clean[s] for s in sorted(counts.keys() | clean.keys()) if counts[s] != clean[s]}
    warnings = ["고정 구조의 전자 총에너지로 계산했습니다. 구조 완화와 초격자·진공·k점 수렴을 별도로 확인하세요."]
    if settings.get("smearing_ev"):
        warnings.append("점유 스미어링 항을 포함합니다. 폭에 따른 에너지 변화를 확인하세요.")
    if settings.get("nspin") == 2:
        warnings.append("공선 스핀 계산입니다. 작업별로 최종 자기 상태가 타당한지 확인하세요.")
    if not upfs:
        warnings.append("PySCF 국소 기저의 중첩 오차와 셀 크기별 FFT 격자 간격을 확인하세요.")
    result = {"kind": body.kind, "sources": sources, "settings": settings, "upf_sha256": upfs,
              "hartree_to_ev": Hartree, "warnings": warnings}
    if body.kind == "surface":
        n, m = sum(counts.values()), sum(clean.values())
        if any(counts[s] * m != clean[s] * n for s in counts.keys() | clean.keys()):
            raise ValueError("슬랩과 벌크의 원소 조성비가 같아야 합니다.")
        if abs(np.linalg.det(cell)) <= n / m * abs(np.linalg.det(base)) + 1e-5:
            raise ValueError("같은 조성의 벌크보다 큰 진공 포함 슬랩을 선택하세요.")
        if not _surface_vectors_match(base, cell):
            raise ValueError("슬랩의 첫 두 격자 벡터가 벌크의 면내 주기와 일치하지 않습니다.")
        area = float(np.linalg.norm(np.cross(cell[0], cell[1])))
        excess = (target["energy_hartree"] - n / m * reference["energy_hartree"]) * Hartree
        gamma = excess / (2 * area)
        result.update(formula="(E_slab − (N_slab / N_bulk) E_bulk) / (2 A)",
                      bulk_cell_factor=n / m, surface_area_angstrom2=area, excess_energy_ev=excess,
                      surface_energy_ev_angstrom2=gamma, surface_energy_j_m2=gamma * EV_A2_TO_J_M2)
        warnings.append("첫 두 격자 벡터가 만드는 면의 양면 평균입니다. 양쪽 종결면이 다르면 각 면의 값을 분리할 수 없습니다.")
        if gamma < 0:
            warnings.append("음의 표면 에너지입니다. 벌크 상과 슬랩 조성, 수치 수렴을 점검하세요.")
        return result

    if not np.allclose(cell, base, atol=STRUCTURE_ATOL_ANGSTROM, rtol=0):
        raise ValueError("대상과 기준 셀은 격자 벡터가 같아야 합니다.")
    if target["kmesh"] != reference["kmesh"] or target["mesh"] != reference["mesh"]:
        raise ValueError("대상과 기준 셀의 k점과 FFT 격자를 일치시키세요.")
    difference = (target["energy_hartree"] - reference["energy_hartree"]) * Hartree
    result.update(atom_changes=delta, cell_energy_difference_ev=difference)
    if body.kind == "defect":
        mu = body.chemical_potentials_ev
        if mu.keys() != delta.keys():
            raise ValueError("수량이 달라진 모든 원소에만 화학 퍼텐셜(eV/원자)을 입력하세요.")
        reservoir = math.fsum(delta[s] * mu[s] for s in delta)
        result.update(formula="E_defect − E_perfect − Σ ΔNᵢ μᵢ", chemical_potentials_ev=mu,
                      reservoir_energy_ev=reservoir, formation_energy_ev=difference - reservoir)
        warnings.append("셀 전체의 중성 결함 형성 에너지입니다. 입력한 원소별 화학 퍼텐셜의 기준과 상 안정성은 직접 확인하세요.")
    else:
        molecule = sources["adsorbate"]
        multiplicity, remainder = divmod(sum(delta.values()), sum(molecule["composition"].values()))
        if multiplicity <= 0 or remainder or delta != {s: n * multiplicity for s, n in molecule["composition"].items()}:
            raise ValueError("흡착 셀의 조성은 청정 셀과 흡착종 기준 조성의 양의 정수 배를 합한 값이어야 합니다.")
        energy = difference - multiplicity * molecule["energy_ev"]
        result.update(formula="(E_loaded − E_clean − n E_adsorbate) / n", adsorbate_count=multiplicity,
                      total_adsorption_energy_ev=energy, adsorption_energy_ev=energy / multiplicity)
        warnings.append("음수면 독립 기준보다 흡착이 유리합니다. 흡착종 하나를 담은 충분히 큰 주기 상자를 기준으로 사용하세요.")
    return result


@router.post("")
def material_balance(body: MaterialBalance, request: Request):
    try:
        return calculate_balance(body, request.app.state.store)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
