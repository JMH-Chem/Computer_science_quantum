"""Equilibrium continuum polarization and additive molecular dispersion."""

from __future__ import annotations

import math
from importlib.metadata import version

from pyscf import solvent
from pyscf.solvent.ddcosmo import get_atomic_radii

SOLVENT_PRESETS = frozenset({"water", "methanol", "acetonitrile", "toluene"})
CORRECTION_FUNCTIONALS = frozenset({"PBE", "PBE0", "B3LYP"})


def validate_molecular_corrections(spec: dict) -> None:
    solvent_name, dispersion = spec.get("solvent"), spec.get("dispersion")
    if solvent_name is None and dispersion is None:
        return
    method = spec.get("method", "HF")
    if (spec.get("domain", "molecule") != "molecule" or spec.get("task", "single_point") != "single_point"
            or method not in {"HF", "DFT"} or not spec.get("restricted", True)
            or spec.get("spin", 0) != 0 or spec.get("ecp")):
        raise ValueError("Solvent and dispersion corrections require a closed-shell molecular HF/DFT single point without ECP.")
    if solvent_name is not None and solvent_name not in SOLVENT_PRESETS:
        raise ValueError(f"Unsupported ddCOSMO solvent: {solvent_name}")
    if method == "DFT" and spec.get("functional", "PBE").upper() not in CORRECTION_FUNCTIONALS:
        raise ValueError("Solvent and dispersion corrections support PBE, PBE0, and B3LYP.")
    if dispersion is not None and (dispersion != "d3bj" or method != "DFT"):
        raise ValueError("D3(BJ) requires a supported molecular DFT single point.")


def apply_solvation(reference, solvent_name: str):
    """Attach the solvent before SCF so the reaction field polarizes the density."""
    reference = solvent.ddCOSMO(reference)
    reference.with_solvent.solvent = solvent_name
    reference.with_solvent.equilibrium_solvation = True
    return reference


def solvation_result(reference) -> dict:
    continuum = reference.with_solvent
    polarization = None
    if reference.converged:
        polarization = float(reference.scf_summary["e_solvent"])
        if not math.isfinite(polarization):
            raise ValueError("ddCOSMO returned a nonfinite polarization energy.")
    return {
        "model": "ddCOSMO",
        "solvent": continuum.solvent,
        "dielectric_constant": float(continuum.eps),
        "polarization_energy_hartree": polarization,
        "angular_grid_lebedev_order": int(continuum.lebedev_order),
        "maximum_spherical_harmonic_degree": int(continuum.lmax),
        "regularization_eta": float(continuum.eta),
        "cavity_radii": "PySCF ddCOSMO default (1.1 × UFF radii)",
        "cavity_radii_bohr_per_atom": get_atomic_radii(continuum).tolist(),
        "equilibrium_solvation": bool(continuum.equilibrium_solvation),
        "implementation": "PySCF ddCOSMO",
        "reference_doi": "10.1063/1.4816767",
        "solvent_parameter_source": "PySCF solvent database",
        "energy_scope": "Equilibrium electrostatic polarization at the self-consistent solution density.",
    }


def dispersion_result(mol, functional: str, reference_energy_hartree: float) -> dict:
    """Evaluate the two-body D3(BJ) term on the fixed molecular geometry."""
    try:
        from dftd3.interface import DispersionModel, RationalDampingParam
    except ImportError as exc:
        raise RuntimeError("D3(BJ) requires dftd3 and its runtime dependencies. Install the project lockfile.") from exc

    model = DispersionModel(mol.atom_charges(), mol.atom_coords(unit="Bohr"))
    params = RationalDampingParam(method=functional.lower(), atm=False)
    correction = float(model.get_dispersion(params, grad=False)["energy"])
    total = reference_energy_hartree + correction
    if not math.isfinite(correction) or not math.isfinite(total):
        raise ValueError("D3(BJ) returned a nonfinite correction or total energy.")
    return {
        "model": "D3(BJ)",
        "functional": functional.upper(),
        "energy_hartree": correction,
        "energy_before_dispersion_hartree": reference_energy_hartree,
        "total_energy_hartree": total,
        "implementation": "s-dftd3",
        "library_version": version("dftd3"),
        "reference_doi": "10.1002/jcc.21759",
        "atm": False,
    }
