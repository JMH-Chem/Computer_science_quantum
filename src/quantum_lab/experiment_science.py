"""Frozen controlled experiments and conservative, data-derived interpretation.

Only final converged worker results are compared. An energy difference is not
an accuracy certificate, and no failed sample is replaced or interpolated.
"""
from __future__ import annotations

import math
from copy import deepcopy

import numpy as np
from scipy.constants import Avogadro, physical_constants

from .examples import DIAMOND_GUIDANCE, examples
from .models import JobSpec
from .storage import TERMINAL

TEMPLATE_ID = "water_basis_v1"
BASES = ("sto-3g", "def2-svp", "def2-tzvp")
INTERPRETATION_VERSION = "4"
WATER_ANGLES = (90, 95, 100, 104.5, 110, 120, 150, 180)
WATER_BOND_ANGSTROM = 0.9572
EH_KJ_MOL = physical_constants["Hartree energy"][0] * Avogadro / 1000
DIPOLE_PREDICTIONS = {"dipole_pbe": "PBE", "dipole_pbe0": "PBE0", "dipole_b3lyp": "B3LYP"}
PROVENANCE_KEYS = ("basis_provider", "basis_provider_version", "libxc_version", "numpy_version")


def _configs() -> list[dict]:
    """Definitions are versioned; complete inputs and wording are frozen at creation."""
    return [
        dict(id=TEMPLATE_ID, example="water", variable="basis", variable_label="기저 함수 집합",
             values=list(BASES), labels=list(BASES), title="물의 기저를 바꾸면 무엇이 달라질까?",
             question="물 분자의 기저를 STO-3G → def2-SVP → def2-TZVP로 바꾸면 전체 에너지는 어떻게 변할까요?",
             description="같은 물 분자를 PBE로 세 번 계산합니다. 에너지를 예측한 뒤 계산 시간과 메모리 사용량도 비교하세요.",
             limit="STO-3G는 최소 기저이며 def2 계열과 체계적으로 중첩된 한 계열이 아닙니다. 수치 DFT 적분에서 에너지가 항상 단조롭게 낮아진다고 보장할 수 없습니다.",
             next="각 계산을 열어 SCF 이력과 밀도를 확인하세요. 다음에는 같은 기저를 고정하고 적분 격자를 바꾸어 관심 물성의 수렴을 따로 확인할 수 있습니다."),
        dict(id="water_grid_v1", example="water", variable="grid_level", variable_label="DFT 적분 격자 수준",
             values=[1, 3, 5], labels=["Level 1", "Level 3", "Level 5"],
             title="물의 적분 격자를 촘촘하게 하면?", question="적분 격자를 Level 1 → 3 → 5로 바꾸면 물 분자의 전체 에너지는 어떻게 변할까요?",
             description="PBE/def2-SVP 물 분자의 수치 적분 격자만 1, 3, 5 수준으로 바꿉니다.",
             limit="DFT 적분 격자는 교환·상관 적분의 수치 정확도를 조절합니다. 격자 수준은 기저 함수 수가 아니며 에너지 변화가 반드시 단조롭지는 않습니다. 세 점만으로 모든 물성의 수렴을 인증하지 않습니다.",
             next="에너지뿐 아니라 관심 물성에 필요한 허용오차를 정하고, 더 큰 격자와 기저의 영향을 각각 검토하세요."),
        dict(id="water_functional_v1", example="water", variable="functional", variable_label="교환·상관 함수형",
             values=["PBE", "PBE0", "B3LYP"], labels=["PBE", "PBE0", "B3LYP"],
             title="함수형이 다르면 무엇이 달라질까?", question="같은 물 분자의 쌍극자 크기를 가장 크게 계산하는 함수형은 무엇일까요?",
             description="같은 물 구조, def2-SVP, 적분 격자 3에서 PBE·PBE0·B3LYP를 비교합니다.",
             limit="서로 다른 함수형은 서로 다른 에너지 근사입니다. 전체 에너지가 더 낮다는 이유로 더 정확하거나 우수한 함수형이라고 순위를 매길 수 없습니다. 관심 물성을 실험 또는 적절한 기준 계산과 비교해야 합니다.",
             next="함수형마다 dipole과 궤도 간격도 비교하고, 비교할 물리량과 신뢰할 기준값을 먼저 정하세요."),
        dict(id="hydrogen_dissociation_v1", example="h2", variable="bond_distance", variable_label="H–H 거리 / Å",
             values=[0.5, 0.74, 1.0, 1.5, 2.0], labels=["0.50 Å", "0.74 Å", "1.00 Å", "1.50 Å", "2.00 Å"],
             title="수소 분자의 결합을 늘려 보면?", question="H–H 거리를 늘리면 전체 에너지는 어떻게 달라질까요?",
             description="RHF/STO-3G를 고정하고 H–H 거리 5개에서 독립적인 단일점 계산을 실행합니다.",
             limit="이 곡선은 정해진 거리에서 계산한 점들의 연결이며 실제 시간 운동이나 구조 최적화가 아닙니다. 멀리 떨어진 H₂는 다중참조 성격이 커져 제한 HF의 해리 극한이 잘못될 수 있습니다.",
             next="최저 에너지 표본이 정확한 평형 결합 길이는 아닙니다. 최소점 주변을 더 촘촘히 계산하거나 구조 최적화와 상관 방법을 비교하세요."),
        dict(id="water_angle_v1", example="water", variable="bond_angle", variable_label="H–O–H 결합각 / °",
             values=list(WATER_ANGLES), labels=[f"{value}°" for value in WATER_ANGLES],
             title="물을 일자로 펴면 극성은 어떻게 변할까?", question="두 O–H 길이를 고정하고 각도를 펼 때 전체 에너지는 어떻게 변할까요?",
             description="두 O–H 길이를 {length:.4f} Å로 고정하고 RHF/STO-3G로 여덟 구조의 에너지와 쌍극자를 계산합니다. 설치판은 Basis Set Exchange 기저를 사용합니다. PySCF 내장 STO-3G에 맞춘 웹 계산과 끝자리가 다를 수 있습니다.",
             limit="180°는 대칭을 알아보기 위해 가정한 구조입니다. 결합 길이를 고정한 여덟 표본의 최저점만으로 실제 물의 평형각을 정할 수 없습니다.",
             next="104.5°와 180°의 쌍극자와 에너지를 따로 비교해 보세요. 각 계산의 물성·전하에서 부분 전하도 확인할 수 있습니다."),
        dict(id="diamond_kmesh_v1", example="diamond", variable="kmesh", variable_label="k점 격자",
             values=[[1, 1, 1], [2, 2, 2], [3, 3, 3]], labels=["Γ · 1×1×1", "2×2×2", "3×3×3"],
             title="결정의 k점을 늘리면?", question="Brillouin zone을 더 많은 k점으로 적분하면 단위격자 에너지는 어떻게 달라질까요?",
             description="다이아몬드 PBE/GTH-SZV/GTH-PBE, FFT 15³를 고정하고 k점 격자만 늘립니다.",
             limit="FFT 15³와 작은 기저는 빠른 학습용 설정입니다. k점 변화만으로 FFT 격자나 기저의 오차가 제거되지는 않습니다. 계산한 k점의 KS 간격은 광학 갭 또는 전체 Brillouin zone의 엄밀한 갭이 아닙니다.",
             next="원자당 에너지 차이를 확인한 뒤 FFT 격자와 기저를 각각 바꿔 수렴성을 검토하세요."),
        dict(id="diamond_mesh_v1", example="diamond", variable="mesh", variable_label="FFT 격자",
             values=[[15, 15, 15], [21, 21, 21], [27, 27, 27]], labels=["15×15×15", "21×21×21", "27×27×27"],
             title="결정의 FFT 격자를 바꾸면?", question="같은 Γ점과 기저에서 FFT 격자를 15³ → 21³ → 27³으로 늘리면 단위격자 에너지는 어떻게 변할까요?",
             description="다이아몬드 PBE/GTH-SZV/GTH-PBE, Γ점을 고정하고 FFT 격자만 바꿉니다.",
             limit="Gaussian 궤도 기저의 FFT 보조 격자 비교입니다. 평면파 궤도 기저의 cutoff 비교가 아니며, Γ점만 사용했기 때문에 k점 수렴을 주장할 수 없습니다.",
             next="같은 FFT 격자에서 k점과 기저를 각각 바꾸고, 관심 물성의 수렴 허용오차를 별도로 정하세요."),
        dict(id="water_correlation_v1", example="water", variable="method", variable_label="전자 구조 방법",
             values=["HF", "MP2", "CCSD"], labels=["HF", "MP2", "CCSD"],
             title="전자 상관을 포함하면?", question="같은 물 구조와 작은 기저에서 평균장과 상관 방법의 에너지는 어떻게 달라질까요?",
             description="물의 STO-3G 기저와 구조를 고정하고 RHF·MP2·CCSD 단일점 에너지를 비교합니다.",
             limit="STO-3G는 교육용 최소 기저입니다. MP2와 CCSD는 보편적인 변분 상한을 제공하지 않으며, 낮은 에너지가 정확도 순위는 아닙니다. 표시되는 궤도와 밀도는 상관 방법의 RHF 참조입니다.",
             next="참조 에너지와 상관 에너지를 구분하고, 더 큰 기저와 단일참조 근사의 적합성을 별도로 확인하세요."),
    ]


def _config(template_id: str) -> dict:
    for config in _configs():
        if config["id"] == template_id:
            return config
    raise ValueError("지원하지 않는 학습 실험입니다.")


def build_specs(template_id: str, name: str, *, oh_length_angstrom: float | None = None) -> list[dict]:
    config = _config(template_id)
    length = WATER_BOND_ANGSTROM
    if oh_length_angstrom is not None:
        if config["variable"] != "bond_angle":
            raise ValueError("O–H 길이는 물의 결합각 실험에만 지정할 수 있습니다.")
        if not 0.7 <= oh_length_angstrom <= 1.5 or round(oh_length_angstrom, 4) != oh_length_angstrom:
            raise ValueError("O–H 길이는 0.7000~1.5000 Å 범위에서 소수 넷째 자리까지 입력하세요.")
        length = oh_length_angstrom
    base = deepcopy(next(example["spec"] for example in examples() if example["id"] == config["example"]))
    base.update(grid_level=3, threads=1, conv_tol=1e-9, max_cycle=80, task="single_point")
    if config["variable"] in {"method", "bond_angle"}:
        base.update(basis="sto-3g", method="HF", restricted=True, spin=0)
    specs = []
    for value, label in zip(config["values"], config["labels"], strict=True):
        spec = deepcopy(base)
        if config["variable"] == "bond_distance":
            spec["atoms"][1]["position"] = [0, 0, value]
        elif config["variable"] == "bond_angle":
            # Match the browser's waterGeometry coordinates, including XYZ rounding.
            half = math.radians(value / 2)
            x = round(length * math.sin(half), 8)
            z = round(length * math.cos(half), 8)
            spec["atoms"] = [{"symbol": "O", "position": [0, 0, 0]},
                             {"symbol": "H", "position": [-x, 0, z]}, {"symbol": "H", "position": [x, 0, z]}]
        else:
            spec[config["variable"]] = deepcopy(value)
        spec["name"] = f"{name[:85]} · {label}"
        specs.append(JobSpec.model_validate(spec).model_dump(mode="json"))
    return specs


def prediction_options(template_id: str) -> list[dict]:
    variable = _config(template_id)["variable"]
    if variable == "functional":
        choices = list(DIPOLE_PREDICTIONS.items())
    else:
        # Numerical grids can also change direction. A lower sampled energy
        # at an intermediate grid is not evidence that the grid is optimal.
        choices = [("lower", "순서대로 낮아져요"), ("higher", "순서대로 높아져요"),
                   ("valley", "낮아졌다가 높아져요"), ("peak", "높아졌다가 낮아져요")]
    return [{"id": key, "label": label} for key, label in [*choices, ("unsure", "아직 모르겠어요")]]


def _presentation(config: dict, specs: list[dict]) -> dict:
    variable, domain = config["variable"], specs[0]["domain"]
    water = variable == "bond_angle"
    length = WATER_BOND_ANGSTROM
    if water:
        # Freeze the actual fixed parameter alongside the rounded coordinates.
        length = round(math.dist(specs[0]["atoms"][0]["position"], specs[0]["atoms"][1]["position"]), 4)
    fixed = {"basis": "구조·전하·스핀·PBE·수치 격자·SCF 기준",
             "grid_level": "구조·기저·PBE·SCF 기준", "functional": "구조·기저·적분 격자·SCF 기준",
             "bond_angle": f"두 O–H 길이 {length:.4f} Å·전하·스핀·RHF·기저·SCF 기준",
             "bond_distance": "원소·전하·스핀·RHF·기저·SCF 기준", "kmesh": "구조·PBE·기저·가상퍼텐셜·FFT 격자·SCF 기준",
             "mesh": "구조·PBE·기저·가상퍼텐셜·k점·SCF 기준", "method": "구조·STO-3G 기저·전하·스핀·수렴 기준"}[variable]
    return {
        "id": config["id"], "template_version": "1", "domain": domain,
        "title": config["title"], "question": config["question"],
        "description": config["description"].format(length=length) if water else config["description"],
        **({"oh_length_angstrom": length} if water else {}),
        "variable": variable, "variable_label": config["variable_label"],
        "values": deepcopy(config["values"]), "labels": config["labels"].copy(),
        "bases": [deepcopy(spec["basis"]) for spec in specs], "fixed_spec": deepcopy(specs[0]),
        "predictions": prediction_options(config["id"]),
        "lessons": [
            {"title": "01 · 예측하기", "body": config["question"] + " 예상은 계산값을 바꾸지 않습니다."},
            {"title": "02 · 한 가지 조건만 바꾸기", "body": f"{fixed}을 고정하고 {config['variable_label']}만 바꿉니다. 한 번에 한 작업씩 CPU에서 실행합니다."},
            {"title": "03 · 관찰하기", "body": "최종 에너지와 바로 이전 표본과의 부호 있는 ΔE, 계산 시간과 프로세스 최대 메모리를 확인하세요. 표의 계산을 열면 실제 수렴 이력을 볼 수 있습니다."},
            {"title": "04 · 해석하기", "body": config["limit"]},
        ],
        "units": {"coordinates": "angstrom", "energy": "hartree", "delta_energy": "hartree",
                  "energy_per_atom": "hartree/atom", "dipole": "debye", "angle": "degree", "elapsed_seconds": "s", "peak_memory_mb": "MiB"},
        "references": ["https://pyscf.org/user/pbc/scf.html"] if domain == "crystal" else
                      ["https://www.basissetexchange.org/", "https://pyscf.org/user/dft.html",
                       "https://pyscf.org/user/post_hf.html"],
        "limit": config["limit"], "next": config["next"],
    }


def templates(oh_length_angstrom: float | None = None) -> list[dict]:
    result = []
    for config in _configs():
        length = oh_length_angstrom if config["variable"] == "bond_angle" else None
        specs = build_specs(config["id"], config["title"], oh_length_angstrom=length)
        result.append(_presentation(config, specs))
    return result


def freeze_definition(template_id: str, specs: list[dict]) -> dict:
    """Called once inside experiment creation, before jobs become runnable."""
    config = _config(template_id)
    if len(specs) != len(config["values"]):
        raise ValueError("실험의 조건 수가 템플릿과 일치하지 않습니다.")
    return {**_presentation(config, specs), "expected_specs": deepcopy(specs)}


def _legacy_definition(record: dict) -> dict:
    """v0.2 records have only basis variations; never fill from current defaults."""
    specs = [{**deepcopy(record["base_spec"]), "basis": deepcopy(basis)} for basis in record["bases"]]
    config = _config(TEMPLATE_ID)
    config.update(values=deepcopy(record["bases"]), labels=[str(b) for b in record["bases"]])
    return {**_presentation(config, specs), "expected_specs": specs}


def _finite(value):
    if isinstance(value, bool) or not isinstance(value, (float, int)):
        return None
    return float(value) if math.isfinite(value) else None


def _positive(value, *, integer=False):
    number = _finite(value)
    if number is None or number < 0 or (integer and (number != int(number) or number == 0)):
        return None
    return int(number) if integer else number


def _input_without_name(spec: dict):
    return {key: value for key, value in spec.items() if key != "name"}


def _geometry_matches(reference: list, observed: list) -> bool:
    if len(reference) != len(observed) or not reference:
        return False
    if [a.get("symbol") for a in reference] != [a.get("symbol") for a in observed]:
        return False
    try:
        a = np.asarray([atom["position"] for atom in reference], dtype=float)
        b = np.asarray([atom["position"] for atom in observed], dtype=float)
        return a.shape == b.shape and bool(np.isfinite(b).all() and np.allclose(a, b, rtol=0, atol=1e-8))
    except (KeyError, TypeError, ValueError):
        return False


def _signature(result: dict) -> tuple | None:
    engine, provenance = result.get("engine") or {}, result.get("provenance") or {}
    values = (engine.get("name"), engine.get("version"), *(provenance.get(key) for key in PROVENANCE_KEYS))
    return values if all(isinstance(value, str) and value for value in values) else None


def _dipole_magnitude(result: dict):
    vector = result.get("dipole_debye")
    if isinstance(vector, list) and len(vector) == 3 and all(_finite(x) is not None for x in vector):
        return _finite(math.hypot(*vector))
    return None


def _turning_pattern(deltas: list[float]) -> str | None:
    # A single reversal is stronger evidence than a generic mixed sign.
    # Flat intervals, repeated reversals and monotone runs do not qualify.
    if not deltas or 0 in deltas:
        return None
    signs = [value > 0 for value in deltas]
    if sum(a != b for a, b in zip(signs, signs[1:])) == 1:
        return "peak" if signs[0] else "valley"
    return None


def summarize(experiment: dict, jobs: list[dict]) -> dict:
    """Report exactly the persisted ordered inputs; failed neighbors leave gaps."""
    record = {key: deepcopy(value) for key, value in experiment.items() if key != "request_payload"}
    definition = record.get("definition") or _legacy_definition(record)
    expected_specs = definition["expected_specs"]
    labels, values = definition["labels"], definition["values"]
    rows, signatures = [], set()
    for index, expected in enumerate(expected_specs):
        job = jobs[index] if index < len(jobs) else {}
        result, spec = job.get("result") or {}, job.get("spec") or {}
        status = job.get("status", "interrupted")
        reason = None
        energy = _finite(result.get("energy_hartree"))
        if status != "succeeded" or result.get("converged") is not True or result.get("scf_converged") is not True:
            reason = "요청한 방법과 최종 SCF 수렴을 확인한 계산만 비교합니다."
        elif energy is None:
            reason = "유한한 최종 에너지가 없습니다."
        elif _input_without_name(spec) != _input_without_name(expected):
            reason = "저장한 실험 조건 또는 표본 순서와 달라 비교에서 제외했습니다."
        elif (result.get("method") != spec.get("method") or result.get("task") != spec.get("task")
              or result.get("lattice") != spec.get("lattice")
              or not _geometry_matches(expected.get("atoms", []), result.get("atoms") or [])):
            reason = "결과의 구조·방법과 저장한 입력 조건이 일치하지 않습니다."
        elif _signature(result) is None:
            reason = "엔진·기저 제공자·라이브러리 버전 기록을 확인할 수 없습니다."
        if reason is None:
            signatures.add(_signature(result))
        count = len(expected["atoms"])
        dipole = _dipole_magnitude(result) if definition["variable"] in {
            "bond_angle", "functional", "basis", "grid_level"
        } else None
        rows.append({
            "ordinal": index, "job_id": job.get("id"), "basis": expected["basis"],
            "label": labels[index], "value": deepcopy(values[index]), "status": status,
            "comparable": reason is None, "energy_hartree": energy if reason is None else None,
            "delta_previous_hartree": None, "dipole_magnitude_debye": dipole if reason is None else None,
            "energy_per_atom_hartree": energy / count if reason is None and count else None,
            "delta_previous_per_atom_hartree": None,
            "basis_functions": _positive(result.get("basis_functions"), integer=True),
            "iteration_count": _positive(result.get("iteration_count"), integer=True),
            "elapsed_seconds": _positive(result.get("elapsed_seconds")),
            "peak_memory_mb": _positive(result.get("peak_memory_mb")),
            "error": job.get("error"), "comparison_note": reason,
        })

    if len(signatures) > 1:
        for row in rows:
            row.update(comparable=False, energy_hartree=None, energy_per_atom_hartree=None, dipole_magnitude_debye=None,
                       comparison_note="엔진 또는 라이브러리 버전이 서로 달라 직접 비교에서 제외했습니다.")
    for index, row in enumerate(rows):
        if index and row["comparable"] and rows[index - 1]["comparable"]:
            row["delta_previous_hartree"] = row["energy_hartree"] - rows[index - 1]["energy_hartree"]
            row["delta_previous_per_atom_hartree"] = row["energy_per_atom_hartree"] - rows[index - 1]["energy_per_atom_hartree"]

    if definition["variable"] == "bond_angle":
        reference = next(row for row in rows if row["value"] == 104.5)
        for row in rows:
            row.update(angle_degrees=row["value"],
                       oh_length_angstrom=definition.get("oh_length_angstrom", WATER_BOND_ANGSTROM),
                       basis_source="Basis Set Exchange",
                       delta_vs_104_5_kj_mol=(row["energy_hartree"] - reference["energy_hartree"]) * EH_KJ_MOL
                       if row["comparable"] and reference["comparable"] else None)
    total = len(expected_specs)
    completed = sum(row["status"] in TERMINAL for row in rows)
    successful = sum(row["status"] == "succeeded" for row in rows)
    valid = sum(row["comparable"] for row in rows)
    complete = completed == total
    comparable = valid == total and total > 0
    if complete:
        status = ("completed" if comparable else "cancelled" if record.get("cancel_requested")
                  else "completed_with_issues")
    else:
        status = "running" if completed or any(row["status"] == "running" for row in rows) else "queued"
    trend, total_change, turning, matches = None, None, None, None
    variable = definition["variable"]
    prediction = record.get("prediction")
    if comparable:
        deltas = [row["delta_previous_hartree"] for row in rows[1:]]
        trend = ("unchanged" if all(d == 0 for d in deltas)
                 else "decreased" if all(d <= 0 for d in deltas)
                 else "increased" if all(d >= 0 for d in deltas) else "mixed")
        total_change = rows[-1]["energy_hartree"] - rows[0]["energy_hartree"]
        if variable != "functional":
            turning = _turning_pattern(deltas)

    messages = []
    if comparable:
        trend_text = {"decreased": "순서대로 낮아졌습니다", "increased": "순서대로 높아졌습니다",
                      "mixed": "증가와 감소가 함께 나타났습니다", "unchanged": "동일하게 나타났습니다"}[trend]
        if variable == "functional":
            messages.append({"kind": "observation", "text": (
                "함수형은 표에 나열한 순서로 비교합니다. 전체 에너지로 함수형의 정확도 순위를 정할 수 없습니다.")})
            if all(row["dipole_magnitude_debye"] is not None for row in rows):
                ranked = sorted(rows, key=lambda row: row["dipole_magnitude_debye"], reverse=True)
                largest = ranked[0]
                if largest["dipole_magnitude_debye"] - ranked[1]["dipole_magnitude_debye"] > 1e-6:
                    messages.append({"kind": "observation", "text": (
                        f"쌍극자는 {largest['label']}에서 {largest['dipole_magnitude_debye']:.6f} D로 가장 큽니다. "
                        "어느 값이 실험에 가까운지는 별도 자료로 확인하세요.")})
                    if prediction in DIPOLE_PREDICTIONS:
                        matches = DIPOLE_PREDICTIONS[prediction] == largest["value"]
                else:
                    messages.append({"kind": "observation", "text": "가장 큰 두 쌍극자의 차이가 0.000001 D 이하여서 예측 판정을 보류합니다."})
            else:
                messages.append({"kind": "observation", "text": "쌍극자 기록이 부족해 예측 판정을 보류합니다."})
        else:
            if turning:
                trend_text = "낮아졌다가 높아졌습니다" if turning == "valley" else "높아졌다가 낮아졌습니다"
            messages.append({"kind": "observation", "text": f"이번 계산에서 {definition['variable_label']} 조건을 바꾸자 전체 에너지는 {trend_text}."})
        if total > 1:
            messages.append({"kind": "observation", "text": (
                f"{labels[-2]} → {labels[-1]}의 ΔE는 {rows[-1]['delta_previous_hartree']:+.9f} Eh입니다. "
                "이는 두 계산의 차이이며 정확한 값에 대한 오차가 아닙니다.")})
        if definition["domain"] == "crystal" and total > 1:
            per_atom = rows[-1]["delta_previous_per_atom_hartree"]
            ev = per_atom * physical_constants["Hartree energy in eV"][0]
            messages.append({"kind": "observation", "text": (
                f"같은 {len(expected_specs[0]['atoms'])}원자 셀에서 마지막 원자당 ΔE는 "
                f"{per_atom:+.9f} Eh/atom ({ev:+.5f} eV/atom)입니다. 전체 에너지 열은 단위격자 기준입니다.")})
            if record["template_id"] in {"diamond_kmesh_v1", "diamond_mesh_v1"}:
                messages.append({"kind": "observation", "text": DIAMOND_GUIDANCE + " 각 행의 자세히 → DOS·결정 물성에서 밴드 경로 계산을 준비할 수 있습니다."})
        if definition["variable"] == "bond_distance":
            lowest = min(rows, key=lambda row: row["energy_hartree"])
            messages.append({"kind": "observation", "text": f"계산한 표본 중 최저 에너지는 {lowest['label']}에서 나타났습니다. 표본 사이의 최소점이나 평형 결합 길이를 계산한 것은 아닙니다."})
        if variable == "bond_angle":
            lowest = min(rows, key=lambda row: row["energy_hartree"])
            messages.append({"kind": "observation", "text": (
                f"O–H 길이를 고정한 표본 중 에너지가 가장 낮은 각도는 {lowest['label']}입니다. "
                "실제 평형각을 구하려면 결합 길이도 함께 바꾸어 최적화해야 합니다.")})
            bent, straight = (next(row for row in rows if row["value"] == angle) for angle in (104.5, 180))
            if bent["dipole_magnitude_debye"] is not None and straight["dipole_magnitude_debye"] is not None:
                messages.append({"kind": "observation", "text": (
                    f"104.5°에서 180°로 펴면 쌍극자 크기는 {bent['dipole_magnitude_debye']:.4f} D에서 "
                    f"{straight['dipole_magnitude_debye']:.4f} D로 변합니다. 직선에서는 두 O–H 결합의 극성이 반대 방향으로 상쇄됩니다.")})
        if variable in {"grid_level", "kmesh", "mesh"} and turning:
            messages.append({"kind": "observation", "text": (
                "격자에 따라 에너지 변화의 방향이 바뀌었습니다. 가장 낮은 값이 나온 격자가 가장 정확하다는 뜻은 아닙니다. "
                "격자를 더 촘촘하게 하면서 관심 물성의 변화가 허용 범위 안에 드는지 확인하세요.")})
        if variable != "functional":
            if prediction in {"lower", "higher"}:
                matches = {"lower": "decreased", "higher": "increased"}[prediction] == trend
            elif prediction in {"valley", "peak"}:
                matches = prediction == turning
        if matches is not None:
            messages.append({"kind": "observation", "text": (
                "이번 관찰은 선택한 예상 방향과 일치합니다." if matches
                else "이번 관찰은 선택한 예상 방향과 일치하지 않습니다. 실제 결과를 기준으로 가정을 다시 살펴보세요.")})
    else:
        messages.append({"kind": "observation", "text": f"{total}개 중 비교 가능한 최종 결과는 {valid}개입니다. 대기·미수렴·취소·조건 불일치 값은 비교에서 제외합니다. 예측 판정은 보류합니다."})
    messages.extend([
        {"kind": "limit", "text": "SCF 수렴은 선택한 표현과 방법 안에서 수치 풀이가 수렴했다는 뜻입니다. 이 비교만으로 기저·격자·k점 수렴이나 실험값의 정확도를 인증하지 않습니다."},
        {"kind": "limit", "text": definition["limit"]},
        {"kind": "limit", "text": "시간과 최대 메모리는 이 컴퓨터에서 한 번 측정한 프로세스 값입니다. 엔진 준비 시간과 라이브러리 메모리를 포함하며 하드웨어에 따라 달라집니다."},
        {"kind": "next", "text": definition["next"]},
    ])
    record.update(
        definition=definition, domain=definition["domain"], variable=definition["variable"],
        variable_label=definition["variable_label"], labels=labels, values=values,
        status=status, completed_jobs=completed, successful_jobs=successful, total_jobs=total,
        active_job_id=next((row["job_id"] for row in rows if row["status"] == "running"), None),
        rows=rows, jobs=deepcopy(jobs),
        analysis={"valid_count": valid, "total_count": total, "complete": complete, "comparable": comparable,
                  "energy_trend": trend, "turning_pattern": turning, "prediction_matches": matches,
                  "last_step_delta_hartree": rows[-1]["delta_previous_hartree"] if rows else None,
                  "total_change_hartree": total_change, "messages": messages,
                  "interpretation_version": INTERPRETATION_VERSION},
    )
    return record
