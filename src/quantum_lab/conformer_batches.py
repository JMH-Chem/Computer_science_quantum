"""Run and rank the previewed fixed coordinates with one molecular model."""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, ConfigDict, Field, field_validator
from scipy.constants import Avogadro, calorie_th, physical_constants

from .experiment_science import _finite, _geometry_matches, _signature
from .experiments import export_json_bundle
from .models import JobSpec
from .sdf_conformers import sdf_records
from .storage import ExperimentConflict, dumps
from .structure_prepare import (
    StructurePreparationInput,
    StructurePreparationUnavailable,
    generated_sdf_records,
    prepare_structure,
)

TEMPLATE_ID = "conformer_batch_v1"
HARTREE_KCAL_MOL = physical_constants["Hartree energy"][0] * Avogadro / (calorie_th * 1000)
ACTIVE = {"queued", "running"}
MODEL_SOURCES = ("engines/molecular.py", "engines/molecular_corrections.py")
MODEL_PACKAGES = ("pyscf", "numpy", "scipy", "basis-set-exchange", "dftd3")

router = APIRouter(prefix="/conformer-batches", tags=["conformer-batches"])


class CreateConformerBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID
    name: str = Field(min_length=1, max_length=80)
    preparation: StructurePreparationInput
    preview_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    base_spec: JobSpec

    @field_validator("name")
    @classmethod
    def clean_name(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("컨포머 배치 이름을 입력하세요.")
        return value.strip()


class RetryConformerBatch(BaseModel):
    model_config = ConfigDict(extra="forbid")
    request_id: UUID


def _bundle(store, batch_id: str) -> tuple[dict, list[dict]]:
    record, jobs = store.experiment_bundle(batch_id)
    if record["template_id"] != TEMPLATE_ID:
        raise KeyError(batch_id)
    return record, jobs


def _repeat_request(store, payload: dict) -> dict | None:
    existing = store.find_experiment_request(payload["request_id"])
    if existing is not None and existing["request_payload"] != payload:
        raise ExperimentConflict("같은 요청 ID에 다른 배치 조건을 사용할 수 없습니다.")
    return existing


def _corrections_match(expected: dict, result: dict) -> bool:
    solvent = expected.get("solvent")
    solvation = result.get("solvation")
    if solvent is None:
        if solvation is not None:
            return False
    elif (not isinstance(solvation, dict) or solvation.get("model") != "ddCOSMO"
          or solvation.get("solvent") != solvent or solvation.get("equilibrium_solvation") is not True
          or (_finite(solvation.get("dielectric_constant")) or 0) <= 1
          or _finite(solvation.get("polarization_energy_hartree")) is None):
        return False
    dispersion = result.get("dispersion")
    if expected.get("dispersion") is None:
        return dispersion is None
    if (not isinstance(dispersion, dict) or dispersion.get("model") != "D3(BJ)"
            or dispersion.get("functional") != expected["functional"].upper() or dispersion.get("atm") is not False
            or not isinstance(dispersion.get("library_version"), str) or not dispersion["library_version"]):
        return False
    before = _finite(dispersion.get("energy_before_dispersion_hartree"))
    correction = _finite(dispersion.get("energy_hartree"))
    total = _finite(result.get("energy_hartree"))
    return (before is not None and correction is not None and total is not None
            and _finite(dispersion.get("total_energy_hartree")) == total and abs(before + correction - total) < 1e-9)


def _model_signature(result: dict) -> tuple | None:
    signature = _signature(result)
    environment = result.get("run_environment") or {}
    sources = environment.get("source_sha256") or {}
    packages = environment.get("packages") or {}
    if signature is None or not all(sources.get(source) for source in MODEL_SOURCES):
        return None
    return (
        *signature,
        (result.get("solvation") or {}).get("dielectric_constant"),
        (result.get("dispersion") or {}).get("library_version"),
        *(sources[source] for source in MODEL_SOURCES),
        *(packages.get(package) for package in MODEL_PACKAGES),
    )


def _unranked_reason(job: dict, expected: dict, result: dict) -> str | None:
    if job.get("status") in ACTIVE:
        return "계산 중입니다."
    if job.get("status") != "succeeded":
        return "계산이 완료되지 않았습니다."
    if result.get("converged") is not True or result.get("scf_converged") is not True:
        return "SCF 수렴을 확인할 수 없습니다."
    if _finite(result.get("energy_hartree")) is None:
        return "유한한 전자 에너지가 없습니다."
    if (job.get("spec") != expected or result.get("method") != expected["method"]
            or result.get("task") != expected["task"] or result.get("lattice") is not None
            or not _geometry_matches(expected["atoms"], result.get("atoms") or [])):
        return "결과의 모델이나 원자 좌표가 고정된 입력과 다릅니다."
    if not _corrections_match(expected, result):
        return "요청한 용매·분산 조건 또는 보정된 총에너지를 결과에서 확인할 수 없습니다."
    if _model_signature(result) is None:
        return "실행 엔진과 비교에 필요한 버전 기록을 확인할 수 없습니다."
    return None


def summarize_batch(record: dict, jobs: list[dict]) -> dict:
    definition = record["definition"]
    preview = definition["preview"]
    source = preview.get("source", "rdkit")
    rows, signatures = [], set()
    for index, (expected, candidate) in enumerate(
        zip(definition["expected_specs"], preview["conformers"], strict=True),
    ):
        job = jobs[index] if index < len(jobs) else {}
        result = job.get("result") or {}
        reason = _unranked_reason(job, expected, result)
        if reason is None:
            signatures.add(_model_signature(result))
        rows.append({
            "ordinal": index + 1,
            "job_id": job.get("id"),
            "source": source,
            "candidate_name": candidate.get("name"),
            "status": job.get("status", "interrupted"),
            "geometry_sha256": definition["geometry_sha256"][index],
            "force_field_energy_kcal_mol": candidate["energy_kcal_mol"],
            "energy_hartree": _finite(result.get("energy_hartree")),
            "relative_energy_kcal_mol": None,
            "rank": None,
            "comparison_note": reason,
            "error": job.get("error"),
        })
    eligible = [row for row in rows if row["comparison_note"] is None]
    if len(signatures) > 1:
        for row in eligible:
            row["comparison_note"] = "실행 엔진·라이브러리 버전 또는 용매 유전율이 서로 다릅니다."
        eligible = []
    if eligible:
        eligible.sort(key=lambda row: (row["energy_hartree"], row["ordinal"]))
        minimum = eligible[0]["energy_hartree"]
        for rank, row in enumerate(eligible, start=1):
            row["rank"] = rank
            row["relative_energy_kcal_mol"] = (row["energy_hartree"] - minimum) * HARTREE_KCAL_MOL
    return {
        "id": record["id"],
        "name": record["name"],
        "created_at": record["created_at"],
        "request_id": record["request_id"],
        "retry_of": definition.get("retry_of"),
        "source": source,
        "cancel_requested": record["cancel_requested"],
        "basis": record["base_spec"]["basis"],
        "method": record["base_spec"]["method"],
        "functional": record["base_spec"]["functional"],
        "smiles": preview["smiles"],
        "active": any(row["status"] in ACTIVE for row in rows),
        "ranked_count": len(eligible),
        "candidate_count": len(rows),
        "definition": definition,
        "jobs": jobs,
        "rows": rows,
    }


def _detail(request: Request, batch_id: str) -> dict:
    return summarize_batch(*_bundle(request.app.state.store, batch_id))


@router.get("")
def list_batches(request: Request):
    return [
        {key: value for key, value in summarize_batch(*_bundle(request.app.state.store, record["id"])).items()
         if key not in {"definition", "jobs", "rows"}}
        for record in request.app.state.store.list_experiments(template_id=TEMPLATE_ID)
    ]


@router.post("", status_code=201)
def create_batch(body: CreateConformerBatch, request: Request):
    payload = {**body.model_dump(mode="json"), "template_id": TEMPLATE_ID, "prediction": "unsure"}
    store = request.app.state.store
    try:
        existing = _repeat_request(store, payload)
        if existing is not None:
            return _detail(request, existing["id"])
        preview = prepare_structure(body.preparation)
        if preview["fingerprint"] != body.preview_fingerprint:
            raise HTTPException(409, "저장할 구조 입력이 미리보기와 다릅니다. 구조를 다시 준비하세요.")
        if len(preview["conformers"]) < 2:
            raise ValueError("구조 후보를 두 개 이상 준비하세요.")
        base_spec = payload["base_spec"]
        if (body.base_spec.domain != "molecule" or body.base_spec.task != "single_point"
                or body.base_spec.method not in {"HF", "DFT"}):
            raise ValueError("컨포머 배치는 분자 HF 또는 DFT 단일점을 지원합니다.")
        if (base_spec["atoms"] != preview["conformers"][0]["atoms"]
                or (body.base_spec.charge, body.base_spec.spin) != (preview["charge"], preview["spin"])):
            raise ValueError("배치 입력의 좌표·전하·스핀이 구조 미리보기와 다릅니다.")
        specs, geometry_sha256 = [], []
        for ordinal, candidate in enumerate(preview["conformers"], start=1):
            atoms = candidate["atoms"]
            suffix = f" · 후보 {ordinal}"
            title = (candidate.get("name") or "").strip() or body.name
            name = f"{title[:120 - len(suffix)]}{suffix}"
            specs.append({**base_spec, "name": name, "atoms": atoms})
            geometry_sha256.append(hashlib.sha256(dumps(atoms).encode()).hexdigest())
        definition = {
            "version": 1,
            "workflow": "fixed_geometry_single_point",
            "preparation": payload["preparation"],
            "preview": preview,
            "expected_specs": specs,
            "geometry_sha256": geometry_sha256,
        }
        record = request.app.state.manager.submit_experiment(payload, specs, definition=definition)
    except ExperimentConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    except StructurePreparationUnavailable as exc:
        raise HTTPException(503, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    return _detail(request, record["id"])


@router.get("/{batch_id}")
def get_batch(batch_id: str, request: Request):
    return _detail(request, batch_id)


@router.post("/{batch_id}/cancel")
def cancel_batch(batch_id: str, request: Request):
    _bundle(request.app.state.store, batch_id)
    request.app.state.manager.cancel_experiment(batch_id)
    return _detail(request, batch_id)


@router.post("/{batch_id}/retry", status_code=201)
def retry_batch(batch_id: str, body: RetryConformerBatch, request: Request):
    store = request.app.state.store
    previous, jobs = _bundle(store, batch_id)
    payload = {
        "request_id": str(body.request_id), "template_id": TEMPLATE_ID, "prediction": "unsure",
        "name": previous["name"], "retry_of": batch_id,
    }
    try:
        existing = _repeat_request(store, payload)
        if existing is not None:
            return _detail(request, existing["id"])
        summary = summarize_batch(previous, jobs)
        if summary["active"] or summary["ranked_count"] == summary["candidate_count"]:
            raise HTTPException(409, "완료된 배치에 순위에서 제외된 후보가 있을 때 다시 계산할 수 있습니다.")
        definition = {**previous["definition"], "retry_of": batch_id}
        record = request.app.state.manager.submit_experiment(
            payload, definition["expected_specs"], definition=definition,
        )
    except ExperimentConflict as exc:
        raise HTTPException(409, str(exc)) from exc
    return _detail(request, record["id"])


def _spreadsheet_text(value):
    if isinstance(value, str) and value.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + value
    return value


def _annotated_sdf(detail: dict) -> str:
    definition = detail["definition"]
    if detail["source"] == "sdf":
        source = definition["preparation"]["content"]
        if hashlib.sha256(source.encode("utf-8")).hexdigest() != definition["preview"]["source_sha256"]:
            raise ValueError("저장된 SDF 원본이 계산에 사용한 파일과 다릅니다.")
        records = sdf_records(source)
    else:
        records = generated_sdf_records(definition["preparation"], definition["preview"], definition["expected_specs"])

    # An imported file can already contain annotations, including from a previous export.
    # Use one namespace for the whole batch so each property has the same meaning on every row.
    fields = ("ordinal", "job_id", "status", "rank", "energy_hartree", "relative_energy_kcal_mol", "comparison_note")
    existing = {match[1] for record in records for line in record
                if (match := re.match(r"^>[^<>]*<([^<>]+)>", line))}
    keys = {name.upper() for name in ("batch_id", "model_json", *fields)}
    prefix, version = "QUANTUM_LAB_", 1
    while any(prefix + key in existing for key in keys):
        version += 1
        prefix = f"QUANTUM_LAB_{version}_"

    spec = definition["expected_specs"][0]
    model = {key: spec[key] for key in ("method", "basis", "ecp", "solvent", "dispersion", "charge", "spin", "restricted")
             if spec.get(key) is not None}
    if spec["method"] == "DFT":
        model.update(functional=spec["functional"], grid_level=spec["grid_level"])
    model_json = dumps(model)
    output = []
    for record, row in zip(records, detail["rows"], strict=True):
        output.extend(record)
        if record[-1].strip() and any(line.startswith(">") for line in record):
            output.append("")
        values = {"batch_id": detail["id"], "model_json": model_json, **{key: row[key] for key in fields}}
        if row["rank"] is None:
            # A failed or incompatible job can retain a provisional SCF energy.
            values["energy_hartree"] = None
        for name, value in values.items():
            if value is not None:
                output.extend((f">  <{prefix}{name.upper()}>", str(value), ""))
        output.append("$$$$")
    return "\n".join(output) + "\n"


@router.get("/{batch_id}/export")
def export_batch(batch_id: str, request: Request, format: Literal["json", "csv", "sdf"] = "json"):
    detail = _detail(request, batch_id)
    if format == "json":
        content = json.dumps(export_json_bundle(request.app.state.store, detail), ensure_ascii=False, allow_nan=False)
        media = "application/json"
    elif format == "sdf":
        try:
            content = _annotated_sdf(detail)
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from exc
        media = "chemical/x-mdl-sdfile"
    else:
        fields = [
            "ordinal", "job_id", "status", "geometry_sha256", "rank", "force_field_energy_kcal_mol",
            "energy_hartree", "relative_energy_kcal_mol", "comparison_note", "error",
            "source", "candidate_name",
        ]
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=fields)
        writer.writeheader()
        writer.writerows(
            {field: _spreadsheet_text(row[field]) for field in fields}
            for row in detail["rows"]
        )
        content, media = output.getvalue(), "text/csv"
    return Response(content, media_type=media, headers={
        "Content-Disposition": f'attachment; filename="conformer-batch-{batch_id}.{format}"',
    })
