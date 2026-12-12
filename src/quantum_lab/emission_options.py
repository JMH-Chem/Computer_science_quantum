"""Public inputs for state-followed molecular TDA calculations."""

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt


class EmissionOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")
    state: StrictInt = Field(default=1, ge=1, le=20)
    vibronic: StrictBool = True
    wavepacket: StrictBool = False
    internal_conversion_width_ev: float | None = Field(default=None, strict=True, ge=.02, le=.3)
    nonradiative_rate_s: float | None = Field(default=None, strict=True, ge=0, le=1e18)

    def validate_spec(self, spec) -> None:
        if (
            spec.domain != "molecule" or not 2 <= len(spec.atoms) <= 10
            or spec.spin or not spec.restricted or spec.ecp or spec.solvent or spec.dispersion
            or spec.method not in {"HF", "DFT"}
        ):
            raise ValueError("흡수와 방출은 ECP와 용매·분산 보정 없는 닫힌껍질 2~10원자 HF·DFT 분자를 지원합니다.")
        if spec.method == "DFT" and (
            spec.functional.upper() not in {"PBE", "PBE0", "B3LYP"} or spec.grid_level < 2
        ):
            raise ValueError("DFT 방출 계산에는 PBE, PBE0 또는 B3LYP와 2 이상의 적분 격자가 필요합니다.")

        if self.internal_conversion_width_ev is not None and (
            self.nonradiative_rate_s is not None or self.state != 1 or not self.vibronic
        ):
            raise ValueError("내부전환 추정은 S₁ 진동 진행선과 함께 사용하며 외부 비복사 속도와 중복할 수 없습니다.")
        if self.wavepacket and (
            sorted(a.symbol for a in spec.atoms) != ["H", "Li"] or spec.charge
            or spec.method != "HF" or not isinstance(spec.basis, str) or spec.basis.lower() != "sto-3g"
            or self.state != 1
        ):
            raise ValueError("파동묶음 계산에는 중성 LiH, HF/STO-3G와 첫 번째 단일항 상태를 선택하세요.")
