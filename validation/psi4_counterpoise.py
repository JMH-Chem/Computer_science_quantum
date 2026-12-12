"""Independent conventional HF/6-31G check of the S22 water dimer example.

Run in a separate Psi4 environment. No Quantum Lab imports or job files required.
"""

from pathlib import Path
from tempfile import TemporaryDirectory

import psi4

DIMER = """
0 1
O -1.551007 -.114520 0
H -1.934259 .762503 0
H -.599677 .040712 0
--
0 1
O 1.350625 .111469 0
H 1.680398 -.373741 -.758561
H 1.680398 -.373741 .758561
units angstrom
no_reorient
no_com
symmetry c1
"""


def main():
    with TemporaryDirectory() as workdir:
        psi4.set_num_threads(1)
        psi4.core.set_output_file(str(Path(workdir) / "scf.log"), False)
        mol = psi4.geometry(DIMER)
        psi4.set_options({"basis": "6-31g", "scf_type": "pk", "e_convergence": 1e-10, "d_convergence": 1e-9})
        systems = {
            "AB": mol,
            "A": mol.extract_subsets(1),
            "B": mol.extract_subsets(2),
            "A_AB": mol.extract_subsets(1, 2),
            "B_AB": mol.extract_subsets(2, 1),
        }
        energies = {label: psi4.energy("hf", molecule=system) for label, system in systems.items()}
        psi4.core.close_outfile()
    raw = (energies["AB"] - energies["A"] - energies["B"]) * 627.509474
    cp = (energies["AB"] - energies["A_AB"] - energies["B_AB"]) * 627.509474
    print("Psi4", psi4.__version__, "electronic energies (Eh)", energies)
    print(f"raw {raw:.9f}, CP {cp:.9f}, correction {cp - raw:+.9f} kcal/mol")


if __name__ == "__main__":
    main()
