"""Input coordinates and retained-point access for relaxed molecular scans."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictInt, model_validator


class PesScanOptions(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    coordinate: Literal["distance", "angle", "dihedral"]
    atom_indices: list[StrictInt] = Field(min_length=2, max_length=4)
    targets: list[float] = Field(min_length=1, max_length=37)

    @model_validator(mode="after")
    def check_coordinate(self):
        required = {"distance": 2, "angle": 3, "dihedral": 4}[self.coordinate]
        if (
            len(self.atom_indices) != required
            or len(set(self.atom_indices)) != required
            or min(self.atom_indices) < 1
        ):
            raise ValueError(f"서로 다른 원자 번호 {required}개를 1부터 시작하는 번호로 지정하세요.")
        if self.coordinate == "distance" and not all(0 < t <= 20 for t in self.targets):
            raise ValueError("거리 목표는 0 Å 초과, 20 Å 이하여야 합니다.")
        if self.coordinate == "angle" and not all(0 < t < 180 for t in self.targets):
            raise ValueError("결합각 목표는 0°와 180° 사이여야 합니다.")
        if self.coordinate == "dihedral" and (
            max(map(abs, self.targets)) > 720 or max(self.targets) - min(self.targets) > 360 + 1e-8
        ):
            raise ValueError("이면각 목표는 ±720° 범위에서 최대 한 바퀴(360°)까지 지정할 수 있습니다.")
        steps = [b - a for a, b in zip(self.targets, self.targets[1:])]
        if steps and not (all(s > 0 for s in steps) or all(s < 0 for s in steps)):
            raise ValueError("스캔 목표값을 겹치지 않게 오름차순 또는 내림차순으로 지정하세요.")
        return self


def last_pes_geometry(result: dict) -> dict | None:
    """A failed point can stop before it yields Cartesian coordinates."""
    points = (result.get("pes_scan") or {}).get("points", [])
    return next((point for point in reversed(points) if point.get("atoms")), None)
