"""PWscf 7.1+ check for the two pinned UPFs documented in docs/qe-relativistic.md.

Only the scalar control for this specific diagonal, norm-conserving Au UPF
is constructed here. No pseudopotential conversion is done by the application.
"""

import hashlib
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from xml.etree import ElementTree as ET

import numpy as np
from ase.build import bulk

from quantum_lab.engines import espresso
from quantum_lab.engines.qe_relativistic import gamma_levels

DIGESTS = {
    "Ni": "7f1c19ab3c45648a5ba4f314cc53335311e0fc04cda8502e27150963b21097ae",
    "Au": "e8b3f78ea65c0d38201671b0e3fa62cb6df5eea96dcb6f68ca7c096b18e9d39c",
}


def scalar_control(source, destination):
    """Half the spin trace of the nonlocal potential, retaining *each* radial projector."""
    tree = ET.parse(source)
    root = tree.getroot()
    header = root.find("PP_HEADER")
    dij = root.find("PP_NONLOCAL/PP_DIJ")
    d = np.fromstring(dij.text, sep=" ").reshape(12, 12)
    if header.get("pseudo_type") != "NC" or not np.array_equal(d, np.diag(np.diag(d))):
        raise ValueError("The Au control requires the original diagonal NC projectors.")
    spin = root.find("PP_SPIN_ORB")
    for k in range(len(d)):
        beta = spin.find(f"PP_RELBETA.{k+1}")
        ell, j = int(beta.get("lll")), float(beta.get("jjj"))
        # Tr_spin P_lj / 2 = (2j+1) I_l / (2(2l+1)) by rotational invariance.
        d[k, k] *= (2*j+1)/(2*(2*ell+1))
    dij.text = "\n"+"\n".join(" ".join(f"{v:.16E}" for v in r) for r in d.reshape(-1, 4))+"\n"
    root.remove(spin)
    header.set("relativistic", "scalar")
    header.set("has_so", "F")
    header.set("comment", "Derived Au control: half spin trace of all angular projectors")
    tree.write(destination, encoding="utf-8")


def calculate(root, element, label, options=None):
    cell = bulk(element, "fcc", a={"Ni": 3.52, "Au": 4.08}[element]).cell
    spec = dict(domain="crystal", crystal_engine="espresso", method="DFT", task="single_point",
                atoms=[dict(symbol=element, position=[0, 0, 0])], lattice=cell.array.tolist(), kmesh=[2]*3,
                qe_smearing_ev=.3, qe_ecutwfc_ry=40, qe_ecutrho_ry=180, conv_tol=1e-6,
                qe_starting_magnetizations=[.1] if element == "Ni" else None, qe_relativistic=options)
    result = espresso.run(spec, lambda *_: None, root/label)
    if not result["converged"]:
        raise RuntimeError(f"{label} did not converge.")
    print(f"PWscf {result['engine']['version']} {label}: {result['energy_hartree']:.10f} Eh")
    return result


def validate(root):
    source = Path(os.environ["QUANTUM_LAB_QE_PSEUDO_DIR"])
    for symbol, digest in DIGESTS.items():
        if hashlib.sha256((source/f"{symbol}.UPF").read_bytes()).hexdigest() != digest:
            raise ValueError(f"Use the documented {symbol}.UPF from docs/qe-relativistic.md.")
    baseline = calculate(root, "Ni", "Ni")
    nickel = calculate(root, "Ni", "Ni_U", dict(kind="hubbard", element="Ni", u_ev=4., syntax="modern"))
    u = nickel["qe_relativistic"]["verified_u_ev"]["Ni"]
    if abs(u - 4.) > 1e-5 or abs(baseline["energy_hartree"] - nickel["energy_hartree"]) < 1e-4:
        raise RuntimeError("Missing or ineffective Hubbard correction.")
    print(f"XML U = {u:.8f} eV")
    soc = calculate(root, "Au", "Au_SOC", dict(kind="soc"))["qe_relativistic"]
    control = root/"control"
    control.mkdir()
    scalar_control(source/"Au.UPF", control/"Au.UPF")
    with patch.dict(os.environ, QUANTUM_LAB_QE_PSEUDO_DIR=str(control)):
        calculate(root, "Au", "Au_trace")
    output = ET.parse(root/"Au_trace"/"pw.schema.xml").find("output")
    scalar = gamma_levels(output, int(output.findtext("band_structure/nbnd")))
    levels = soc["gamma_relative_fermi_ev"]
    # The isolated deep Γ triplet in the scalar spectrum accounts for six spin states.
    groups = [scalar[1:4], levels[2:4], levels[4:8]]
    if min(scalar[1]-scalar[0], scalar[4]-scalar[3], levels[2]-levels[1], levels[8]-levels[7]) < 10:
        raise RuntimeError("The reference manifold is no longer isolated.")
    if max(np.ptp(group) for group in groups) > 1e-3:
        raise RuntimeError("Expected Γ multiplicities 3 (scalar) and 2 + 4 (SOC).")
    split = np.mean(groups[2])-np.mean(groups[1])
    if not 16 < split < 17:
        raise RuntimeError("Unexpected Γ splitting in the pinned Au smoke test.")
    print(f"Au Γ deep group: scalar spread {np.ptp(groups[0]):.6g} eV, SOC doublet/quartet Δ {split:.6f} eV")


if __name__ == "__main__":
    with TemporaryDirectory(prefix="qe-modern-") as folder:
        validate(Path(folder))
