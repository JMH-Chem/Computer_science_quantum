"""Read fixed 3D coordinates and preserve each SDF record's native atom order."""
from __future__ import annotations

import hashlib
import io
import re
from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_SDF_BYTES = 2 * 1024 * 1024
MAX_SDF_RECORDS = 12
_V3000_COUNTS = re.compile(r"^M  V30 COUNTS[ \t]+(\d+)[ \t]+(\d+)\b", re.MULTILINE)


class SDFPrepareInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: Literal["sdf"]
    filename: str = Field(min_length=1, max_length=255)
    content: str = Field(min_length=1, max_length=MAX_SDF_BYTES)

    @field_validator("filename")
    @classmethod
    def sdf_basename(cls, value: str) -> str:
        name = value.strip()
        stem, separator, suffix = name.rpartition(".")
        if (not separator or not stem.strip() or suffix.lower() not in {"sdf", "sd"}
                or any(char in "/\\" or ord(char) < 32 or ord(char) == 127 for char in name)):
            raise ValueError("경로 없이 .sdf 또는 .sd 파일 이름을 지정하세요.")
        return name


def _record_lines(text: str) -> list[list[str]]:
    entries, lines = [], []
    for raw in text.removeprefix("\ufeff").split("\n"):
        line = raw.removesuffix("\r")
        if line.strip() != "$$$$":
            lines.append(line)
            continue
        entries.append(lines)
        lines = []
        if len(entries) > MAX_SDF_RECORDS:
            raise ValueError(f"SDF에는 레코드를 {MAX_SDF_RECORDS}개까지 포함할 수 있습니다.")
    if any(line.strip() for line in lines) or not entries:
        raise ValueError("모든 SDF 레코드를 $$$$ 줄로 끝내세요.")
    return entries


def _check_declared_size(lines: list[str], max_atoms: int) -> None:
    counts = lines[3] if len(lines) >= 4 else ""
    try:
        if counts.rstrip().endswith("V2000"):
            atom_count, bond_count = int(counts[:3]), int(counts[3:6])
        elif counts.rstrip().endswith("V3000"):
            match = _V3000_COUNTS.search("\n".join(lines[4:7]))
            if match is None:
                raise ValueError
            atom_count, bond_count = int(match[1]), int(match[2])
        else:
            raise ValueError
    except ValueError as exc:
        raise ValueError("V2000 또는 V3000 원자·결합 개수를 읽을 수 없습니다.") from exc
    if not 1 <= atom_count <= max_atoms:
        raise ValueError(f"원자는 1~{max_atoms}개까지 지원합니다.")
    if not 0 <= bond_count <= atom_count * (atom_count - 1) // 2:
        raise ValueError("중복 또는 잘못된 결합 개수입니다.")


def _read_candidate(lines: list[str], max_atoms: int) -> tuple[dict, tuple[str, int, int]]:
    from rdkit import Chem

    _check_declared_size(lines, max_atoms)
    if not any(line.rstrip() == "M  END" for line in lines):
        raise ValueError("연결표를 끝내는 M  END 줄이 없습니다.")
    record = "\n".join([*lines, "$$$$", ""]).encode("utf-8")
    reader = Chem.ForwardSDMolSupplier(io.BytesIO(record), sanitize=True, removeHs=False, strictParsing=True)
    molecule = next(reader, None)
    if molecule is None or molecule.GetNumConformers() != 1:
        raise ValueError("원자·결합과 좌표를 읽을 수 없습니다.")
    conf = molecule.GetConformer()
    if not conf.Is3D():
        raise ValueError("3D 좌표가 저장된 SDF를 사용하세요.")
    if len(Chem.GetMolFrags(molecule)) != 1:
        raise ValueError("연결된 분자 한 개만 포함할 수 있습니다.")
    if any(group.GetGroupType() != Chem.StereoGroupType.STEREO_ABSOLUTE for group in molecule.GetStereoGroups()):
        raise ValueError("한 가지 입체 구조가 지정된 분자를 사용하세요. 상대·혼합 입체 지정은 지원하지 않습니다.")
    atoms = list(molecule.GetAtoms())
    if (any(atom.GetAtomicNum() == 0 or atom.GetIsotope() or atom.HasQuery() for atom in atoms)
            or any(bond.HasQuery() for bond in molecule.GetBonds())):
        raise ValueError("실제 원소와 결합을 사용하세요. 동위원소와 검색 패턴은 지원하지 않습니다.")
    if any(atom.GetNumImplicitHs() or atom.GetNumExplicitHs() for atom in atoms):
        raise ValueError("수소를 각각의 원자와 3D 좌표로 명시한 SDF를 사용하세요.")

    charge = Chem.GetFormalCharge(molecule)
    spin = sum(atom.GetNumRadicalElectrons() for atom in atoms)
    electrons = sum(atom.GetAtomicNum() for atom in atoms) - charge
    if not -20 <= charge <= 20 or spin > 1 or electrons < max(spin, 1) or (electrons - spin) % 2:
        raise ValueError("전하 −20~20 및 닫힌껍질 또는 홀전자 한 개의 분자만 지원합니다.")

    positions = conf.GetPositions()
    if not np.isfinite(positions).all():
        raise ValueError("원자 좌표는 유한한 수여야 합니다.")
    first, second = np.tril_indices(len(atoms), k=-1)
    if np.any(np.linalg.norm(positions[first] - positions[second], axis=1) < 1e-5):
        raise ValueError("두 원자가 같은 위치에 있습니다.")

    # Atom maps are external labels. Canonicalize a separate copy for chemical
    # identity while keeping the exact atom order and coordinates for the worker.
    identity = Chem.Mol(molecule)
    for atom in identity.GetAtoms():
        atom.SetAtomMapNum(0)
    smiles = Chem.MolToSmiles(Chem.RemoveHs(identity), isomericSmiles=True)
    return {
        "name": lines[0],
        "atoms": [{"symbol": atom.GetSymbol(), "position": position}
                  for atom, position in zip(atoms, positions.tolist(), strict=True)],
        "energy_kcal_mol": None,
        "relative_energy_kcal_mol": None,
    }, (smiles, charge, spin)


def prepare_sdf(body: SDFPrepareInput, max_atoms: int) -> dict:
    from rdkit import rdBase

    try:
        source = body.content.encode("utf-8")
    except UnicodeEncodeError as exc:
        raise ValueError("UTF-8 SDF 텍스트를 사용하세요.") from exc
    if len(source) > MAX_SDF_BYTES:
        raise ValueError("SDF 파일은 2 MiB까지 읽을 수 있습니다.")
    if b"\x00" in source:
        raise ValueError("SDF 파일에 NUL 문자가 포함되어 있습니다.")

    candidates = []
    identity = None
    for ordinal, lines in enumerate(_record_lines(body.content), start=1):
        try:
            candidate, species = _read_candidate(lines, max_atoms)
            if identity is not None and species != identity:
                raise ValueError("첫 레코드와 분자 연결·입체 구조·전하·스핀이 같아야 합니다.")
        except (ValueError, RuntimeError) as exc:
            raise ValueError(f"SDF 레코드 {ordinal} · {exc}") from exc
        identity = species
        candidates.append(candidate)

    smiles, charge, spin = identity
    return {
        "source": "sdf", "filename": body.filename, "source_sha256": hashlib.sha256(source).hexdigest(),
        "name": body.filename.rsplit(".", 1)[0], "smiles": smiles, "charge": charge, "spin": spin,
        "rdkit_version": rdBase.rdkitVersion, "force_field": None, "seed": None,
        "requested_conformers": None, "embedded_conformers": None,
        "graph_editable": False, "graph": None, "conformers": candidates,
    }
