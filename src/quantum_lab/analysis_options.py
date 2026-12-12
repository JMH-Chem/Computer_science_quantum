"""Validated, mutually exclusive property workflows."""
from __future__ import annotations

from typing import Annotated, Literal

import numpy as np
from ase.data import atomic_numbers
from pydantic import BaseModel, ConfigDict, Field


class Options(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    def validate_spec(self, spec):
        if spec.ecp or spec.spin or not spec.restricted or spec.frozen_orbitals:
            raise ValueError("이 분석에서는 ECP·동결 궤도 없는 닫힌껍질 입력을 사용하세요.")
        if spec.method not in {"HF", "DFT"} and self.kind != "counterpoise":
            raise ValueError("HF 또는 DFT를 선택하세요.")
        if spec.domain == "crystal":
            if self.kind not in {"convergence", "elastic"}:
                raise ValueError("결정은 수렴 검사와 탄성 상수 계산을 지원합니다.")
        elif self.kind == "elastic":
            raise ValueError("탄성 상수에는 결정 구조가 필요합니다.")


class Counterpoise(Options):
    kind: Literal["counterpoise"]
    fragment_a: list[Annotated[int, Field(ge=1, le=200, strict=True)]] = Field(min_length=1, max_length=199)
    charge_a: int = Field(default=0, ge=-20, le=20, strict=True)

    def validate_spec(self, spec):
        super().validate_spec(spec)
        if spec.method not in {"HF", "DFT", "MP2", "CCSD", "CCSD(T)"}:
            raise ValueError("Counterpoise는 HF, DFT, MP2, CCSD, CCSD(T)를 지원합니다.")
        a = set(self.fragment_a)
        if len(a) != len(self.fragment_a) or max(a) > len(spec.atoms) or len(a) >= len(spec.atoms):
            raise ValueError("조각 A의 원자 번호를 중복 없이 지정하고 B에도 한 개 이상 남겨 주세요.")
        for first, charge in [(True, self.charge_a), (False, spec.charge - self.charge_a)]:
            n = sum(atomic_numbers[atom.symbol] for i, atom in enumerate(spec.atoms, 1) if (i in a) == first)
            if n <= charge or (n - charge) % 2:
                raise ValueError("각 조각은 짝수 개의 전자를 가진 닫힌껍질이어야 합니다.")


class Convergence(Options):
    kind: Literal["convergence"]
    axis: Literal["basis", "grid_level", "kmesh", "mesh"]
    observable: Literal["energy", "dipole", "gap"]
    values: list[Annotated[str, Field(min_length=1, max_length=120)] | Annotated[int, Field(strict=True)]] = Field(
        min_length=2, max_length=8,
    )
    tolerance: float = Field(gt=0, le=1e4)

    def validate_spec(self, spec):
        super().validate_spec(spec)
        crystal = spec.domain == "crystal"
        if (crystal and (self.axis == "grid_level" or self.observable == "dipole")) or (
            not crystal and (self.axis in {"kmesh", "mesh"} or self.observable == "gap")
        ) or (self.axis == "grid_level" and spec.method != "DFT"):
            raise ValueError("분자는 기저·DFT 격자와 에너지·쌍극자, 결정은 기저·k점·FFT와 에너지·표본 갭을 선택하세요.")
        if self.axis == "basis":
            if any(not isinstance(x, str) or not x.strip() for x in self.values):
                raise ValueError("기저 이름을 두 개 이상 지정하세요.")
            if len({x.lower().strip() for x in self.values}) != len(self.values):
                raise ValueError("같은 기저를 반복할 수 없습니다.")
            if crystal and self.values != ["gth-szv", "gth-dzvp"]:
                raise ValueError("결정 기저는 gth-szv, gth-dzvp 순서로 입력하세요.")
        else:
            lo, hi = {"grid_level": (0, 6), "kmesh": (1, 4), "mesh": (9, 99)}[self.axis]
            if any(type(x) is not int or not lo <= x <= hi for x in self.values) or self.values != sorted(set(self.values)):
                raise ValueError(f"격자는 {lo}~{hi} 사이에서 증가하는 정수로 입력하세요.")


class Nmr(Options):
    kind: Literal["nmr"]
    reference_ppm: dict[str, Annotated[float, Field(ge=-1e6, le=1e6)]] = Field(default_factory=dict)

    def validate_spec(self, spec):
        super().validate_spec(spec)
        if not self.reference_ppm.keys() <= {a.symbol for a in spec.atoms}:
            raise ValueError("구조에 있는 원소별로 기준 물질의 등방 차폐값을 지정하세요.")
        if spec.method == "DFT" and spec.functional.upper() not in {"PBE", "PBE0", "B3LYP"}:
            raise ValueError("GIAO는 RHF 또는 PBE, PBE0, B3LYP를 지원합니다.")


class Stability(Options):
    kind: Literal["stability"]


class Elastic(Options):
    kind: Literal["elastic"]
    strain: float = Field(default=0.01, ge=.001, le=.03)


def align_product(reactant, product):
    """Least-squares alignment with proper rotations only and fixed atom ordering."""
    ref, target = np.asarray(reactant), np.asarray(product)
    centered = target - target.mean(axis=0)
    u, _, vt = np.linalg.svd(centered.T @ (ref - ref.mean(axis=0)))
    if np.linalg.det(u @ vt) < 0:
        u[:, -1] *= -1
    return centered @ u @ vt + ref.mean(axis=0)


class Neb(Options):
    kind: Literal["neb"]
    product: list[tuple[float, float, float]] = Field(min_length=2, max_length=20)
    images: int = Field(default=5, strict=True, ge=3, le=13)
    fmax: float = Field(default=.05, ge=.005, le=.2)

    def validate_spec(self, spec):
        super().validate_spec(spec)
        reference = np.array([a.position for a in spec.atoms])
        if len(self.product) != len(reference) or np.allclose(
            align_product(reference, self.product), reference, atol=1e-6, rtol=0
        ):
            raise ValueError("같은 원자 순서로 다른 생성물 좌표를 지정하세요.")
        if spec.method == "DFT" and spec.functional.upper() not in {"PBE", "PBE0", "B3LYP"}:
            raise ValueError("NEB는 RHF 또는 PBE, PBE0, B3LYP를 지원합니다.")


AnalysisOptions = Annotated[Counterpoise | Convergence | Stability | Nmr | Elastic | Neb, Field(discriminator="kind")]
