"""Inputs for QE PBE+U and spin–orbit single points."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class QeRelativisticOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    kind: Literal["hubbard", "soc"]
    element: Literal["Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu"] | None = None
    u_ev: float | None = Field(default=None, strict=True, gt=0, le=30)
    syntax: Literal["legacy", "modern"] | None = None

    @model_validator(mode="after")
    def compatible(self):
        fields = self.element, self.u_ev, self.syntax
        if self.kind == "hubbard" and None in fields:
            raise ValueError("DFT+U에는 3d 원소와 유효 U(eV), 설치한 QE의 입력 형식을 지정하세요.")
        if self.kind == "soc" and any(value is not None for value in fields):
            raise ValueError("스핀·궤도 결합과 DFT+U를 동시에 적용할 수 없습니다.")
        return self

    def validate_spec(self, spec):
        if spec.domain != "crystal" or spec.crystal_engine != "espresso" or spec.task != "single_point":
            raise ValueError("DFT+U 또는 스핀·궤도 결합은 Quantum ESPRESSO 결정 단일점에서 선택하세요.")
        if self.kind == "hubbard" and self.element not in {a.symbol for a in spec.atoms}:
            raise ValueError("DFT+U 대상 원소가 결정에 없습니다.")
        if self.kind == "soc" and spec.qe_starting_magnetizations is not None:
            raise ValueError("스핀·궤도 결합은 공선 초기 자화 없이 비자성 계산에서 지원합니다.")
