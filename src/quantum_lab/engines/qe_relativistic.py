"""QE single-point PBE+U and nonmagnetic spin-orbit input and XML verification."""

from __future__ import annotations

import math
import re
from pathlib import Path
from xml.etree import ElementTree as ET

from ase.units import create_units

from ..qe_relativistic import QeRelativisticOptions

_UNITS = create_units("2006")


def _tags(source: str, name: str):
    """Read selected UPF tags independently of non-XML text in PP_INFO."""
    for match in re.finditer(rf"<{name}(?:\.\d+)?\b[^>]*>", source):
        opening = match.group()
        try:
            yield ET.fromstring(opening if opening.endswith("/>") else opening[:-1] + "/>").attrib
        except ET.ParseError as error:
            raise ValueError(f"UPF {name} 정보를 확인할 수 없습니다.") from error


def _has_3d(text):
    wfc = re.search(r"<PP_PSWFC\b[^>]*>(.*?)</PP_PSWFC>", text, re.S)
    if not wfc:
        return False
    if re.search(r"^\s*3D\s+2\s+[\d.EeDd+\-]+\s+Wavefunction\b", wfc[1], re.M | re.I):
        return True
    return any(node.get("label", "").strip().lower() == "3d" and node.get("l", "").strip() == "2"
               for node in _tags(wfc[1], "PP_CHI"))


def _has_spin_orbit(text):
    header = next(_tags(text, "PP_HEADER"), {})
    if (header.get("relativistic", "").strip().lower() != "full"
            or header.get("has_so", "").strip().lower() not in {"t", "true", ".true.", "1"}):
        return False
    block = re.search(r"<PP_SPIN_ORB\b[^>]*>(.*?)</PP_SPIN_ORB>", text, re.S)
    if not block:
        return False
    try:
        projectors = list(_tags(block[1], "PP_RELBETA"))
        if len(projectors) != int(header.get("number_of_proj", 0)):
            return False
        channels = set()
        for node in projectors:
            l_value = int(node["lll"])
            j_value = float(node["jjj"].replace("D", "E").replace("d", "e"))
            if l_value < 0 or j_value < 0 or abs(j_value - l_value) != .5:
                return False
            channels.add((l_value, j_value))
        return any(l_value > 0 and (l_value, l_value + .5) in channels
                   and (l_value, l_value - .5) in channels for l_value, _ in channels)
    except (KeyError, ValueError):
        return False


def validate_pseudos(options: QeRelativisticOptions, paths: dict[str, Path]):
    """Check the actual UPFs copied for this run before invoking pw.x."""
    for symbol, path in paths.items():
        if options.kind == "hubbard" and symbol != options.element:
            continue
        source = re.sub(r"<!--.*?-->", "", path.read_text(encoding="utf-8", errors="replace"), flags=re.S)
        if options.kind == "hubbard" and not _has_3d(source):
            raise ValueError(f"{symbol}.UPF에 3d 원자 파동함수(PP_PSWFC)가 없습니다.")
        if options.kind == "soc" and not _has_spin_orbit(source):
            raise ValueError(f"{symbol}.UPF에 완전 상대론적 UPF 2와 j 분리 투영자가 필요합니다.")


def _types(options, symbols, labels):
    # The indices must match ATOMIC_SPECIES, including separate spin seeds.
    kinds = dict(zip(labels, symbols, strict=True))
    return [(i, label) for i, (label, symbol) in enumerate(kinds.items(), 1) if symbol == options.element]


def configure(options, symbols, labels, system):
    if options.kind == "soc":
        system.pop("nspin", None)
        system.update(noncolin=True, lspinorb=True)
        return None
    kinds = _types(options, symbols, labels)
    if options.syntax == "modern":
        return ["HUBBARD (atomic)", *(f"U {label}-3d {options.u_ev}" for _, label in kinds)]
    system.update(lda_plus_u=True, lda_plus_u_kind=0, u_projection_type="atomic")
    for i, _ in kinds:
        system[f"hubbard_u({i})"] = options.u_ev
    return None


def _spin_flags(output):
    for path in ("band_structure", "magnetization"):
        flags = [output.findtext(f"{path}/{key}", "").strip().lower()
                 for key in ("noncolin", "spinorbit", "lsda")]
        if flags[0] not in {"true", "1"} or flags[1] not in {"true", "1"} or flags[2] not in {"false", "0"}:
            raise ValueError("QE XML 출력에서 비공선 스핀·궤도 결합 계산을 확인할 수 없습니다.")


def check_version(options, version):
    version_pair = re.match(r"(\d+)\.(\d+)", version)
    if not version_pair:
        raise ValueError("DFT+U의 XML 단위 확인에 필요한 QE 버전을 읽을 수 없습니다.")
    release = tuple(map(int, version_pair.groups()))
    if release < (6, 7):
        raise ValueError("DFT+U는 QE 6.7 이상을 지원합니다.")
    modern = release >= (7, 1)
    if modern != (options.syntax == "modern"):
        form = "QE 7.1 이상 · HUBBARD 카드" if modern else "QE 6.7~7.0 · SYSTEM"
        raise ValueError(f"검출한 QE {version}에 맞는 DFT+U 입력 형식({form})을 선택하세요.")
    return modern


def gamma_levels(output, nbnd):
    """Return Γ eigenvalues relative to the Fermi energy only for converged metallic SCF output."""
    if output.findtext("convergence_info/scf_conv/convergence_achieved", "").strip().lower() not in {"true", "1"}:
        return None
    fermi = output.findtext("band_structure/fermi_energy")
    if not fermi:
        return None

    def numbers(text):
        return [float(x.replace("D", "E").replace("d", "e")) for x in text.split()]

    for point in output.findall("band_structure/ks_energies"):
        k = numbers(point.findtext("k_point", ""))
        if len(k) != 3 or not all(abs(v) < 1e-9 for v in k):
            continue
        levels = numbers(point.findtext("eigenvalues", ""))
        ref = numbers(fermi)
        if len(ref) != 1 or len(levels) != nbnd or not all(map(math.isfinite, levels+ref)):
            raise ValueError("QE XML의 Γ점 고유값 수 또는 페르미 에너지가 잘못되었습니다.")
        return [(value - ref[0]) * _UNITS["Hartree"] for value in levels]
    return None


def read_result(options, symbols, labels, version, output):
    if options.kind == "soc":
        _spin_flags(output)
        try:
            nbnd = int(output.findtext("band_structure/nbnd", "0"))
            if nbnd <= 0:
                raise ValueError
        except ValueError as error:
            raise ValueError("QE XML에서 스피너 밴드 수를 확인할 수 없습니다.") from error
        result = {"kind": "soc", "spinor_bands": nbnd, "noncollinear": True, "spin_orbit": True}
        if levels := gamma_levels(output, nbnd):
            result["gamma_relative_fermi_ev"] = levels
        return result
    modern = check_version(options, version)
    dft_u = output.find("dft/dftU")
    if (dft_u is None or dft_u.findtext("U_projection_type", "").strip().lower() != "atomic"
            or dft_u.findtext("lda_plus_u_kind", "").strip() != "0"):
        raise ValueError("QE XML에서 atomic 투영자의 단순화된 DFT+U 계산을 확인할 수 없습니다.")
    expected = {label for _, label in _types(options, symbols, labels)}
    values = {}
    # QE 7.1 changed pw_restart_new's exported Hubbard_U from Ry to Ha.
    for node in dft_u.findall("Hubbard_U"):
        label = node.get("specie", "").strip()
        value = float((node.text or "").replace("D", "E").replace("d", "e"))
        if label not in expected and value == 0:
            continue
        converted = value * _UNITS["Hartree" if modern else "Ry"]
        if (label not in expected or label in values or node.get("label", "").strip().lower() != "3d"
                or not math.isclose(converted, options.u_ev, rel_tol=1e-5, abs_tol=1e-9)):
            raise ValueError("QE XML의 원소·3d 궤도·U 값이 요청한 DFT+U 조건과 일치하지 않습니다.")
        values[label] = converted
    if set(values) != expected:
        raise ValueError("QE XML에 요청한 원자 종류별 U 값이 없습니다.")
    return {"kind": "hubbard", "element": options.element, "orbital": "3d", "projector": "atomic",
            "syntax": options.syntax, "u_ev": options.u_ev, "verified_u_ev": values}
