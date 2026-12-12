"""Run the Si finite-displacement/DFPT and Fe collinear/native PWscf benchmark.

Set QUANTUM_LAB_QE_EXECUTABLE and QUANTUM_LAB_QE_PSEUDO_DIR as for the app.
Install ph.x and dynmat.x beside pw.x or on PATH. Use the two SG15 ONCV 1.2 PBE
files from the pinned source below, named Si.UPF and Fe.UPF. The script creates
a temporary directory, runs the production CLI and independent QE input decks,
prints the comparison as JSON, and exits nonzero if any check fails. Add
--dispersion to check the 16-atom Si supercell against native DFPT at X and L.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np

from quantum_lab.examples import examples

REFERENCE_SOURCE = (
    "https://github.com/MaxGrossmann/mbpt_benchmark/tree/"
    "1f1af6474ecb7b8c3d3bd8318d067022bb5b3019/g0w0_benchmark/pseudo/PBE"
)
HASHES = {
    "Si": "73d21061e1050ef8134ba50a20e61b9d0bcef98d0a9e0a110bbd076e47282eee",
    "Fe": "0f83c0be7f24a0b09323c0f0329438f2b824dd15d48dd4a8201cad405cf9e886",
}


def app(root, name, spec):
    print(f"Quantum Lab CLI: {name}", file=sys.stderr, flush=True)
    path = root / f"{name}.json"
    path.write_text(json.dumps(spec), encoding="utf-8")
    invocation = subprocess.run([sys.executable, "-m", "quantum_lab.cli", "run", str(path), "--json-events",
                                 "--data-dir", str(root / f"app-{name}")], capture_output=True, text=True)
    if invocation.returncode:
        raise RuntimeError(invocation.stdout[-3000:] + invocation.stderr[-3000:])
    summary = json.loads(invocation.stdout.splitlines()[-1])
    if summary["status"] != "succeeded":
        raise RuntimeError(summary)
    return json.loads(Path(summary["result_file"]).read_text())


def native(executable, source, directory):
    print(f"Native {executable.name}: {directory.name}", file=sys.stderr, flush=True)
    deck = directory / f"{executable.name}.in"
    deck.write_text(source, encoding="ascii")
    out = subprocess.run([str(executable), "-in", deck.name], cwd=directory, capture_output=True, text=True)
    if out.returncode or "JOB DONE." not in out.stdout:
        raise RuntimeError(out.stderr[-2000:] + out.stdout[-2000:])
    return out.stdout


def native_scf(pw, root, material, spin=False):
    folder = root / ("native-" + material + ("-spin" if spin else ""))
    folder.mkdir()
    si = material == "Si"
    lattice = ("0 2.72 2.72\n2.72 0 2.72\n2.72 2.72 0" if si else
               "-1.433 1.433 1.433\n1.433 -1.433 1.433\n1.433 1.433 -1.433")
    sites = "Si 0 0 0\nSi 1.36 1.36 1.36" if si else "Fe 0 0 0"
    occupations = ("occupations='fixed'" if si else
                   "occupations='smearing', smearing='gaussian', degauss=0.01469972903")
    magnetization = ", nspin=2, starting_magnetization(1)=0.3" if spin else ""
    native(pw, f"""
&control
 calculation='scf', prefix='ref', outdir='./scratch', pseudo_dir='../pseudos'
/
&system
 ibrav=0, nat={2 if si else 1}, ntyp=1, ecutwfc={40 if si else 60}, ecutrho={160 if si else 240},
 {occupations}{magnetization}
/
&electrons
 conv_thr=2.0d-10, electron_maxstep=120
/
ATOMIC_SPECIES
{material} {28.085 if si else 55.845} {material}.UPF
ATOMIC_POSITIONS angstrom
{sites}
K_POINTS automatic
{'4 4 4' if si else '6 6 6'} 0 0 0
CELL_PARAMETERS angstrom
{lattice}
""", folder)
    output = ET.parse(folder / "scratch/ref.save/data-file-schema.xml").find("output")
    if (output.findtext("dft/functional") != "PBE"
            or output.findtext("convergence_info/scf_conv/convergence_achieved") != "true"):
        raise RuntimeError("Reference PBE SCF did not converge.")
    return folder, output


def check_dispersion(root, spec, directory, output, ph, gamma):
    phonons = app(root, "si-dispersion", spec)["phonons"]
    data = phonons["dispersion"]
    np.testing.assert_allclose(phonons["frequencies_cm1"], gamma, atol=2, rtol=0)
    np.testing.assert_allclose(data["dos"]["integrated_modes_per_cell"], 6, atol=1e-8, rtol=0)
    cell = np.array([[float(x) for x in a.text.split()] for a in output.find("atomic_structure/cell")])
    alat = float(output.find("atomic_structure").attrib["alat"])
    result = {"integrated_modes": data["dos"]["integrated_modes_per_cell"],
              "gamma_fd_asr_cm1": phonons["frequencies_cm1"]}
    for name, q in [("X", [.5, 0., .5]), ("L", [.5, .5, .5])]:
        # ph.x takes Cartesian reciprocal coordinates in units of 2π/alat.
        q_pw = np.linalg.solve(cell, q) * alat
        log = native(ph, f"""Si {name} DFPT
&inputph
 prefix='ref', outdir='./scratch', tr2_ph=1.0d-13, fildyn='si-{name}.dyn', epsil=.false.
/
{" ".join(map(str, q_pw))}
""", directory)
        native_modes = [float(v) for v in re.findall(r"freq\s*\(\s*\d+\).*?=\s*([-+\d.]+)\s*\[cm-1\]", log)]
        index = next(i for i, point in enumerate(data["q_fractional"]) if np.allclose(point, q))
        measured = data["frequencies_cm1"][index]
        # Force errors perturb the eigenvalue (signed squared frequency).
        # Use a common absolute eigenvalue tolerance across branches, about
        # 1 cm^-1 for the 520 cm^-1 optical branch, and also cap soft-mode error.
        fd, dfpt = np.asarray(measured), np.asarray(native_modes)
        eigen_error = np.abs(fd * abs(fd) - dfpt * abs(dfpt))
        np.testing.assert_array_less(eigen_error, 1050.)
        np.testing.assert_allclose(measured, native_modes, atol=5, rtol=0)
        result[name] = {"q_fractional": q, "fd_cm1": measured, "dfpt_cm1": native_modes,
                        "max_eigenvalue_error_cm2": float(eigen_error.max())}
    return result


def benchmark(root, include_dispersion=False):
    binary = shutil.which(os.environ["QUANTUM_LAB_QE_EXECUTABLE"])
    if binary is None:
        raise FileNotFoundError("Configured pw.x was not found.")
    pw = Path(binary).resolve(strict=True)
    source = Path(os.environ["QUANTUM_LAB_QE_PSEUDO_DIR"]).resolve(strict=True)
    pp = root / "pseudos"
    pp.mkdir()
    for symbol, digest in HASHES.items():
        upf = Path(shutil.copyfile(source / f"{symbol}.UPF", pp / f"{symbol}.UPF"))
        if hashlib.sha256(upf.read_bytes()).hexdigest() != digest:
            raise ValueError(f"Benchmark needs {symbol} ONCV PBE 1.2 from {REFERENCE_SOURCE}")
    # Use the same frozen pseudopotential files in the native and application runs.
    os.environ.update(QUANTUM_LAB_QE_EXECUTABLE=str(pw), QUANTUM_LAB_QE_PSEUDO_DIR=str(pp))
    programs = {}
    for name in ("ph.x", "dynmat.x"):
        found = shutil.which(name, path=str(pw.parent) + os.pathsep + os.environ.get("PATH", ""))
        if not found:
            raise FileNotFoundError(name)
        programs[name] = Path(found)
    cases = {e["id"]: e["spec"] for e in examples()}
    si, fm = cases["silicon_phonons"], cases["iron_magnetic"]
    nm = {k: v for k, v in fm.items() if k != "qe_starting_magnetizations"}
    app_si = app(root, "si", si)
    app_fm, app_nm = app(root, "fe-fm", fm), app(root, "fe-nm", nm)
    directory, si_output = native_scf(pw, root, "Si")
    native(programs["ph.x"], """Si Gamma DFPT
&inputph
 prefix='ref', outdir='./scratch', tr2_ph=1.0d-13, fildyn='si.dyn', epsil=.false.
/
0.0 0.0 0.0
""", directory)
    native(programs["dynmat.x"], "&input\n fildyn='si.dyn', asr='crystal', filout='si.modes'\n/\n", directory)
    normal_modes = (directory / "si.modes").read_text()
    native_cm1 = [float(v) for v in re.findall(r"freq\s*\(\s*\d+\).*?=\s*([-+\d.]+)\s*\[cm-1\]", normal_modes)]
    measured = app_si["phonons"]["frequencies_cm1"]
    if len(native_cm1) != 6:
        raise ValueError("Missing Si DFPT modes.")
    np.testing.assert_allclose(native_cm1, measured, atol=1., rtol=0)
    np.testing.assert_allclose(measured[:3], [0]*3, atol=.01, rtol=0)
    if not (app_si["phonons"]["stationary"] and app_si["phonons"]["displaced_calculations"] == 12):
        raise ValueError("Si reference structure or displacement count differs.")
    _, native_fm = native_scf(pw, root, "Fe", spin=True)
    _, native_nm = native_scf(pw, root, "Fe")
    actual = [app_fm["energy_hartree"], app_fm["magnetism"]["total_magnetization_mu_b"],
              app_fm["magnetism"]["absolute_magnetization_mu_b"]]
    native_moments = [float(native_fm.findtext("magnetization/total")), float(native_fm.findtext("magnetization/absolute"))]
    np.testing.assert_allclose(actual[0], float(native_fm.findtext("total_energy/etot")), atol=1e-7, rtol=0)
    np.testing.assert_allclose(actual[1:], native_moments, atol=1e-4, rtol=0)
    np.testing.assert_allclose(app_nm["energy_hartree"], float(native_nm.findtext("total_energy/etot")),
                               atol=1e-7, rtol=0)
    if not (actual[0] < app_nm["energy_hartree"] and actual[1] > 1):
        raise ValueError("Expected a lower-energy polarized solution for this Fe benchmark.")
    extra = {}
    if include_dispersion:
        extra["dispersion"] = check_dispersion(root, {**si, "phonon_supercell": 2}, directory, si_output,
                                               programs["ph.x"], native_cm1)
    return {**extra, "qe_version": app_si["engine"]["version"], "upf_source": REFERENCE_SOURCE, "upf_sha256": HASHES,
            "si_fd_asr_cm1": measured, "si_dfpt_asr_cm1": native_cm1,
            "fe_fm_energy_hartree": actual[0], "fe_nonmagnetic_energy_hartree": app_nm["energy_hartree"],
            "fe_magnetization_mu_b": actual[1], "fe_absolute_magnetization_mu_b": actual[2]}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dispersion", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="quantum-lab-qe-check-") as temporary:
        print(json.dumps(benchmark(Path(temporary), args.dispersion), indent=2))
