"""Validated public inputs; all coordinates are Angstrom, spin is Nα − Nβ."""
from __future__ import annotations

from functools import lru_cache
from math import prod
from numbers import Integral
from typing import Annotated, Literal
from uuid import UUID

import numpy as np
from ase.data import atomic_numbers
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .analysis_options import AnalysisOptions
from .emission_options import EmissionOptions
from .pes_options import PesScanOptions
from .population_options import PopulationOptions
from .qe_relativistic import QeRelativisticOptions

QE_KMESH_AXIS_LIMIT = 16
QE_KMESH_MAX_POINTS = 512
QE_DEFAULT_ECUTWFC_RY = 40
QE_DEFAULT_ECUTRHO_RY = 320


@lru_cache(maxsize=256)
def _check_functional(name: str) -> None:
    from pyscf.dft import libxc

    try:
        _, components = libxc.parse_xc(name)
        kinetic_ids = {int(code) for label, code in libxc.XC_CODES.items()
                       if "_K_" in label and isinstance(code, Integral)}
        if any(int(code) in kinetic_ids for code, _ in components):
            raise ValueError("운동에너지 함수형은 KS 교환·상관 함수형으로 사용할 수 없습니다.")
        if libxc.needs_laplacian(name):
            raise ValueError("밀도 Laplacian 의존 함수형은 현재 어댑터에서 지원하지 않습니다.")
        if not libxc.test_deriv_order(name, 2, raise_error=False):
            raise ValueError("현재 어댑터에 필요한 함수형 도함수가 지원되지 않습니다.")
    except (KeyError, RuntimeError, NotImplementedError) as exc:
        raise ValueError(f"지원하지 않거나 해석할 수 없는 함수형: {name}") from exc


class Atom(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    symbol: str
    position: tuple[float, float, float]

    @field_validator("symbol")
    @classmethod
    def element(cls, value: str) -> str:
        value = value.strip().capitalize()
        if value not in atomic_numbers or value == "X":
            raise ValueError("실제 원소 기호를 입력하세요. Ghost atom은 첫 버전에서 지원하지 않습니다.")
        return value


class VolumeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal["density", "orbital", "nto_hole", "nto_particle"] = "density"
    index: int = Field(default=0, ge=0, le=1000)
    spin: int = Field(default=0, ge=0, le=1)
    grid: int = Field(default=40, ge=20, le=100)


class JobSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)
    name: str = Field(default="새 계산", min_length=1, max_length=120)
    domain: Literal["molecule", "crystal"] = "molecule"
    task: Literal[
        "single_point", "optimize", "tda", "tddft", "tdhf", "eomccsd", "frequencies", "bands",
        "educational_rhf", "transition_state", "irc", "cell_optimize", "molecular_dynamics", "volume", "pes_scan", "phonons", "analysis", "emission", "population",
    ] = "single_point"
    atoms: list[Atom] = Field(min_length=1, max_length=200)
    lattice: tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]] | None = None
    charge: int = Field(default=0, ge=-20, le=20)
    spin: int = Field(default=0, ge=0, le=100)
    method: Literal["HF", "DFT", "MP2", "CCSD", "CCSD(T)", "CISD", "FCI", "CASCI", "CASSCF", "NEVPT2"] = "HF"
    basis: str | dict[str, str] = "sto-3g"
    ecp: str | dict[str, str] | None = None
    functional: str = Field(default="PBE", min_length=1, max_length=160)
    restricted: bool = True
    kmesh: tuple[int, int, int] = (1, 1, 1)
    pseudo: str = "gth-pbe"
    grid_level: int = Field(default=2, ge=0, le=6)
    mesh: tuple[int, int, int] = (15, 15, 15)
    max_cycle: int = Field(default=80, ge=1, le=500)
    conv_tol: float = Field(default=1e-9, ge=1e-12, le=1e-3)
    nstates: int = Field(default=5, ge=1, le=20)
    max_steps: int = Field(default=50, ge=1, le=200)
    threads: int = Field(default=2, ge=1, le=8)
    memory_mb: int = Field(default=2000, ge=256, le=16000)
    band_points: int = Field(default=40, ge=5, le=200)
    frozen_orbitals: int = Field(default=0, ge=0, le=100)
    active_electrons: int = Field(default=2, ge=2, le=24)
    active_orbitals: int = Field(default=2, ge=1, le=12)
    ir_intensities: bool = False
    temperature_kelvin: float = Field(default=298.15, ge=1, le=5000)
    pressure_pa: float = Field(default=101325, ge=1, le=1e8)
    parent_job_id: str | None = None
    volume: VolumeRequest | None = None
    solvent: Literal["water", "methanol", "acetonitrile", "toluene"] | None = Field(
        default=None, exclude_if=lambda value: value is None,
    )
    dispersion: Literal["d3bj"] | None = Field(default=None, exclude_if=lambda value: value is None)
    crystal_engine: Literal["pyscf", "espresso"] = Field(default="pyscf", exclude_if=lambda value: value == "pyscf")
    qe_ecutwfc_ry: float | None = Field(default=None, ge=10, le=200, exclude_if=lambda value: value is None)
    qe_ecutrho_ry: float | None = Field(default=None, ge=40, le=1600, exclude_if=lambda value: value is None)
    qe_smearing_ev: float | None = Field(default=None, ge=0.01, le=1, exclude_if=lambda value: value is None)
    qe_md_steps: int | None = Field(default=None, ge=1, le=50, exclude_if=lambda value: value is None)
    qe_md_timestep_fs: float | None = Field(default=None, ge=0.1, le=2, exclude_if=lambda value: value is None)

    analysis: AnalysisOptions | None = Field(default=None, exclude_if=lambda value: value is None)
    emission: EmissionOptions | None = Field(default=None, exclude_if=lambda value: value is None)
    population: PopulationOptions | None = Field(default=None, exclude_if=lambda value: value is None)
    tst_wigner: bool = Field(default=False, exclude_if=lambda v: not v)
    qrrho_cutoff_cm1: float | None = Field(default=None, ge=1, le=500, exclude_if=lambda v: v is None)
    isotope_mass_numbers: list[Annotated[int, Field(strict=True, ge=0, le=300)]] | None = Field(
        default=None, min_length=2, max_length=30, exclude_if=lambda v: v is None,
    )
    qe_relativistic: QeRelativisticOptions | None = Field(default=None, exclude_if=lambda value: value is None)
    optical_dielectric: bool = Field(default=False, exclude_if=lambda value: not value)
    phonon_supercell: int | None = Field(default=None, ge=2, le=4, strict=True, exclude_if=lambda v: v is None)
    pes_scan: PesScanOptions | None = Field(default=None, exclude_if=lambda value: value is None)
    tst_temperatures_kelvin: list[Annotated[float, Field(ge=1, le=5000)]] | None = Field(
        default=None, min_length=1, max_length=12, exclude_if=lambda value: value is None,
    )
    raman_activities: bool = Field(default=False, exclude_if=lambda value: not value)
    raman_field_au: float | None = Field(default=None, ge=.0001, le=.005, exclude_if=lambda value: value is None)
    raman_step_bohr_sqrt_amu: float | None = Field(default=None, ge=.005, le=.05, exclude_if=lambda value: value is None)
    phonon_displacement_angstrom: float | None = Field(default=None, ge=.001, le=.05, exclude_if=lambda value: value is None)
    qe_starting_magnetizations: list[Annotated[float, Field(gt=-1, lt=1)]] | None = Field(
        default=None, min_length=1, max_length=200, exclude_if=lambda value: value is None,
    )

    @model_validator(mode="after")
    def scientific_options(self):
        for name in ("analysis", "emission", "population"):
            options = getattr(self, name)
            if (self.task == name) != (options is not None):
                raise ValueError(f"작업과 세부 옵션이 일치해야 합니다 ({name}).")
            if options is not None:
                options.validate_spec(self)
        if self.tst_wigner and not self.tst_temperatures_kelvin:
            raise ValueError("Wigner 보정은 TST 온도를 지정한 경우에만 가능합니다.")
        if self.qrrho_cutoff_cm1 is not None and self.task != "frequencies" and not self.tst_temperatures_kelvin:
            raise ValueError("준조화 보정은 진동 또는 온도별 TST 계산에만 지정하세요.")
        masses = self.isotope_mass_numbers
        if masses is not None and (self.task != "frequencies" or len(masses) != len(self.atoms) or not any(masses)):
            raise ValueError("진동 작업에서 원자별 질량수를 지정하세요. 0은 평균 질량입니다.")
        if self.qe_relativistic:
            self.qe_relativistic.validate_spec(self)
        if self.optical_dielectric and (self.task != "bands" or self.crystal_engine == "espresso"):
            raise ValueError("광학 유전함수는 PySCF 결정 밴드 작업에서 선택하세요.")
        if self.phonon_supercell:
            n = self.phonon_supercell
            if self.task != "phonons" or len(self.atoms) * n**3 > 96 or any(k % n for k in self.kmesh):
                raise ValueError("포논 초격자는 최대 96원자이며 각 k점 격자는 초격자 배수로 지정하세요.")
        if self.task in {"frequencies", "irc", "transition_state"} and not self.restricted and (
            not self.spin or self.raman_activities or sum(atomic_numbers[a.symbol] for a in self.atoms) - self.charge <= self.spin
        ):
            raise ValueError("열린껍질 진동·반응은 양의 스핀과 α·β 점유가 필요하며 Raman은 지원하지 않습니다.")
        if (self.task == "pes_scan") != (self.pes_scan is not None):
            raise ValueError("완화 PES 스캔 작업에 좌표 종류, 원자 번호와 목표값을 지정하세요.")
        if self.pes_scan:
            if (self.domain != "molecule" or self.spin or not self.restricted or self.ecp
                    or self.method not in {"HF", "DFT"} or not 2 <= len(self.atoms) <= 40
                    or (self.method == "DFT" and self.functional.upper() not in {"PBE", "PBE0", "B3LYP"})):
                raise ValueError("PES 스캔은 ECP 없는 닫힌껍질 2~40원자 분자의 HF 또는 PBE/PBE0/B3LYP를 지원합니다.")
            if max(self.pes_scan.atom_indices) > len(self.atoms):
                raise ValueError("PES 스캔 원자 번호가 입력 구조의 원자 수를 넘습니다.")
        temperatures = self.tst_temperatures_kelvin
        if temperatures is not None and (self.task != "irc" or len(set(temperatures)) != len(temperatures)):
            raise ValueError("서로 다른 TST 온도를 양방향 IRC 작업에 지정하세요.")
        if self.raman_activities and self.task != "frequencies":
            raise ValueError("Raman 활성도는 분자 조화 진동 계산에서 선택하세요.")
        if not self.raman_activities and (self.raman_field_au is not None or self.raman_step_bohr_sqrt_amu is not None):
            raise ValueError("Raman 전기장과 변위 설정은 Raman 활성도 계산에 사용합니다.")
        if self.task == "phonons" and len(self.atoms) > 12:
            raise ValueError("Γ점 유한변위 포논은 단위격자당 최대 12원자를 지원합니다.")
        if self.phonon_displacement_angstrom is not None and self.task != "phonons":
            raise ValueError("포논 변위는 Γ점 포논 작업에 지정하세요.")
        seeds = self.qe_starting_magnetizations
        if seeds is not None and (self.task != "single_point" or self.crystal_engine != "espresso"
                                  or self.qe_smearing_ev is None or len(seeds) != len(self.atoms) or not any(seeds)):
            raise ValueError("공선 스핀 단일점은 Quantum ESPRESSO, 스미어링과 원자당 초기 자화율을 요구합니다. 한 개 이상은 0이 아니어야 합니다.")
        return self

    @field_validator("basis", "ecp")
    @classmethod
    def named_basis(cls, value):
        if value is None:
            return value
        entries = value.items() if isinstance(value, dict) else [(None, value)]
        normalized = {}
        for symbol, name in entries:
            if symbol is not None:
                symbol = symbol.strip().capitalize()
                if symbol not in atomic_numbers or symbol == "X":
                    raise ValueError(f"알 수 없는 원소: {symbol}")
                if symbol in normalized:
                    raise ValueError(f"중복된 원소 설정: {symbol}")
            if not isinstance(name, str) or not name.strip() or len(name) > 160:
                raise ValueError("기저/ECP는 등록된 이름을 지정하세요.")
            normalized[symbol] = name.strip()
        if isinstance(value, dict) and not value:
            raise ValueError("빈 기저/ECP 사전은 사용할 수 없습니다.")
        return normalized if isinstance(value, dict) else value.strip()

    @field_validator("mesh")
    @classmethod
    def mesh_bounds(cls, value):
        if any(x < 9 or x > 99 for x in value):
            raise ValueError("FFT 격자는 축마다 9~99입니다.")
        return value

    @model_validator(mode="after")
    def compatible(self):
        espresso = self.crystal_engine == "espresso"
        if espresso:
            if any(axis < 1 or axis > QE_KMESH_AXIS_LIMIT for axis in self.kmesh):
                raise ValueError(f"Quantum ESPRESSO k점 격자는 축마다 1~{QE_KMESH_AXIS_LIMIT}입니다.")
            if prod(self.kmesh) > QE_KMESH_MAX_POINTS:
                raise ValueError(f"Quantum ESPRESSO 전체 k점 격자는 {QE_KMESH_MAX_POINTS}개까지 지원합니다.")
        elif any(axis < 1 or axis > 4 for axis in self.kmesh):
            raise ValueError("PySCF k점 격자는 축마다 1~4입니다.")
        if not espresso and any(value is not None for value in (
            self.qe_ecutwfc_ry, self.qe_ecutrho_ry, self.qe_smearing_ev, self.qe_md_steps, self.qe_md_timestep_fs,
        )):
            raise ValueError("평면파 컷오프·스미어링·동역학 설정은 Quantum ESPRESSO 작업에서 사용하세요.")
        if espresso:
            if self.domain != "crystal" or self.task not in {"single_point", "cell_optimize", "molecular_dynamics", "phonons"}:
                raise ValueError("Quantum ESPRESSO는 결정 단일점·격자 최적화·동역학·Γ점 포논을 지원합니다.")
            if (self.qe_ecutrho_ry or QE_DEFAULT_ECUTRHO_RY) < 4 * (self.qe_ecutwfc_ry or QE_DEFAULT_ECUTWFC_RY):
                raise ValueError("밀도 컷오프는 파동함수 컷오프의 네 배 이상을 지정하세요.")
            if self.task != "molecular_dynamics" and (self.qe_md_steps is not None or self.qe_md_timestep_fs is not None):
                raise ValueError("동역학 단계와 시간 간격은 결정 동역학 작업에만 사용합니다.")
        elif self.task in {"cell_optimize", "molecular_dynamics", "phonons"}:
            raise ValueError("격자 최적화·결정 동역학·Γ점 포논에는 Quantum ESPRESSO를 선택하세요.")
        if (self.solvent or self.dispersion) and (
            self.domain != "molecule" or self.task not in {"single_point", "optimize", "volume"}
            or not self.restricted or self.spin or self.ecp or self.method not in {"HF", "DFT"}
            or (self.method == "DFT" and self.functional.upper() not in {"PBE", "PBE0", "B3LYP"})
        ):
            raise ValueError("용매·분산 보정은 ECP 없는 닫힌껍질 분자의 HF 또는 PBE/PBE0/B3LYP 단일점과 구조 최적화에서 지원합니다.")
        if self.dispersion and self.method != "DFT":
            raise ValueError("D3(BJ)는 PBE, PBE0 또는 B3LYP에서 선택하세요.")
        if self.task in {"transition_state", "irc"} and (
            self.domain != "molecule" or self.method not in {"HF", "DFT"} or self.ecp
            or not 3 <= len(self.atoms) <= 30
            or (self.method == "DFT" and self.functional.upper() not in {"PBE", "PBE0", "B3LYP"})
        ):
            raise ValueError("전이상태와 IRC는 ECP 없는 3~30원자 분자의 HF 또는 PBE/PBE0/B3LYP를 지원합니다.")
        elements = {a.symbol for a in self.atoms}
        if isinstance(self.basis, dict) and elements - self.basis.keys():
            raise ValueError("모든 원소에 대해 기저를 지정하세요.")
        for definitions in (self.basis, self.ecp):
            if isinstance(definitions, dict) and definitions.keys() - elements:
                raise ValueError("구조에 없는 원소의 기저/ECP가 지정되었습니다.")
        electrons = sum(atomic_numbers[a.symbol] for a in self.atoms) - self.charge
        if self.domain == "molecule" and self.ecp:
            import basis_set_exchange as bse

            core_electrons = {}
            for symbol in elements:
                name = self.ecp.get(symbol) if isinstance(self.ecp, dict) else self.ecp
                if not name:
                    core_electrons[symbol] = 0
                    continue
                try:
                    definition = bse.get_basis(name, elements=[symbol])
                    core_electrons[symbol] = int(
                        definition["elements"][str(atomic_numbers[symbol])].get("ecp_electrons", 0)
                    )
                except (KeyError, ValueError, RuntimeError) as exc:
                    raise ValueError(f"{symbol}의 ECP 정의를 읽을 수 없습니다: {name}") from exc
            electrons -= sum(core_electrons[a.symbol] for a in self.atoms)
        fractional_occupations = espresso and self.qe_smearing_ev is not None
        if electrons < 1 or electrons < self.spin or ((electrons - self.spin) % 2 and not fractional_occupations):
            raise ValueError("전자 수와 spin=Nα−Nβ의 홀짝 또는 크기가 맞지 않습니다.")
        if self.restricted and self.spin != 0:
            raise ValueError("spin≠0이면 비제한(UHF/UKS) 계산을 선택하세요.")
        if self.method == "DFT":
            _check_functional(self.functional)
        coords = np.array([a.position for a in self.atoms])
        if not np.isfinite(coords).all():
            raise ValueError("좌표는 유한한 수여야 합니다.")
        for i, p in enumerate(coords):
            if any(np.linalg.norm(p - q) < 1e-5 for q in coords[:i]):
                raise ValueError("두 원자가 같은 위치에 있습니다.")
        if self.domain == "crystal":
            if self.lattice is None or not np.isfinite(self.lattice).all() or abs(np.linalg.det(self.lattice)) < 1e-6:
                raise ValueError("독립적인 세 격자 벡터가 필요합니다.")
            if espresso and np.linalg.det(self.lattice) <= 1e-6:
                raise ValueError("Quantum ESPRESSO에는 오른손 방향의 유효한 단위격자가 필요합니다.")
            if self.charge or self.spin or not self.restricted:
                if espresso:
                    raise ValueError("Quantum ESPRESSO는 중성 결정을 지원합니다. 공선 스핀은 원자별 초기 자화율로 지정하세요.")
                raise ValueError("첫 버전의 주기계는 중성 닫힌껍질만 지원합니다.")
            if not espresso and self.task not in {"single_point", "bands", "volume", "analysis"}:
                raise ValueError("주기계는 고정 구조 DFT와 밴드 계산을 지원합니다.")
            if espresso and (self.method != "DFT" or self.functional.upper() != "PBE" or self.ecp):
                raise ValueError("Quantum ESPRESSO 경로는 PBE와 설정된 UPF 가상퍼텐셜을 사용합니다.")
            if not espresso and (self.method != "DFT" or self.functional.upper() != "PBE" or self.pseudo.lower() != "gth-pbe"):
                raise ValueError("주기계 검증 경로는 PBE / GTH-PBE입니다.")
            if not espresso and (not isinstance(self.basis, str) or self.basis.lower() not in {"gth-szv", "gth-dzvp"} or self.ecp):
                raise ValueError("주기계에는 GTH-SZV 또는 GTH-DZVP와 GTH-PBE를 사용하세요.")
            fractional = np.linalg.solve(np.asarray(self.lattice).T, coords.T).T
            for i, position in enumerate(fractional):
                displacement = fractional[:i] - position
                displacement -= np.rint(displacement)
                if np.any(np.linalg.norm(displacement @ self.lattice, axis=1) < 1e-5):
                    raise ValueError("주기 경계를 적용하면 두 원자가 같은 위치에 있습니다.")
            if self.task == "volume" and self.volume and self.volume.kind != "density":
                raise ValueError("첫 버전의 주기계는 가전자 밀도 격자만 지원합니다.")
        else:
            if self.lattice is not None:
                raise ValueError("분자 계산에는 격자 벡터를 지정하지 않습니다.")
            if self.task == "bands":
                raise ValueError("밴드는 주기계 계산입니다.")
            if self.kmesh != (1, 1, 1):
                raise ValueError("분자 계산에는 k점 격자를 적용하지 않습니다.")
        correlated = self.method not in {"HF", "DFT"}
        if correlated:
            if self.domain != "molecule" or self.task not in {"single_point", "eomccsd", "volume", "analysis"} or self.spin or not self.restricted:
                raise ValueError("상관 방법은 닫힌껍질 분자의 RHF 기준 단일점 계산을 지원합니다.")
            if self.frozen_orbitals and self.method not in {"MP2", "CCSD", "CCSD(T)", "CISD"}:
                raise ValueError("동결 궤도 수는 MP2, CCSD, CCSD(T), CISD에서 지정합니다. CAS는 비활성 핵심 궤도를 자동 산정합니다.")
            if self.frozen_orbitals >= electrons // 2:
                raise ValueError("동결 궤도 수는 점유 궤도 수보다 작아야 합니다.")
            if self.method in {"CASCI", "CASSCF", "NEVPT2"}:
                if self.active_electrons % 2 or self.active_electrons > electrons or self.active_electrons > 2 * self.active_orbitals:
                    raise ValueError("닫힌껍질 활성 전자 수는 짝수이며 전체 전자 수와 활성 공간 수용량 이하여야 합니다.")
                if self.method == "NEVPT2" and self.active_orbitals > 8:
                    raise ValueError("NEVPT2의 4입자 밀도 행렬 비용 때문에 현재 활성 궤도는 8개 이하로 제한합니다.")
        elif self.frozen_orbitals:
            raise ValueError("동결 궤도 수는 지원하는 전자 상관 방법에서만 지정하세요.")
        if self.task == "eomccsd" and self.method != "CCSD":
            raise ValueError("EOM-EE-CCSD는 수렴한 CCSD 기준에서 닫힌껍질 singlet 여기 에너지를 계산합니다.")
        if self.task in {"tda", "tddft", "tdhf"}:
            if self.spin or not self.restricted or self.method not in {"HF", "DFT"}:
                raise ValueError("여기 상태는 닫힌껍질 RHF/RKS singlet 응답 계산을 지원합니다.")
            if self.task == "tdhf" and self.method != "HF":
                raise ValueError("TDHF에는 HF 기준을 선택하세요.")
            if self.task == "tddft" and self.method != "DFT":
                raise ValueError("TDDFT에는 DFT 기준을 선택하세요. HF 응답은 TDHF입니다.")
            if self.method == "DFT" and self.functional.upper() not in {"PBE", "PBE0", "B3LYP"}:
                raise ValueError("여기 상태 검증 경로는 PBE, PBE0, B3LYP입니다.")
        if self.task == "frequencies":
            if self.domain != "molecule" or self.method not in {"HF", "DFT"} or self.ecp:
                raise ValueError("조화 진동은 ECP 없는 HF/KS 분자를 지원합니다.")
            if self.method == "DFT" and self.functional.upper() not in {"PBE", "PBE0", "B3LYP"}:
                raise ValueError("진동수의 DFT 경로는 PBE, PBE0, B3LYP입니다.")
            if len(self.atoms) < 2 or len(self.atoms) > 30:
                raise ValueError("조화 진동은 2~30원자 분자에서 지원합니다.")
        elif self.ir_intensities and self.task != "volume":
            raise ValueError("IR 세기는 조화 진동 작업에서만 요청할 수 있습니다.")
        if self.task == "optimize" and self.method == "DFT" and self.functional.upper() not in {"PBE", "PBE0", "B3LYP"}:
            raise ValueError("DFT 최적화 검증 경로는 PBE, PBE0, B3LYP입니다.")
        if self.task == "educational_rhf" and (self.method != "HF" or self.spin or not self.restricted or self.ecp):
            raise ValueError("교육용 RHF는 ECP 없는 닫힌껍질 HF 계산입니다.")
        if self.task == "volume":
            if not self.parent_job_id or self.volume is None:
                raise ValueError("격자 생성에는 원본 작업과 요청이 필요합니다.")
            UUID(self.parent_job_id)
        elif self.parent_job_id is not None or self.volume is not None:
            raise ValueError("원본 작업 지정은 격자 생성에서만 사용합니다.")
        return self
