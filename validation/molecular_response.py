"""Additional same-basis comparisons for DMRG and real-time molecular response.

Run as an optional check with the dmrg dependency group. The linear-response
reference uses PySCF's eigensolver with the same basis and grid as the time trace.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
from pyscf import dft, gto, mcscf, scf

from quantum_lab.engines.analysis import run
from quantum_lab.engines.molecular import HARTREE_EV
from quantum_lab.examples import examples


def calculate(example, **settings):
    source = next(e["spec"] for e in examples() if e["id"] == example)
    spec = {**source, **settings}
    with TemporaryDirectory() as directory:
        root = Path(directory)
        result = run(spec, lambda *_: None, root)
        basis = json.loads((root/"basis.json").read_text())["resolved_pyscf_basis"]
    if not result["converged"]:
        raise RuntimeError("The numerical comparison requires convergence.")
    mol = gto.M(atom=[(a["symbol"], a["position"]) for a in spec["atoms"]], basis=basis, verbose=0)
    return mol, spec, result["analysis"]


def chain():
    atoms = [dict(symbol="H", position=[0, 0, i*1.3]) for i in range(6)]
    options = dict(kind="dmrg", electrons=6, orbitals=6, bond_dimension=64, sweeps=10)
    mol, _, data = calculate("water_dmrg", atoms=atoms, analysis=options)
    mf = scf.RHF(mol).run(conv_tol=1e-10)
    reference = mcscf.CASCI(mf, 6, 6)
    exact = reference.kernel()[0]
    delta = abs(exact-data["energy_hartree"])
    print(f"H6 DMRG vs CASCI(6,6) |ΔE| = {delta:.6g} Eh")
    if not mf.converged or not reference.converged or not delta < 1e-8:
        raise RuntimeError("H6 active-space comparison failed.")


def dipole(xc):
    mol, spec, data = calculate("h2_realtime", functional=xc,
                                analysis=dict(kind="real_time", steps=1024, dt_au=.1))
    mf = dft.RKS(mol)
    mf.xc = xc
    mf.grids.level = spec["grid_level"]
    mf.kernel()
    td = mf.TDDFT()
    td.nstates = 1
    root = td.kernel()[0][0]*HARTREE_EV
    spectrum = data["spectrum"]
    peak = spectrum["energy_ev"][np.argmax(spectrum["strength_per_ev"])]
    print(f"H2 {xc} RT peak {peak:.6f} eV, linear response {root:.6f} eV, h/T {data['resolution_ev']:.4f} eV")
    # A single dipole-allowed transition is isolated in this minimal basis.
    if not mf.converged or not td.converged[0] or not abs(peak-root) < .15:
        raise RuntimeError(f"{xc} response comparison failed.")


if __name__ == "__main__":
    chain()
    for functional in ("PBE", "PBE0", "B3LYP"):
        dipole(functional)
