"""Thermodynamic cycles from stored, validated stationary-point calculations."""

from __future__ import annotations

import hashlib
import json
import math
from collections import Counter
from threading import Lock
from uuid import UUID

from ase.data import atomic_numbers
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator
from scipy.constants import Avogadro, R, h, k, physical_constants

from .experiment_science import _geometry_matches

router = APIRouter(prefix="/reaction-balance", tags=["reaction-balance"])
HARTREE_KJ_MOL = physical_constants["Hartree energy"][0] * Avogadro / 1000
FARADAY = physical_constants["Faraday constant"][0]
# PySCF point-group detection uses a temporarily modified process-wide tolerance.
_thermal_lock = Lock()


class StationaryPoint(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: UUID
    solution_job_id: UUID | None = None


class Term(StationaryPoint):
    coefficient: int = Field(strict=True, ge=-12, le=12)


class BalanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    terms: list[Term] = Field(min_length=2, max_length=12)
    saddle: StationaryPoint | None = None
    temperature_kelvin: float = Field(default=298.15, ge=1, le=5000)
    pressure_pa: float = Field(default=101325, ge=1, le=1e8)
    qrrho_cutoff_cm1: float | None = Field(default=None, ge=1, le=500)
    electrons_consumed: int = Field(default=0, strict=True, ge=-24, le=24)
    absolute_reference_v: float | None = Field(default=None, ge=-100, le=100)

    @model_validator(mode="after")
    def consistent(self):
        coeffs = [t.coefficient for t in self.terms]
        if not min(coeffs) < 0 < max(coeffs) or 0 in coeffs:
            raise ValueError("반응물은 음수, 생성물은 양수의 정수 계수로 지정하세요.")
        if len({t.job_id for t in self.terms}) != len(self.terms):
            raise ValueError("같은 작업은 한 줄에만 넣고 계수로 분자 수를 지정하세요.")
        if self.saddle and (self.electrons_consumed or sum(-c for c in coeffs if c < 0) > 2):
            raise ValueError("전이상태 속도는 전자 이동이 없는 단분자·이분자 반응에서 지원합니다.")
        if bool(self.electrons_consumed) != (self.absolute_reference_v is not None):
            raise ValueError(
                "산화·환원 반쪽 반응에는 이동 전자 수와 기준 전극의 절대 전위를 함께 지정하세요."
            )
        pairs = [t.solution_job_id is not None for t in self.terms]
        if self.saddle:
            pairs.append(self.saddle.solution_job_id is not None)
        if any(pairs) and not all(pairs):
            raise ValueError("용액 계산은 모든 종과 전이상태에 각각 용액 단일점이 필요합니다.")
        return self


def _finite(value, description):
    if not isinstance(value, (float, int)) or isinstance(value, bool) or not math.isfinite(value):
        raise ValueError(f"{description} 값을 확인할 수 없습니다.")
    return float(value)


def _checked_exponential(log_value):
    if not math.isfinite(log_value):
        raise ValueError("유한한 로그값을 계산할 수 없습니다.")
    try:
        return math.exp(log_value) or None
    except OverflowError:
        return None


def _source(store, job_id, tasks, common, bases):
    job = store.get(str(job_id))
    spec, result = job["spec"], job["result"] or {}
    if (
        job["status"] != "succeeded"
        or not result.get("converged")
        or not result.get("scf_converged")
        or spec["task"] not in tasks
        or spec["domain"] != "molecule"
        or spec["method"] not in {"HF", "DFT"}
        or spec.get("ecp")
        or spec.get("dispersion")
        or result.get("task") != spec["task"]
        or result.get("method") != spec["method"]
        or bool(spec.get("solvent")) != ("single_point" in tasks)
    ):
        raise ValueError(
            "수렴한 기체상 진동수·전이상태 또는 ddCOSMO 단일점 작업을 선택하세요. ECP·분산은 제외합니다."
        )
    atoms = result.get("atoms") or []
    if not atoms or [a["symbol"] for a in atoms] != [a["symbol"] for a in spec["atoms"]]:
        raise ValueError("계산 결과의 원자 목록을 검증할 수 없습니다.")
    if spec["task"] != "transition_state" and not _geometry_matches(spec["atoms"], atoms):
        raise ValueError("고정 구조와 계산 결과의 좌표가 다릅니다.")
    expected = sum(atomic_numbers[a["symbol"]] for a in atoms) - spec["charge"]
    if result.get("electron_count") != expected:
        raise ValueError("전자 수가 원자와 전하에 맞지 않습니다.")
    _finite(result.get("energy_hartree"), "전자 에너지")
    provenance = result.get("provenance") or {}
    sources = (result.get("run_environment") or {}).get("source_sha256", {})
    software = [
        (result.get("engine") or {}).get("version"),
        provenance.get("basis_provider_version"),
        provenance.get("libxc_version"),
        *(
            sources.get(f"engines/{module}.py")
            for module in ("properties", "thermochemistry", "molecular", "molecular_corrections")
        ),
    ]
    if not all(software):
        raise ValueError("열화학과 전자구조 계산 버전이 기록된 새 작업이 필요합니다.")
    model = {"method": spec["method"], "conv_tol": spec["conv_tol"], "software": software}
    if spec["method"] == "DFT":
        model.update(functional=spec["functional"].upper(), grid_level=spec["grid_level"])
    if common and common != model:
        raise ValueError("계산 방법·함수형·적분 격자·수렴 기준 또는 계산 엔진 버전이 다릅니다.")
    common.update(model)

    path = store.job_dir(str(job_id)) / "basis.json"
    if not path.is_file() or path.is_symlink():
        raise ValueError("계산에 사용한 기저 정의 파일이 필요합니다.")
    basis = json.loads(path.read_text(encoding="utf-8")).get("resolved_pyscf_basis") or {}
    for symbol in {a["symbol"] for a in atoms}:
        definition = basis.get(symbol)
        if not definition or bases.setdefault(symbol, definition) != definition:
            raise ValueError(f"{symbol}의 실제 기저함수 정의가 없거나 서로 다릅니다.")
    return spec, result, basis


def _stationary_gibbs(spec, result, basis, request, saddle):
    from pyscf import gto

    from .engines.properties import STATIONARITY_THRESHOLD
    from .engines.thermochemistry import isotopologue, thermal_state

    state = result.get("reaction" if saddle else "vibrations") or {}
    frequencies = [_finite(f, "진동수") for f in state.get("frequencies_cm1", [])]
    if (
        not state.get("stationary")
        or state.get("spin_contaminated") is not False
        or _finite(state.get("gradient_max_hartree_per_bohr"), "최대 기울기") > STATIONARITY_THRESHOLD
        or 0 in frequencies
        or sum(f < 0 for f in frequencies) != int(saddle)
        or (saddle and not state.get("first_order_saddle"))
        or (not saddle and not state.get("thermochemistry"))
    ):
        raise ValueError("정지점과 스핀을 검증한 최소점, 또는 허수 모드가 하나인 전이상태가 필요합니다.")
    if spec["method"] == "DFT" and not (result["provenance"] if saddle else state).get(
        "gradient_xc_grid_response"
    ):
        raise ValueError("DFT 격자 응답을 반영한 정지점 검사가 필요합니다.")
    rotor = state.get("rotor_type")
    if rotor not in {"linear", "nonlinear"} or len(frequencies) != 3 * len(result["atoms"]) - (
        5 if rotor == "linear" else 6
    ):
        raise ValueError("분자의 선형성 또는 진동 모드 수를 확인하세요.")
    mol = gto.M(
        atom=[(a["symbol"], a["position"]) for a in result["atoms"]],
        unit="Angstrom",
        basis=basis,
        charge=spec["charge"],
        spin=spec["spin"],
        verbose=0,
    )
    if spec.get("isotope_mass_numbers"):
        if state.get("isotope_mass_numbers") != spec["isotope_mass_numbers"]:
            raise ValueError("동위원소 질량 정보가 일치하지 않습니다.")
        mol = isotopologue(mol, spec["isotope_mass_numbers"])
    with _thermal_lock:
        return thermal_state(
            mol,
            result["energy_hartree"],
            [f for f in frequencies if f > 0],
            request.temperature_kelvin,
            request.pressure_pa,
            request.qrrho_cutoff_cm1,
        )


def _term(store, ref, request, common, bases, solvent, warnings):
    saddle = not isinstance(ref, Term)
    spec, result, basis = _source(
        store,
        ref.job_id,
        {"transition_state", "irc"} if saddle else {"frequencies"},
        common,
        bases,
    )
    gas = _stationary_gibbs(spec, result, basis, request, saddle)
    frequencies = result["reaction" if saddle else "vibrations"]["frequencies_cm1"]
    if any(0 < value < 100 for value in frequencies):
        warnings.add("100 cm⁻¹ 미만인 모드가 있습니다. 준조화 보정에 대한 민감성을 확인하세요.")
    electronic = result["energy_hartree"]
    transfer = standard = 0.0
    if ref.solution_job_id:
        paired, corrected, _ = _source(store, ref.solution_job_id, {"single_point"}, common, bases)
        if not _geometry_matches(result["atoms"], corrected["atoms"]) or any(
            spec[k] != paired[k] for k in ("charge", "spin", "restricted")
        ):
            raise ValueError("기체상 정지점과 용액 단일점은 원자 순서·좌표·전하·스핀 조건이 같아야 합니다.")
        solvation = corrected.get("solvation") or {}
        if (
            solvation.get("model") != "ddCOSMO"
            or not solvation.get("equilibrium_solvation")
            or solvation.get("solvent") != paired["solvent"]
            or _finite(solvation.get("dielectric_constant"), "유전율") <= 1
        ):
            raise ValueError("평형 ddCOSMO 계산 결과와 용매를 확인하세요.")
        definition = {
            key: solvation.get(key)
            for key in (
                "solvent",
                "dielectric_constant",
                "angular_grid_lebedev_order",
                "maximum_spherical_harmonic_degree",
                "regularization_eta",
                "cavity_radii",
            )
        }
        if solvent and solvent != definition:
            raise ValueError("모든 종의 용매와 ddCOSMO 조건이 같아야 합니다.")
        solvent.update(definition)
        # Self-consistent electronic + continuum difference includes density relaxation.
        transfer = (corrected["energy_hartree"] - electronic) * HARTREE_KJ_MOL
        rt = R * request.temperature_kelvin
        standard = rt / 1000 * math.log(1000 * rt / request.pressure_pa)
    atoms = result["atoms"]
    isotopes = spec.get("isotope_mass_numbers") or [0] * len(atoms)
    composition = Counter(
        f"{atom['symbol']}-{n}" if n else atom["symbol"] for atom, n in zip(atoms, isotopes, strict=True)
    )
    return {
        "job_id": str(ref.job_id),
        "name": spec["name"],
        "coefficient": 0 if saddle else ref.coefficient,
        "composition": dict(composition),
        "charge": spec["charge"],
        "spin": spec["spin"],
        "energy_hartree": electronic,
        "gas_gibbs_hartree": gas["gibbs_energy_hartree"],
        "rotational_symmetry_number": gas["rotational_symmetry_number"],
        "gas_enthalpy_hartree": gas["enthalpy_hartree"],
        "ddcosmo_difference_kj_mol": transfer,
        "standard_state_shift_kj_mol": standard,
        "gibbs_kj_mol": gas["gibbs_energy_hartree"] * HARTREE_KJ_MOL + transfer + standard,
    }


def _total(rows, key):
    return math.fsum(row[key] * abs(row["coefficient"]) for row in rows)


def _composition(rows):
    atoms = Counter()
    for row in rows:
        for symbol, count in row["composition"].items():
            atoms[symbol] += abs(row["coefficient"]) * count
    return atoms


def _spins(rows):
    values = {0}
    for row in rows:
        spin = row["spin"]
        for _ in range(abs(row["coefficient"])):
            values = {s for v in values for s in range(abs(v - spin), v + spin + 1, 2)}
    return values


def _rate(activation, temperature, concentration, order):
    log_k = (
        math.log(k * temperature / h)
        - activation * 1000 / (R * temperature)
        - (order - 1) * math.log(concentration)
    )
    return {
        "activation_gibbs_kj_mol": activation,
        "order": order,
        "log_rate": log_k,
        "rate": _checked_exponential(log_k),
        "unit": "s⁻¹" if order == 1 else "L mol⁻¹ s⁻¹",
    }


def balance(store, request: BalanceRequest):
    common, bases, solvent, warnings = {}, {}, {}, set()
    rows = [_term(store, term, request, common, bases, solvent, warnings) for term in request.terms]
    reactants = [term for term in rows if term["coefficient"] < 0]
    products = [term for term in rows if term["coefficient"] > 0]
    if _composition(reactants) != _composition(products):
        raise ValueError("반응물과 생성물의 원자 수 또는 동위원소 조성이 다릅니다.")
    n = request.electrons_consumed
    if _total(reactants, "charge") - n != _total(products, "charge"):
        raise ValueError(
            "전자 이동을 포함한 전하가 보존되지 않습니다. 전자를 받으면 양수, 잃으면 음수를 입력하세요."
        )
    temperature = request.temperature_kelvin
    concentration = 1.0 if solvent else request.pressure_pa / (1000 * R * temperature)
    delta = _total(products, "gibbs_kj_mol") - _total(reactants, "gibbs_kj_mol")
    response = {
        "inputs": request.model_dump(mode="json"),
        "terms": rows,
        "model": common,
        "standard_concentration_mol_l": concentration,
        "solvent": solvent or None,
        "delta_g_kj_mol": delta,
        "gas_delta_h_kj_mol": (
            _total(products, "gas_enthalpy_hartree") - _total(reactants, "gas_enthalpy_hartree")
        )
        * HARTREE_KJ_MOL,
        "standard_shift_kj_mol": (
            _total(products, "standard_state_shift_kj_mol") - _total(reactants, "standard_state_shift_kj_mol")
        ),
    }
    if solvent:
        warnings.add(
            "기체 열화학에 같은 좌표의 ddCOSMO 총에너지 차이와 1 M 보정을 적용했습니다. 용매 구조 이완·비정전기 항은 빠집니다."
        )
    if n:
        absolute = -delta * 1000 / (n * FARADAY)
        response.update(
            absolute_reduction_potential_v=absolute,
            reduction_potential_v=absolute - request.absolute_reference_v,
        )
        warnings.add(
            "진공의 정지 전자 에너지를 0으로 둔 반쪽 반응입니다. ΔG에는 전극의 전자 화학 퍼텐셜이 포함되지 않습니다."
        )
        if not solvent:
            warnings.add(
                "기체상 이온화·전자 부착의 전위 환산값입니다. 용액 전극 전위와 직접 비교하지 마세요."
            )
    else:
        log_k = -delta * 1000 / (R * temperature)
        response.update(log_equilibrium_constant=log_k, equilibrium_constant=_checked_exponential(log_k))
        if not _spins(reactants).intersection(_spins(products)):
            warnings.add("반응 전후의 총 스핀이 달라 스핀 전환이 필요합니다.")
    if request.saddle:
        ts = _term(store, request.saddle, request, common, bases, solvent, warnings)
        if (
            ts["composition"] != _composition(reactants)
            or ts["charge"] != _total(reactants, "charge")
            or ts["spin"] not in _spins(reactants).intersection(_spins(products))
        ):
            raise ValueError("전이상태의 원자 조성·전하·스핀을 반응식과 맞추세요.")
        activation = ts["gibbs_kj_mol"] - _total(reactants, "gibbs_kj_mol")
        order = sum(-term["coefficient"] for term in reactants)
        response.update(saddle=ts, eyring=_rate(activation, temperature, concentration, order))
        warnings.add(
            "이상적인 단일 경로 Eyring 근사입니다. 반응 연결성은 IRC로 확인하세요. 터널링·재교차·확산 제한은 반영하지 않습니다."
        )
        if activation <= 0:
            warnings.add(
                "표준 활성화 자유 에너지가 0 이하입니다. 속도 해석 전에 반응 경로와 기준 상태를 확인하세요."
            )
    response["basis_sha256"] = {
        symbol: hashlib.sha256(json.dumps(value).encode()).hexdigest() for symbol, value in bases.items()
    }
    response["warnings"] = sorted(warnings)
    return response


@router.post("")
def compute_balance(body: BalanceRequest, request: Request):
    try:
        return balance(request.app.state.store, body)
    except (ValueError, RuntimeError, ArithmeticError) as exc:
        raise HTTPException(422, str(exc)) from exc
