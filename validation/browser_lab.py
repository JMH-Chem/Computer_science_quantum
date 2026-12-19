"""Run the shipped TypeScript calculators in Node 24 and compare to PySCF."""

import json
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from pyscf import fci, gto, lib, scf
from scipy.optimize import minimize_scalar

from quantum_lab.engines import molecular
from quantum_lab.experiment_science import WATER_ANGLES, build_specs

ROOT = Path(__file__).resolve().parents[1]
DISTANCES = [0.3, 0.403, 0.5, 0.71223, 0.74, 0.9531, 1.246, 1.9, 2.15, 2.995, 3.0]
MOLECULES = {
    "H2": "H 0 0 0; H 0 0 0.95",
    "H2O": "O 0 0 0; H 0 -.757 .587; H 0 .757 .587",
    "H2O rotated, translated": "O 2 -3 4; H 1.243 -2.413 4; H 2.757 -2.413 4",
    "H2O skew": "O .03 -.01 .09; H -.74 .11 .57; H .86 -.24 .48",
    "CH4": "C 0 0 0; H .63 .63 .63; H -.63 -.63 .63; H -.63 .63 -.63; H .63 -.63 -.63",
    "NH3": "N 0 0 .117; H 0 .937 -.273; H .812 -.469 -.273; H -.812 -.469 -.273",
    "N2": "N 0 0 0; N 0 0 1.1",
    "HF": "F 0 0 0; H .15 .102 .91",
    "CO": "C 0 0 0; O 0 0 1.13",
    "CO2": "C 0 0 0; O 0 0 -1.16; O 0 0 1.16",
    "LiH": "Li 0 0 0; H 0 0 1.60",
    "BeH2": "Be 0 0 0; H 0 0 1.33; H 0 0 -1.33",
    "BH3": "B 0 0 0; H 0 1.19 0; H 1.03 -.595 0; H -1.03 -.595 0",
    "He": "He 0 0 0",
    "Ne": "Ne 0 0 0",
}

PROGRAM = r"""
import {readFileSync} from "node:fs";
import {runRHF} from "./frontend/src/browserLab/rhf.ts";
import {hydrogen,hydrogenMinimum,emission} from "./frontend/src/browserLab/hydrogen.ts";
import {readGeometry,toXYZ,waterAngles,waterGeometry} from "./frontend/src/browserLab/geometry.ts";
import assert from "node:assert/strict";
const {distances,molecules} = JSON.parse(readFileSync(0,"utf8"));
const runs = {};
for(const [key,coords] of Object.entries(molecules)){
  const input=coords.replaceAll(";","\n");
  const parsed=readGeometry(input);
  assert.deepEqual(readGeometry(toXYZ(parsed.atoms)),parsed);
  runs[key]=runRHF(input);
}
for(const invalid of ["", "H 0 0 0","H 0 0 0\nH 0 0 0","H 0 0 0\nH NaN 0 0",
   "2\nH 0 0 0\nH 0 0 1","Fe 0 0 0","He 0 0 0x10","He 0 0 1e400",
   "C 0 0 0\nC 1 0 0\nC 2 0 0\nC 3 0 0", "He 0 0 0\n".repeat(9)])
  assert.throws(()=>runRHF(invalid));
for(const d of [0,-1,NaN,3.1]) assert.throws(()=>hydrogen(d));
for(const [i,j] of [[3,3],[4,0],[0,2],[2.5,1],[13,3]])assert.throws(()=>emission(i,j));
console.log(JSON.stringify({
  runs,points:distances.map(hydrogen),
  water:waterAngles.map(angle=>{
    const input=waterGeometry(angle,0.9572);
    return {angle,atoms:readGeometry(input).atoms,...runRHF(input)};
  }),
  minima:["rhf","fci"].map(hydrogenMinimum),
  spectrum:[emission(3,2),emission(2,1),emission(5,3)]
}));
"""


def reference(atom):
    mol = gto.M(atom=atom, basis="sto-3g", verbose=0)
    mf = scf.RHF(mol).run(conv_tol=1e-13, conv_tol_grad=1e-9)
    if not mf.converged:
        raise RuntimeError(f"PySCF failed to converge on {atom}")
    return mf


def curve(distance, method):
    mf = reference(f"H 0 0 0; H 0 0 {distance}")
    if method == "rhf":
        return mf.e_tot
    ci = fci.FCI(mf)
    energy = ci.kernel()[0]
    if not ci.converged:
        raise RuntimeError(f"FCI failed at {distance}")
    return energy


def check_water_series(rows):
    """Use the installed BSE engine as well as the matched built-in PySCF basis."""
    specs = build_specs("water_angle_v1", "Water cross-check")
    energy, dipole, matched = [], [], []
    with TemporaryDirectory() as root:
        for row, angle, spec in zip(rows, WATER_ANGLES, specs, strict=True):
            assert row["angle"] == angle and row["atoms"] == spec["atoms"]
            installed = molecular.run(spec, lambda *_: None, Path(root) / str(angle))
            assert installed["converged"] and row["residual"] < 1e-8
            energy.append(abs(installed["energy_hartree"] - row["energy"]))
            dipole.append(abs(np.linalg.norm(installed["dipole_debye"]) - row["dipoleDebye"]))
            mf = reference([(a["symbol"], a["position"]) for a in spec["atoms"]])
            matched.append(abs(mf.e_tot - row["energy"]))
            assert abs(np.linalg.norm(mf.dip_moment(verbose=0)) - row["dipoleDebye"]) < 1e-6
    print(f"Water (8 angles), PySCF built-in STO-3G: max |ΔE| {max(matched):.6g} Eh")
    print(f"Water (8 angles), installed BSE STO-3G: max |ΔE| {max(energy):.6g} Eh, |Δμ| {max(dipole):.6g} D")
    assert max(matched) < 1e-8 and max(energy) < 1e-7 and max(dipole) < 5e-6
    assert min(rows, key=lambda row: row["energy"])["angle"] == 100
    assert rows[-1]["dipoleDebye"] < 1e-8
    assert all(a["dipoleDebye"] > b["dipoleDebye"] for a, b in zip(rows, rows[1:]))


def check():
    lib.num_threads(1)
    result = json.loads(
        subprocess.run(
            ["node", "--input-type=module", "-e", PROGRAM],
            cwd=ROOT,
            check=True,
            input=json.dumps(dict(distances=DISTANCES, molecules=MOLECULES)),
            text=True,
            capture_output=True,
        ).stdout
    )
    deltas, dipoles, orbitals = [], [], []
    for name, molecule in MOLECULES.items():
        mf = reference(molecule)
        run = result["runs"][name]
        deltas.append(abs(run["energy"] - mf.e_tot))
        dipoles.append(abs(run["dipoleDebye"] - np.linalg.norm(mf.dip_moment(verbose=0))))
        orbitals.append(np.max(np.abs(mf.mo_energy - run["orbitals"])))
        print(f"{name} |ΔE| = {deltas[-1]:.3g} Eh, |Δμ| = {dipoles[-1]:.3g} D")
        assert run["residual"] < 1e-8 and run["electrons"] == mf.mol.nelectron
    assert max(deltas) < 1e-8 and max(dipoles) < 1e-6 and max(orbitals) < 1e-6
    check_water_series(result["water"])

    for method, minimum in zip(("rhf", "fci"), result["minima"], strict=True):
        errors = [
            abs(curve(d, method) - run[method]) for d, run in zip(DISTANCES, result["points"], strict=True)
        ]
        opt = minimize_scalar(curve, bounds=(0.3, 3), method="bounded", args=(method,))
        print(f"H2 {method} max |ΔE| = {max(errors):.3g} Eh, minimum {opt.x:.6f} Å")
        assert max(errors) < 1e-8 and opt.success
        assert abs(opt.x - minimum["distance"]) < 1e-5
        assert abs(opt.fun - minimum[method]) < 1e-9
    for line, wavelength in zip(result["spectrum"], [656.47, 121.57, 1282.17], strict=True):
        assert abs(line["nm"] - wavelength) < 0.02
        assert abs(line["nm"] * line["eV"] - 1239.841984) < 1e-5


if __name__ == "__main__":
    check()
