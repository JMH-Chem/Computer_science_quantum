"""Shared limits and input constraints for gas-phase conformer populations."""

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

from .structure_prepare import StructurePreparationInput

MAX_ATOMS = 24
MAX_CANDIDATES = 12
MAX_BASIS_FUNCTIONS = 128


class PopulationOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    preparation: StructurePreparationInput
    preview_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")
    degeneracies: list[Annotated[int, Field(strict=True, ge=1, le=1000)]] = Field(
        min_length=2, max_length=MAX_CANDIDATES,
    )
    temperatures_kelvin: list[Annotated[float, Field(ge=1, le=5000)]] = Field(
        min_length=1, max_length=12,
    )
    pressure_pa: float = Field(default=101325, ge=1, le=1e8)
    qrrho_cutoff_cm1: float | None = Field(default=None, ge=1, le=500)

    @model_validator(mode="after")
    def different_temperatures(self):
        if len(set(self.temperatures_kelvin)) != len(self.temperatures_kelvin):
            raise ValueError("컨포머 점유율을 계산할 온도가 중복되었습니다.")
        return self

    def validate_spec(self, spec) -> None:
        if (
            spec.domain != "molecule"
            or spec.method not in {"HF", "DFT"}
            or spec.spin
            or not spec.restricted
            or spec.ecp
            or spec.solvent
            or spec.dispersion
            or (spec.method == "DFT" and spec.functional.upper() not in {"PBE", "PBE0", "B3LYP"})
        ):
            raise ValueError("컨포머 점유율은 ECP 없는 기체상 닫힌껍질 HF 또는 PBE·PBE0·B3LYP를 지원합니다.")
        if not 2 <= len(spec.atoms) <= MAX_ATOMS:
            raise ValueError(f"컨포머 점유율은 원자가 2~{MAX_ATOMS}개인 분자를 지원합니다.")
