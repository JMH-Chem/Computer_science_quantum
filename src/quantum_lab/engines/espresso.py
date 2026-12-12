"""Local, opt-in Quantum ESPRESSO PWscf adapter for periodic PBE calculations."""
from __future__ import annotations

import hashlib
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from contextlib import contextmanager
from pathlib import Path
from threading import current_thread, main_thread
from typing import Callable

import numpy as np
from ase import Atoms
from ase.data import atomic_numbers
from ase.io.espresso import write_espresso_in
from ase.units import create_units

from ..models import QE_DEFAULT_ECUTRHO_RY, QE_DEFAULT_ECUTWFC_RY, JobSpec
from . import qe_relativistic
from .periodic_analysis import crystal_properties

EXECUTABLE_ENV = "QUANTUM_LAB_QE_EXECUTABLE"
PSEUDO_ENV = "QUANTUM_LAB_QE_PSEUDO_DIR"
_CALCULATIONS = {"single_point": "scf", "cell_optimize": "vc-relax", "molecular_dynamics": "md"}
_UNITS = create_units("2006")  # Same conversion convention as ASE's Espresso reader.
_QE_TIME_FS = 2 * _UNITS["_aut"] * 1e15  # Rydberg atomic time is twice Hartree atomic time.
_QE_NUMBER = r"[+\-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eEdD][+\-]?\d+)?"
_TOTAL_ENERGY = re.compile(rf"^\s*!?\s*total energy\s*=\s*({_QE_NUMBER})\s+Ry\b", re.IGNORECASE)


def _configured() -> tuple[Path | None, Path | None]:
    executable = shutil.which(os.environ.get(EXECUTABLE_ENV, ""))
    directory = os.environ.get(PSEUDO_ENV)
    pseudos = Path(directory).expanduser() if directory else None
    if pseudos is not None and (not pseudos.is_dir() or not os.access(pseudos, os.R_OK | os.X_OK)):
        pseudos = None
    return (Path(executable).resolve() if executable else None, pseudos)


def availability() -> dict:
    """Check explicit local configuration; never return host paths or env values."""
    executable, pseudos = _configured()
    missing = [key for key, value in ((EXECUTABLE_ENV, executable), (PSEUDO_ENV, pseudos)) if value is None]
    return {
        "available": not missing,
        "missing": missing,
        "reason": "로컬 pw.x와 PBE UPF 디렉터리를 설정하세요." if missing else None,
    }


def _sha256(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def _upf_identity(path: Path, symbol: str) -> dict:
    # UPF 1 is a labelled text format. Even UPF 2 can contain unescaped text
    # outside PP_HEADER, so read the header independently of the payload.
    text = path.read_text(encoding="utf-8", errors="replace")
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    opening = re.search(r"<PP_HEADER\b[^>]*>", text)
    if not opening:
        raise ValueError(f"{path.name}에서 UPF PP_HEADER를 찾을 수 없습니다.")
    try:
        tag = opening.group()
        if re.fullmatch(r"<PP_HEADER\s*>", tag):
            header = text[opening.end():].split("</PP_HEADER>", 1)[0]
            element = re.search(r"^\s*([a-zA-Z]{1,2})\s+Element\b", header, re.I | re.M)
            valence = re.search(rf"^\s*({_QE_NUMBER})\s+Z\s*valence\b", header, re.I | re.M)
            if not element or not valence:
                raise ValueError
            actual, electrons = element[1], _number(valence[1])
        else:
            node = ET.fromstring(tag if tag.endswith("/>") else tag + "</PP_HEADER>")
            actual = node.attrib["element"].strip()
            electrons = _number(node.attrib["z_valence"])
    except (ET.ParseError, KeyError, ValueError) as exc:
        raise ValueError(f"{path.name}의 UPF 원소와 가전자 수를 확인할 수 없습니다.") from exc
    if actual.capitalize() != symbol:
        raise ValueError(f"{path.name}의 UPF 원소는 {actual}입니다. {symbol}의 파일을 지정하세요.")
    if not 0 < electrons <= atomic_numbers[symbol]:
        raise ValueError(f"{path.name}의 UPF 가전자 수가 유효하지 않습니다.")
    return {"element": symbol, "z_valence": electrons}


def _prepare_pseudos(symbols: list[str], source: Path, target: Path) -> tuple[dict, dict]:
    filenames, provenance = {}, {}
    target.mkdir()
    for symbol in dict.fromkeys(symbols):
        filename = f"{symbol}.UPF"
        source_file = source / filename
        if not source_file.is_file() or not os.access(source_file, os.R_OK):
            raise ValueError(f"Quantum ESPRESSO에 읽을 수 있는 {filename} 파일이 필요합니다.")
        # Freeze the actual input used by pw.x without placing the UPF in the exported job artifacts.
        copy = Path(shutil.copyfile(source_file, target / filename))
        filenames[symbol] = filename
        provenance[symbol] = {"file": filename, "sha256": _sha256(copy), **_upf_identity(copy, symbol)}
    return filenames, provenance


def _write_input(path: Path, spec: JobSpec, atoms: Atoms, pseudos: dict) -> dict:
    task = spec.task
    wfc = spec.qe_ecutwfc_ry or QE_DEFAULT_ECUTWFC_RY
    rho = spec.qe_ecutrho_ry or QE_DEFAULT_ECUTRHO_RY
    smearing = spec.qe_smearing_ev
    control = {
        "calculation": _CALCULATIONS[task], "prefix": "quantum-lab", "outdir": "./scratch",
        "pseudo_dir": "./pseudos", "verbosity": "low", "disk_io": "low", "tprnfor": True, "tstress": True,
    }
    # QE reads XC from the UPF; the parsed output is checked to require PBE.
    system = {"ecutwfc": wfc, "ecutrho": rho, "occupations": "fixed", "nspin": 1}
    seeds = spec.qe_starting_magnetizations
    if seeds is not None:
        _site_labels(atoms.get_chemical_symbols(), seeds)
        atoms = atoms.copy()
        # ASE groups (element, initial value) into QE atom types. Pass QE fractions verbatim.
        atoms.set_initial_magnetic_moments(seeds)
        system["nspin"] = 2
    if smearing is not None:
        system.update(occupations="smearing", smearing="gaussian", degauss=smearing / _UNITS["Ry"])
    data = {
        "control": control, "system": system,
        "electrons": {"conv_thr": 2 * spec.conv_tol, "electron_maxstep": spec.max_cycle},
    }
    provenance = {
        "functional": "PBE", "basis": "plane waves", "ecutwfc_ry": wfc, "ecutrho_ry": rho,
        "conv_thr_ry": 2 * spec.conv_tol, "electron_maxstep": spec.max_cycle,
        "occupations": "gaussian smearing" if smearing is not None else "fixed",
        "smearing_ev": smearing, "kmesh": list(spec.kmesh), "kpoint_offset": [0, 0, 0],
        "boundary": "3D periodic supercell",
    }
    if seeds is not None:
        provenance.update(nspin=2, starting_magnetization_fractions=list(seeds))
    cards = None
    if options := spec.qe_relativistic:
        symbols = atoms.get_chemical_symbols()
        cards = qe_relativistic.configure(options, symbols, _site_labels(symbols, seeds), system)
        provenance["qe_relativistic"] = options.model_dump(exclude_none=True)
    if task == "cell_optimize":
        # Use explicitly recorded zero pressure and BFGS stopping criteria in QE's Ry/Bohr units.
        control.update(nstep=spec.max_steps, etot_conv_thr=1e-4, forc_conv_thr=1e-3)
        data["ions"] = {"ion_dynamics": "bfgs"}
        data["cell"] = {"cell_dynamics": "bfgs", "press": 0.0, "press_conv_thr": 0.5}
        provenance.update(nstep=spec.max_steps, etot_conv_thr_ry=1e-4, forc_conv_thr_ry_bohr=1e-3,
                          pressure_kbar=0.0, press_conv_thr_kbar=0.5)
    elif task == "molecular_dynamics":
        steps, dt = spec.qe_md_steps or 10, spec.qe_md_timestep_fs or 0.5
        control.update(nstep=steps, dt=dt / _QE_TIME_FS)
        data["ions"] = {"ion_dynamics": "verlet", "ion_velocities": "from_input",
                        "ion_temperature": "not_controlled"}
        cards = ["ATOMIC_VELOCITIES", *(f"{symbol} 0.0 0.0 0.0" for symbol in atoms.get_chemical_symbols())]
        provenance.update(nstep=steps, timestep_fs=dt, integrator="Verlet",
                          ensemble="NVE, fixed cell", initial_velocities="zero")
    with path.open("w", encoding="utf-8") as stream:
        write_espresso_in(stream, atoms, input_data=data, pseudopotentials=pseudos,
                          rescale_magmom_fac=1.0, kpts=None if spec.kmesh == (1, 1, 1) else spec.kmesh, additional_cards=cards)
    return provenance


def _launch(executable: Path, input_file: Path, output_file: Path, scratch: Path,
            emit: Callable[[str, dict], None]) -> tuple[int, int]:
    # The child stays in the worker's process group, which the scheduler terminates on cancellation.
    command = [str(executable), "-in", str(input_file)]
    if sys.platform.startswith("linux"):
        command = [sys.executable, "-m", __name__, str(os.getpid()), *command]
    environment = {**os.environ, "GFORTRAN_UNBUFFERED_ALL": "yes"}
    last_energy = None
    iterations = 0
    with output_file.open("w", encoding="utf-8") as log, subprocess.Popen(
        command, cwd=scratch, env=environment, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL, encoding="utf-8", errors="replace", bufsize=1,
    ) as process:
        try:
            assert process.stdout is not None
            for line in process.stdout:
                log.write(line)
                match = _TOTAL_ENERGY.match(line)
                if match:
                    energy = _number(match[1]) / 2
                    iterations += 1
                    emit("scf_iteration", {"iteration": iterations, "energy_hartree": energy,
                                           "delta_energy": None if last_energy is None else energy - last_energy,
                                           "gradient_norm": None, "density_change": None})
                    last_energy = energy
        except BaseException:
            process.terminate()
            raise
        return process.wait(), iterations


def _number(value: str) -> float:
    number = float(value.replace("D", "E").replace("d", "e"))
    if not math.isfinite(number):
        raise ValueError("Quantum ESPRESSO 출력에 유한하지 않은 값이 있습니다.")
    return number


def _array(text: str, shape: tuple[int, ...]) -> np.ndarray:
    return np.array([_number(value) for value in text.split()]).reshape(shape)


def _site_labels(symbols: list[str], fractions: list[float] | None) -> list[str]:
    if fractions is None:
        return symbols
    # ASE assigns distinct QE kinds in first occurrence order within each chemical element.
    types: dict[str, dict[float, str]] = {}
    labels = []
    for symbol, fraction in zip(symbols, fractions, strict=True):
        by_fraction = types.setdefault(symbol, {})
        if fraction not in by_fraction:
            label = f"{symbol}{len(by_fraction)}" if by_fraction else symbol
            if len(label) > 3:
                raise ValueError("Quantum ESPRESSO 원자 종류 이름은 3자까지 가능합니다. 같은 원소의 서로 다른 초기 자화를 줄이세요.")
            by_fraction[fraction] = label
        labels.append(by_fraction[fraction])
    return labels


def _geometry(node: ET.Element, symbols: list[str], labels: list[str]) -> dict:
    positions = node.findall("atomic_structure/atomic_positions/atom")
    if [atom.get("name") for atom in positions] != labels:
        raise ValueError("Quantum ESPRESSO 출력의 원자 종류 또는 순서가 입력과 다릅니다.")
    atoms = [{"symbol": symbol, "position": (_array(atom.text or "", (3,)) * _UNITS["Bohr"]).tolist()}
             for symbol, atom in zip(symbols, positions, strict=True)]
    lattice = [(_array(node.findtext(f"atomic_structure/cell/a{i}", ""), (3,)) * _UNITS["Bohr"]).tolist()
               for i in range(1, 4)]
    return {"atoms": atoms, "lattice": lattice}


def _observation(node: ET.Element, symbols: list[str], labels: list[str]) -> dict:
    observation = {**_geometry(node, symbols, labels), "energy_hartree": _number(node.findtext("total_energy/etot", ""))}
    force = node.findtext("forces")
    if force:
        observation["forces_ev_angstrom"] = (
            _array(force, (len(symbols), 3)) * _UNITS["Hartree"] / _UNITS["Bohr"]
        ).tolist()
    stress = node.findtext("stress")
    if stress:
        tensor = _array(stress, (3, 3))
        # PWscf prints compressive stress; return ASE Voigt convention (positive tension).
        voigt = -tensor.flat[[0, 4, 8, 5, 2, 1]] * _UNITS["Hartree"] / _UNITS["Bohr"]**3
        observation["stress_ev_angstrom3"] = voigt.tolist()
    return observation


def _xml_true(node: ET.Element, path: str) -> bool:
    return node.findtext(path, "").strip().lower() in {"true", "1"}


def _to_result(xml_path: Path, spec: JobSpec, version: str, observations: int, provenance: dict) -> dict:
    xml = ET.parse(xml_path).getroot()
    output = xml.find("output")
    if output is None:
        raise ValueError("Quantum ESPRESSO XML에 계산 결과가 없습니다.")
    if output.findtext("dft/functional", "").strip().upper() != "PBE":
        raise ValueError("Quantum ESPRESSO 출력에서 PBE를 확인하지 못했습니다. PBE UPF 파일을 사용하세요.")
    symbols = [atom.symbol for atom in spec.atoms]
    labels = _site_labels(symbols, spec.qe_starting_magnetizations)
    steps = xml.findall("step")
    step_frames = [{"step": int(step.get("n_step", "0")), **_observation(step, symbols, labels)} for step in steps]
    scf = _xml_true(output, "convergence_info/scf_conv/convergence_achieved")
    all_scf = scf and all(_xml_true(step, "scf_conv/convergence_achieved") for step in steps)
    result = {**_observation(output, symbols, labels), "converged": scf, "scf_converged": scf, "method": "DFT",
              "task": spec.task, "engine": {"name": "Quantum ESPRESSO PWscf", "version": version},
              "iteration_count": observations, "kmesh": list(spec.kmesh), "provenance": provenance,
              "analysis_artifacts": ["pw.in", "pw.out", "pw.schema.xml"],
              "warnings": ["표면·결함 입력은 지정된 3차원 주기 초격자로 계산됩니다. 진공 간격과 유한 크기를 별도로 확인하세요."],
              "units": {"energy": "hartree", "coordinates": "angstrom", "forces": "eV/angstrom",
                        "stress": "eV/angstrom^3, Voigt xx yy zz yz xz xy, positive tension"}}
    if spec.qe_relativistic:
        result["qe_relativistic"] = qe_relativistic.read_result(
            spec.qe_relativistic, symbols, labels, version, output
        )
    if spec.qe_starting_magnetizations is not None and not scf:
        result["warnings"].append("스핀 분극 SCF가 수렴하지 않아 최종 자기모멘트를 제공할 수 없습니다.")
    if spec.qe_starting_magnetizations is not None and scf:
        if (not _xml_true(output, "magnetization/lsda")
                or output.findtext("magnetization/noncolin", "").strip().lower() not in {"false", "0"}):
            raise ValueError("Quantum ESPRESSO XML에서 공선 스핀 분극 계산을 확인할 수 없습니다.")
        total = _number(output.findtext("magnetization/total", ""))
        absolute = _number(output.findtext("magnetization/absolute", ""))
        result["magnetism"] = {
            "nspin": 2, "total_magnetization_mu_b": total, "absolute_magnetization_mu_b": absolute,
            "magnetization_mu_b_per_atom": total / len(symbols),
            "starting_fractions": list(spec.qe_starting_magnetizations),
        }
        result["warnings"].append("초기 자화에 따라 서로 다른 자기 상태로 수렴할 수 있습니다. 같은 조건에서 초기값을 바꿔 에너지와 자화를 비교하세요.")
    fermi = output.findtext("band_structure/fermi_energy")
    if fermi is not None and spec.qe_smearing_ev is not None:
        result["fermi_energy_ev"] = _number(fermi) * _UNITS["Hartree"]
        result["warnings"].append("표시 에너지는 Gaussian 스미어링 항을 포함하는 PWscf 총에너지입니다.")
    electrons = output.findtext("band_structure/nelec")
    if electrons is not None:
        result["electron_count"] = _number(electrons)
    if scf and (pseudos := provenance.get("pseudopotentials")):
        expected = sum(pseudos[symbol]["z_valence"] for symbol in symbols)
        if electrons is None or not math.isclose(result["electron_count"], expected, abs_tol=1e-6, rel_tol=0):
            raise ValueError("Quantum ESPRESSO XML의 전자 수와 중성 셀 UPF의 가전자 수 합이 일치하지 않습니다.")
    if spec.task == "cell_optimize":
        ionic = _xml_true(output, "convergence_info/opt_conv/convergence_achieved")
        result.update(converged=all_scf and ionic, cell_optimization_converged=ionic, optimization=step_frames)
    elif spec.task == "molecular_dynamics":
        requested, dt = spec.qe_md_steps or 10, spec.qe_md_timestep_fs or 0.5
        complete = all_scf and [frame["step"] for frame in step_frames] == list(range(1, requested + 1))
        frames = [{**frame, "step": index, "time_fs": index * dt} for index, frame in enumerate(step_frames)]
        if frames:
            # PWscf's terminal geometry has been integrated once beyond its last reported SCF energy.
            result.update({key: value for key, value in frames[-1].items() if key not in {"step", "time_fs"}})
        if complete:
            frames.append({**_geometry(output, symbols, labels), "step": requested, "time_fs": requested * dt,
                           "energy_hartree": None})
        result.update(converged=complete, scf_converged=all_scf,
                      dynamics={"frames": frames, "requested_steps": requested,
                                "completed_steps": len(step_frames), "timestep_fs": dt})
        result["warnings"].append("MD의 마지막 적분 구조에는 새 SCF 에너지가 없으며, 에너지와 연결된 마지막 프레임을 기본 결과로 표시합니다.")
    result["crystal_properties"] = crystal_properties(result, result["energy_hartree"])
    return result


@contextmanager
def _clean_scratch_on_term():
    if current_thread() is not main_thread():
        yield
        return

    def stop(signum, _frame):
        raise SystemExit(128 + signum)

    prior = signal.signal(signal.SIGTERM, stop)
    try:
        yield
    finally:
        signal.signal(signal.SIGTERM, prior)


def run(spec: dict, emit: Callable[[str, dict], None], workdir: Path) -> dict:
    """Run an explicitly configured pw.x. Pseudopotentials are never downloaded."""
    spec = JobSpec.model_validate(spec)
    if spec.crystal_engine != "espresso":
        raise ValueError("Quantum ESPRESSO 계산 엔진을 선택하세요.")
    executable, pseudo_dir = _configured()
    if executable is None or pseudo_dir is None:
        raise ValueError(f"{EXECUTABLE_ENV}와 {PSEUDO_ENV}를 설정하세요.")
    workdir = Path(workdir).resolve()
    workdir.mkdir(parents=True, exist_ok=True)
    atoms = Atoms(symbols=[atom.symbol for atom in spec.atoms], positions=[atom.position for atom in spec.atoms],
                  cell=spec.lattice, pbc=True)
    if np.linalg.det(atoms.cell.array) <= 1e-6:
        raise ValueError("Quantum ESPRESSO에는 오른손 방향의 유효한 단위격자가 필요합니다.")

    with _clean_scratch_on_term(), tempfile.TemporaryDirectory(prefix="pwscf-", dir=workdir) as temporary:
        scratch = Path(temporary)
        filenames, pseudos = _prepare_pseudos(atoms.get_chemical_symbols(), pseudo_dir, scratch / "pseudos")
        if spec.qe_relativistic:
            qe_relativistic.validate_pseudos(
                spec.qe_relativistic, {symbol: scratch / "pseudos" / name for symbol, name in filenames.items()}
            )
        frozen = {"executable_sha256": _sha256(executable), "pseudopotentials": pseudos}

        def calculate(job, structure, output_dir, report):
            return _run_pw(job, structure, output_dir, report, executable, scratch, filenames, frozen)

        if spec.task == "phonons":
            from .phonons import run_gamma

            return run_gamma(spec, atoms, emit, workdir, scratch, calculate)
        return calculate(spec, atoms, workdir, emit)


def _run_pw(spec, atoms, workdir, emit, executable, scratch, filenames, frozen):
    input_file, log_file, xml_file = (workdir / name for name in ("pw.in", "pw.out", "pw.schema.xml"))
    provenance = {**_write_input(input_file, spec, atoms, filenames), **frozen}
    emit("stage", {"name": "scf", "message": "Quantum ESPRESSO 평면파 PBE 계산 중"})
    code, observations = _launch(executable, input_file, log_file, scratch, emit)
    outdir = scratch / "scratch"
    produced_xml = outdir / "quantum-lab.save" / "data-file-schema.xml"
    if produced_xml.is_file():
        shutil.copyfile(produced_xml, xml_file)
    if outdir.exists():
        shutil.rmtree(outdir)  # Every displaced SCF starts independently, with the same frozen UPFs.

    log = log_file.read_text(encoding="utf-8")
    done = "JOB DONE." in log
    version_match = re.search(r"\bProgram PWSCF\s+v\.?\s*([\w.+-]+)", log)
    version = version_match[1] if version_match else "unknown"
    if spec.qe_relativistic and spec.qe_relativistic.kind == "hubbard":
        qe_relativistic.check_version(spec.qe_relativistic, version)
    if not done or not xml_file.is_file():
        raise RuntimeError(f"Quantum ESPRESSO 작업이 완료되지 않았습니다 (종료 코드 {code}). pw.out을 확인하세요.")
    result = _to_result(xml_file, spec, version, observations, provenance)
    if code and result["converged"]:
        raise RuntimeError(f"Quantum ESPRESSO가 종료 코드 {code}를 반환했습니다. pw.out을 확인하세요.")
    return result


if __name__ == "__main__":
    # Linux child lifetime matches its numerical worker even on unexpected worker death.
    import ctypes

    parent = int(sys.argv[1])
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.prctl(1, signal.SIGTERM, 0, 0, 0) != 0:
        raise OSError(ctypes.get_errno(), "Could not set the PWscf parent-death signal.")
    if os.getppid() != parent:
        sys.exit(1)
    os.execv(sys.argv[2], sys.argv[2:])
