"""Build periodic slab, supercell and vacancy geometries from explicit coordinates."""
from __future__ import annotations

from math import gcd, prod
from typing import Annotated, Literal

import numpy as np
from ase import Atoms
from ase.build import surface
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .models import Atom

MAX_ATOMS = 200
MAX_CELL_LENGTH_ANGSTROM = 200
MillerIndex = Annotated[int, Field(strict=True, ge=-8, le=8)]
RepeatCount = Annotated[int, Field(strict=True, ge=1, le=8)]
Vector = tuple[float, float, float]


class CrystalPrepareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    operation: Literal["surface", "supercell"]
    atoms: list[Atom] = Field(min_length=1, max_length=MAX_ATOMS)
    lattice: tuple[Vector, Vector, Vector]
    miller_indices: tuple[MillerIndex, MillerIndex, MillerIndex] = (1, 0, 0)
    layers: int = Field(default=3, strict=True, ge=1, le=20)
    vacuum_angstrom: float = Field(default=10, ge=2, le=40)
    repeats: tuple[RepeatCount, RepeatCount, RepeatCount] = (1, 1, 1)
    vacancy_index: int | None = Field(default=None, strict=True, ge=0, lt=MAX_ATOMS)

    @model_validator(mode="after")
    def check_size_and_indices(self):
        if self.operation == "surface":
            if not any(self.miller_indices):
                raise ValueError("밀러 지수의 세 값 중 하나 이상이 0이 아니어야 합니다.")
            # ASE builds a lattice basis from coprime indices. Non-reduced
            # ratios can multiply its in-plane area without adding atoms.
            divisor = gcd(*self.miller_indices)
            self.miller_indices = tuple(index // divisor for index in self.miller_indices)
            if self.vacancy_index is not None:
                raise ValueError("빈자리는 초격자에서 지정하세요.")
            size = len(self.atoms) * self.layers
        else:
            size = len(self.atoms) * prod(self.repeats)
            if self.vacancy_index is not None and (size == 1 or self.vacancy_index >= size):
                raise ValueError("초격자에 원자를 하나 이상 남기는 유효한 원자 번호를 지정하세요.")
        if size > MAX_ATOMS:
            raise ValueError(f"한 셀에 최대 {MAX_ATOMS}개의 원자를 준비할 수 있습니다.")
        return self


def _check_cell(cell: np.ndarray) -> None:
    if (not np.isfinite(cell).all()
            or np.any(np.abs(cell) > MAX_CELL_LENGTH_ANGSTROM)
            or np.any(np.linalg.norm(cell, axis=1) > MAX_CELL_LENGTH_ANGSTROM)):
        raise ValueError(f"격자 벡터 길이는 각 축에서 {MAX_CELL_LENGTH_ANGSTROM} Å 이하여야 합니다.")
    if abs(np.linalg.det(cell)) < 1e-6:
        raise ValueError("독립적인 세 격자 벡터가 필요합니다.")


def prepare_crystal(request: CrystalPrepareRequest) -> dict:
    """Return Angstrom coordinates in ASE atom order and three periodic vectors."""
    lattice = np.asarray(request.lattice)
    _check_cell(lattice)
    positions = np.asarray([atom.position for atom in request.atoms])
    if np.any(np.abs(positions) > 1e5):
        raise ValueError("원자 좌표를 입력 격자에 가까운 범위로 옮기세요.")
    crystal = Atoms(
        symbols=[atom.symbol for atom in request.atoms],
        positions=positions,
        cell=lattice,
        pbc=True,
    )
    crystal.wrap()
    distances = crystal.get_all_distances(mic=True)
    if np.any(distances[np.triu_indices(len(crystal), k=1)] < 1e-5):
        raise ValueError("주기 경계를 접었을 때 같은 위치의 원자가 있습니다.")
    try:
        if request.operation == "surface":
            crystal = surface(
                crystal,
                request.miller_indices,
                request.layers,
                vacuum=request.vacuum_angstrom,
                periodic=True,
            )
        else:
            crystal = crystal.repeat(request.repeats)
            if request.vacancy_index is not None:
                del crystal[request.vacancy_index]
    except (ValueError, RuntimeError, np.linalg.LinAlgError) as exc:
        raise ValueError("격자와 밀러 지수 또는 반복 조건으로 구조를 만들 수 없습니다.") from exc
    _check_cell(crystal.cell.array)
    return {
        "atoms": [
            {"symbol": symbol, "position": position}
            for symbol, position in zip(
                crystal.get_chemical_symbols(), crystal.positions.tolist(), strict=True,
            )
        ],
        "lattice": crystal.cell.array.tolist(),
    }
