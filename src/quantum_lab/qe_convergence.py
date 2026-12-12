"""One-variable plane-wave discretization series on the durable local queue."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import math
from typing import Literal
from uuid import UUID

import numpy as np
from ase.units import Hartree
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .engines.espresso import availability
from .models import QE_DEFAULT_ECUTRHO_RY, QE_DEFAULT_ECUTWFC_RY, JobSpec
from .storage import TERMINAL, ExperimentConflict, dumps

QE_CONVERGENCE_TEMPLATE_ID = "qe_convergence_v1"
Mesh = tuple[int, int, int]
Variable = Literal["kmesh", "ecutwfc", "ecutrho"]
VARIABLE_FIELD = {"kmesh": "kmesh", "ecutwfc": "qe_ecutwfc_ry", "ecutrho": "qe_ecutrho_ry"}
STRUCTURE_ATOL_ANGSTROM = 5e-7
router = APIRouter(prefix="/qe-convergence", tags=["plane-wave convergence"])


class CreateSeries(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    request_id: UUID
    base_spec: JobSpec
    variable: Variable
    values: list[Mesh] | list[float] = Field(min_length=2, max_length=5)
    criterion_mev_atom: float = Field(default=1, ge=0.001, le=100)

    @model_validator(mode="after")
    def check_series(self):
        spec = self.base_spec
        if spec.crystal_engine != "espresso" or spec.domain != "crystal" or spec.task != "single_point":
            raise ValueError("평면파 수렴 비교에는 Quantum ESPRESSO 결정 단일점 입력이 필요합니다.")
        if spec.qe_relativistic:
            raise ValueError("평면파 수렴 비교에는 DFT+U와 스핀·궤도 보정이 없는 입력을 사용하세요.")
        if spec.qe_starting_magnetizations is not None:
            raise ValueError("현재 수렴 비교는 비분극 단일점을 지원합니다. 자성 해는 원자당 자기모멘트와 에너지를 함께 비교하세요.")
        if self.variable == "kmesh":
            if any(not isinstance(value, tuple) for value in self.values):
                raise ValueError("각 k점 격자에 세 축의 정수를 입력하세요.")
            for first, second in zip(self.values, self.values[1:]):
                if first == second or any(a > b for a, b in zip(first, second, strict=True)):
                    raise ValueError("다음 k점 격자는 모든 축을 유지하거나 늘리고, 한 축 이상을 늘려야 합니다.")
        elif any(isinstance(value, tuple) for value in self.values):
            raise ValueError("컷오프를 Ry 단위 숫자로 입력하세요.")
        elif any(first >= second for first, second in zip(self.values, self.values[1:])):
            raise ValueError("컷오프 값은 작은 순서로 입력하고 중복을 제거하세요.")
        return self


def _condition(definition: dict, value: list[int] | float, ordinal: int) -> dict:
    base = definition["base_spec"]
    return {
        **base,
        "name": f'{base["name"][:100]} · 수렴 {ordinal}',
        VARIABLE_FIELD[definition["variable"]]: value,
    }


def _prepare(body: CreateSeries) -> tuple[dict, list[dict]]:
    base = body.base_spec.model_dump(mode="json")
    base["qe_ecutwfc_ry"] = body.base_spec.qe_ecutwfc_ry or QE_DEFAULT_ECUTWFC_RY
    base["qe_ecutrho_ry"] = body.base_spec.qe_ecutrho_ry or QE_DEFAULT_ECUTRHO_RY
    structure = json.dumps({"atoms": base["atoms"], "lattice": base["lattice"]}, sort_keys=True, separators=(",", ":"))
    definition = {
        "schema_version": 1,
        "base_spec": base,
        "structure_sha256": hashlib.sha256(structure.encode()).hexdigest(),
        "variable": body.variable,
        "values": body.model_dump(mode="json")["values"],
        "criterion_mev_atom": body.criterion_mev_atom,
    }
    specs = [
        JobSpec.model_validate(_condition(definition, value, ordinal)).model_dump(mode="json")
        for ordinal, value in enumerate(definition["values"], 1)
    ]
    return definition, specs


def _sha256(value) -> bool:
    return isinstance(value, str) and len(value) == 64 and all(char in "0123456789abcdef" for char in value)


def _energy(result: dict) -> float | None:
    value = result.get("energy_hartree")
    return value if type(value) in {float, int} and math.isfinite(value) else None


def _matches_structure(result: dict, spec: dict) -> bool:
    input_cell = np.asarray(spec["lattice"])
    try:
        output_cell = np.asarray(result["lattice"], dtype=float)
        output_atoms = result["atoms"]
        if output_cell.shape != (3, 3) or not np.allclose(
            output_cell, input_cell, rtol=0, atol=STRUCTURE_ATOL_ANGSTROM,
        ):
            return False
        if [atom["symbol"] for atom in output_atoms] != [atom["symbol"] for atom in spec["atoms"]]:
            return False
        output_positions = np.asarray([atom["position"] for atom in output_atoms], dtype=float)
        if output_positions.shape != (len(output_atoms), 3) or not np.isfinite(output_positions).all():
            return False
    except (KeyError, TypeError, ValueError):
        return False
    input_positions = np.asarray([atom["position"] for atom in spec["atoms"]])
    fractional = np.linalg.solve(input_cell.T, (output_positions - input_positions).T).T
    displacement = (fractional - np.rint(fractional)) @ input_cell
    return bool(np.all(np.linalg.norm(displacement, axis=1) <= STRUCTURE_ATOL_ANGSTROM))


def _execution_identity(job: dict, spec: dict) -> tuple[dict | None, str | None]:
    if job["status"] in {"queued", "running"}:
        return None, None
    result = job["result"] or {}
    if job["status"] != "succeeded":
        return None, "완료 및 SCF 수렴이 확인된 작업의 에너지만 차이 계산에 사용합니다."
    if _energy(result) is None or result.get("scf_converged") is not True or result.get("converged") is not True:
        return None, "유한한 총에너지 또는 SCF 수렴을 확인하지 못했습니다."
    if result.get("method") != "DFT" or result.get("task") != "single_point":
        return None, "PWscf 결과가 DFT 단일점 계산인지 확인하지 못했습니다."
    if job["spec"] != spec:
        return None, "이 작업의 입력이 비교에 저장된 조건과 다릅니다."
    if not _matches_structure(result, spec):
        return None, "PWscf가 반환한 격자 또는 원자 좌표가 비교의 고정 구조와 다릅니다."
    provenance = result.get("provenance") or {}
    engine = result.get("engine") or {}
    executable = provenance.get("executable_sha256")
    pseudos = provenance.get("pseudopotentials")
    if (
        engine.get("name") != "Quantum ESPRESSO PWscf" or not engine.get("version") or not _sha256(executable)
        or not isinstance(pseudos, dict) or pseudos.keys() != {atom["symbol"] for atom in spec["atoms"]}
        or any(not isinstance(pseudo, dict) or not _sha256(pseudo.get("sha256")) for pseudo in pseudos.values())
    ):
        return None, "PWscf 또는 원소별 UPF의 실행 이력을 확인하지 못했습니다."
    expected = {
        "functional": "PBE", "basis": "plane waves", "kmesh": spec["kmesh"], "kpoint_offset": [0, 0, 0],
        "ecutwfc_ry": spec["qe_ecutwfc_ry"], "ecutrho_ry": spec["qe_ecutrho_ry"],
        "conv_thr_ry": 2 * spec["conv_tol"], "electron_maxstep": spec["max_cycle"],
        "occupations": "fixed" if spec.get("qe_smearing_ev") is None else "gaussian smearing",
        "smearing_ev": spec.get("qe_smearing_ev"), "boundary": "3D periodic supercell",
    }
    if any(provenance.get(key) != value for key, value in expected.items()):
        return None, "PWscf가 기록한 계산 조건이 비교의 입력 조건과 다릅니다."
    return {"engine": engine, "executable_sha256": executable, "pseudopotentials": pseudos}, None


def summarize(record: dict, jobs: list[dict]) -> dict:
    definition = record["definition"]
    threshold = definition["criterion_mev_atom"]
    atom_count = len(definition["base_spec"]["atoms"])
    identity = None
    rows = []
    for ordinal, (value, job) in enumerate(zip(definition["values"], jobs, strict=True), 1):
        spec = _condition(definition, value, ordinal)
        execution, note = _execution_identity(job, spec)
        if execution is not None and identity is None:
            identity = execution
        compatible = execution is not None and execution == identity
        if execution is not None and not compatible:
            note = "이 작업의 PWscf 버전·실행 파일 또는 UPF가 같은 비교의 이전 작업과 다릅니다."
        result = job["result"] or {}
        energy = _energy(result)
        previous = rows[-1] if rows else None
        delta = (
            (energy - previous["energy_hartree"]) * Hartree * 1000 / atom_count
            if compatible and previous is not None and previous["comparable"] else None
        )
        rows.append({
            "job_id": job["id"], "ordinal": ordinal, "value": value, "status": job["status"], "error": job["error"],
            "energy_hartree": energy, "delta_previous_mev_atom": delta, "comparable": compatible,
            "within_criterion": abs(delta) <= threshold if delta is not None else None,
            "comparison_note": note, "spec": job["spec"], "engine": result.get("engine"),
            "provenance": result.get("provenance"),
        })
    active = any(row["status"] not in TERMINAL for row in rows)
    complete = all(row["comparable"] for row in rows)
    return {
        "id": record["id"], "name": record["name"], "created_at": record["created_at"], "active": active,
        "variable": definition["variable"], "base_spec": definition["base_spec"], "atom_count": atom_count,
        "criterion_mev_atom": threshold, "structure_sha256": definition["structure_sha256"],
        "last_step_within_criterion": rows[-1]["within_criterion"] if complete else None,
        "rows": rows,
    }


def _series(request: Request, series_id: str) -> dict:
    record, jobs = request.app.state.store.experiment_bundle(series_id)
    if record["template_id"] != QE_CONVERGENCE_TEMPLATE_ID:
        raise HTTPException(404, "평면파 수렴 비교를 찾을 수 없습니다.")
    return summarize(record, jobs)


@router.get("")
def list_series(request: Request):
    store = request.app.state.store
    return [
        {key: record[key] for key in ("id", "name", "created_at")}
        for record in store.list_experiments(template_id=QE_CONVERGENCE_TEMPLATE_ID)
    ]


@router.post("", status_code=201)
def create_series(body: CreateSeries, request: Request):
    payload = {
        **body.model_dump(mode="json"),
        "name": body.base_spec.name,
        "template_id": QE_CONVERGENCE_TEMPLATE_ID,
        "prediction": "unsure",
    }
    store = request.app.state.store
    existing = store.find_experiment_request(payload["request_id"])
    if existing is not None:
        if existing["request_payload"] != payload:
            raise HTTPException(409, "같은 요청 ID에 다른 계산 조건을 사용할 수 없습니다.")
        return _series(request, existing["id"])
    health = availability()
    if not health["available"]:
        raise HTTPException(503, health["reason"])
    try:
        definition, specs = _prepare(body)
        record = request.app.state.manager.submit_experiment(payload, specs, definition=definition)
    except ExperimentConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _series(request, record["id"])


@router.get("/{series_id}")
def get_series(series_id: str, request: Request):
    return _series(request, series_id)


@router.post("/{series_id}/cancel")
def cancel_series(series_id: str, request: Request):
    _series(request, series_id)
    request.app.state.manager.cancel_experiment(series_id)
    return _series(request, series_id)


@router.get("/{series_id}/export")
def export_series(series_id: str, request: Request):
    series = _series(request, series_id)
    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "schema_version", "series_id", "job_id", "ordinal", "status", "variable", "value_json", "atom_count",
        "energy_hartree", "delta_previous_mev_atom", "criterion_mev_atom", "within_criterion", "comparable",
        "comparison_note", "structure_sha256", "input_spec_json", "engine_json", "provenance_json",
    ])
    for row in series["rows"]:
        writer.writerow([
            1, series_id, row["job_id"], row["ordinal"], row["status"], series["variable"], dumps(row["value"]),
            series["atom_count"], row["energy_hartree"], row["delta_previous_mev_atom"], series["criterion_mev_atom"],
            row["within_criterion"], row["comparable"], row["comparison_note"], series["structure_sha256"],
            dumps(row["spec"]), dumps(row["engine"]), dumps(row["provenance"]),
        ])
    return Response(output.getvalue(), media_type="text/csv", headers={
        "Content-Disposition": f'attachment; filename="qe-convergence-{series_id}.csv"',
    })
