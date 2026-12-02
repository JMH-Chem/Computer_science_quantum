"""Static molecular polarizability and off-resonant Placzek Raman activities."""

from __future__ import annotations

import numpy as np
from pyscf import lib
from pyscf.data import nist

from ..storage import atomic_json


def _polarizability(mf, initial_density, field, settings, samples):
    """d(mu_i)/d(F_j), using H_el(F) = H_el(0) + F.r for an electron."""
    h0 = mf.get_hcore()
    dipole_integrals = mf.mol.intor_symmetric("int1e_r", comp=3)
    tensor = np.zeros((3, 3))
    for axis, position in enumerate(dipole_integrals):
        dipoles = []
        for sign in (-1, 1):
            hcore = h0 + sign * field * position
            sample = {"axis": "xyz"[axis], "field_au": sign * field, "scf_converged": False}
            samples.append(sample)
            settings["field_scf_count"] += 1
            mf.converged = False
            with lib.temporary_env(mf, get_hcore=lambda mol=None: hcore):
                mf.kernel(dm0=initial_density)
            if not mf.converged or not np.isfinite(mf.e_tot):
                raise RuntimeError(f"Electric-field SCF failed along {'xyz'[axis]} (sign {sign:+d}).")
            sample["scf_converged"] = True
            dipole = np.asarray(mf.dip_moment(unit="AU", verbose=0))
            if not np.isfinite(dipole).all():
                raise RuntimeError(f"Nonfinite dipole along {'xyz'[axis]} (sign {sign:+d}).")
            sample["dipole_au"] = dipole.tolist()
            dipoles.append(dipole)
        tensor[:, axis] = (np.asarray(dipoles[1]) - dipoles[0]) / (2 * field)
    if not np.isfinite(tensor).all():
        raise RuntimeError("Electric-field SCF produced a nonfinite polarizability.")
    # Reciprocity for the static tensor. Retain the numerical mismatch for convergence checks.
    asymmetry = np.max(np.abs(tensor - tensor.T))
    settings["max_reciprocity_error_au"] = max(settings["max_reciprocity_error_au"], float(asymmetry))
    return (tensor + tensor.T) / 2


def _activity(derivative):
    """Placzek invariants for a symmetric tensor in Å²/sqrt(u)."""
    mean = np.trace(derivative) / 3
    traceless = derivative - mean * np.eye(3)
    anisotropy_squared = 1.5 * np.sum(traceless**2)
    return float(45 * mean**2 + 7 * anisotropy_squared)


def run_raman(mf, modes, frequencies, spec, reference_at, emit, workdir):
    """Differentiate static alpha along the mass-normalized Cartesian normal modes."""
    requested_field = spec.get("raman_field_au")
    requested_step = spec.get("raman_step_bohr_sqrt_amu")
    field = 0.001 if requested_field is None else float(requested_field)
    step = 0.02 if requested_step is None else float(requested_step)
    if not 1e-4 <= field <= 5e-3 or not 0.005 <= step <= 0.05:
        raise ValueError("Raman finite-difference field or normal-mode step is outside its supported range.")
    positive = np.flatnonzero(frequencies > 0)
    total = 1 + 2 * len(positive)
    settings = {
        "requested": True, "computed": False,
        "field_au": field, "normal_step_bohr_sqrt_amu": step,
        "positive_mode_count": int(len(positive)),
        "method": "Static finite-field dipole response; central differences along mass-normalized normal modes; Placzek activities",
        "scf_energy_tolerance": min(mf.conv_tol, 1e-12),
        "scf_gradient_tolerance": min(mf.conv_tol_grad or 1e-8, 1e-8),
        "field_scf_count": 0, "max_reciprocity_error_au": 0.0,
        "static_polarizability_au": None, "isotropic_polarizability_au": None,
    }
    coordinates = mf.mol.atom_coords(unit="Bohr")
    density = mf.make_rdm1()
    records = []
    activities = [None] * len(modes)
    derivatives = [None] * len(modes)

    def at_geometry(coords, index, offset):
        record = {"mode_index": index, "offset_bohr_sqrt_amu": offset, "fields": []}
        records.append(record)
        emit("stage", {"name": "raman_response", "completed": len(records) - 1, "total": total,
                       "message": "Computing static polarizability from six finite electric fields."})
        mol = mf.mol.copy()
        mol.set_geom_(coords, unit="Bohr")
        reference = reference_at(mf, mol)
        reference.conv_tol = settings["scf_energy_tolerance"]
        reference.conv_tol_grad = settings["scf_gradient_tolerance"]
        tensor = _polarizability(reference, density, field, settings, record["fields"])
        record["polarizability_au"] = tensor.tolist()
        return tensor

    try:
        static = at_geometry(coordinates, None, 0.0)
        settings["static_polarizability_au"] = static.tolist()
        settings["isotropic_polarizability_au"] = float(np.trace(static) / 3)
        for index in positive.tolist():
            displacement = step * modes[index]
            minus = at_geometry(coordinates - displacement, index, -step)
            plus = at_geometry(coordinates + displacement, index, step)
            # alpha [a0³], Q [a0 sqrt(u)] -> derivative in Å²/sqrt(u).
            derivative = (plus - minus) / (2 * step) * nist.BOHR**2
            derivatives[index] = derivative.tolist()
            activities[index] = _activity(derivative)
        settings["computed"] = True
        emit("stage", {"name": "raman_response", "completed": total, "total": total,
                       "message": "Static polarizability and Raman response completed."})
    except (RuntimeError, FloatingPointError, np.linalg.LinAlgError) as exc:
        settings["error"] = str(exc)
        activities = [None] * len(modes)
    atomic_json(workdir / "raman-response.json", {
        "settings": settings, "geometries": records,
        "polarizability_derivatives_angstrom2_per_sqrt_amu": derivatives,
        "raman_activities_angstrom4_per_amu": activities,
    })
    return activities, settings
