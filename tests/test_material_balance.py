"""Saved periodic energy cycles. No QE executable or external UPF required."""
import numpy as np
import pytest
from ase.units import Hartree
from fastapi.testclient import TestClient

from quantum_lab.api import create_app
from quantum_lab.models import JobSpec
from quantum_lab.storage import Store


@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path)
    app.state.store = Store(tmp_path)
    return TestClient(app)


def save(client, spec, result):
    store = client.app.state.store
    job = store.create(spec)
    assert store.transition(job["id"], "succeeded", allowed=("queued",), result=result)
    return job["id"]


def qe(client, symbols, energy_ev, *, lattice=None, kmesh=(1, 1, 1), update=lambda result: None):
    spec = JobSpec.model_validate({
        "domain": "crystal", "method": "DFT", "task": "single_point", "crystal_engine": "espresso",
        "kmesh": kmesh, "lattice": lattice or np.diag([4., 4., 18.]).tolist(),
        "atoms": [{"symbol": atom, "position": [.5 * (i % 2), 0., i]} for i, atom in enumerate(symbols)],
    }).model_dump(mode="json")
    upf = {"C": ("a", 4), "O": ("b", 6), "N": ("c", 5)}
    result = {
        "task": "single_point", "method": "DFT", "scf_converged": True, "converged": True,
        "atoms": spec["atoms"], "lattice": spec["lattice"], "kmesh": spec["kmesh"],
        "units": {"energy": "hartree", "coordinates": "angstrom"},
        "energy_hartree": energy_ev / Hartree, "electron_count": sum(upf[s][1] for s in symbols),
        "engine": {"name": "Quantum ESPRESSO PWscf", "version": "test"},
        "provenance": {"functional": "PBE", "basis": "plane waves", "kpoint_offset": [0, 0, 0],
                       "kmesh": spec["kmesh"], "ecutwfc_ry": 40, "ecutrho_ry": 320,
                       "executable_sha256": "e" * 64, "boundary": "3D periodic supercell",
                       "occupations": "fixed", "smearing_ev": None,
                       "conv_thr_ry": spec["conv_tol"] * 2, "electron_maxstep": spec["max_cycle"],
                       "pseudopotentials": {s: {"sha256": upf[s][0] * 64, "element": s, "z_valence": upf[s][1]}
                                             for s in symbols}},
    }
    update(result)
    return save(client, spec, result)


def compare(client, kind, target, reference, **extra):
    return client.post("/api/material-balance", json={
        "kind": kind, "target_job_id": target, "reference_job_id": reference, **extra,
    })


def test_surface_formation_from_rotated_miller_plane(client):
    # Cubic (110) plane, rotated so the third vector is vertical.
    bulk = qe(client, "CC", -12, lattice=np.diag([4., 4., 4.]).tolist(), kmesh=[2, 2, 2])
    slab = qe(client, "CCCC", -20, lattice=np.diag([4., 4. * 2**.5, 18.]).tolist())
    response = compare(client, "surface", slab, bulk)
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["excess_energy_ev"] == pytest.approx(4)
    assert data["bulk_cell_factor"] == 2
    assert data["surface_area_angstrom2"] == pytest.approx(16 * 2**.5)
    assert data["surface_energy_j_m2"] == pytest.approx(4 * 16.02176634 / (2 * 16 * 2**.5))
    for bad in (qe(client, "CO", -8), qe(client, "CC", -12, lattice=np.diag([4., 4., 4.]).tolist()),
                qe(client, "CC", -10, lattice=np.diag([4.1, 4., 18.]).tolist())):
        assert compare(client, "surface", bad, bulk).status_code == 422


def test_neutral_defect_sign_and_potential_checks(client):
    clean = qe(client, "CCCC", -40)
    vacancy = qe(client, "CCC", -28)
    for bad in ({}, {"C": -10, "O": -1}, {"C": True}, {"C": "NaN"}):
        assert compare(client, "defect", vacancy, clean, chemical_potentials_ev=bad).status_code == 422
    result = compare(client, "defect", vacancy, clean, chemical_potentials_ev={"C": -10}).json()
    assert result["atom_changes"] == {"C": -1}
    assert result["formation_energy_ev"] == pytest.approx(2)
    substitution = qe(client, "CCCO", -44)
    result = compare(client, "defect", substitution, clean, chemical_potentials_ev={"C": -10, "O": -15}).json()
    assert result["atom_changes"] == {"C": -1, "O": 1}
    assert result["formation_energy_ev"] == pytest.approx(1)


def test_adsorption_stoichiometry_and_per_molecule_normalization(client):
    clean = qe(client, "CC", -20)
    loaded = qe(client, "CCOOOO", -82)
    molecular = qe(client, "OO", -30, lattice=np.diag([15., 15., 15.]).tolist())
    result = compare(client, "adsorption", loaded, clean, adsorbate_job_id=molecular).json()
    assert result["adsorbate_count"] == 2
    assert result["total_adsorption_energy_ev"] == pytest.approx(-2)
    assert result["adsorption_energy_ev"] == pytest.approx(-1)
    assert set(result["upf_sha256"]) == {"C", "O"}
    for bad in (qe(client, "CCO", -35), qe(client, "CCNN", -60), clean):
        assert compare(client, "adsorption", bad, clean, adsorbate_job_id=molecular).status_code == 422
    assert compare(client, "adsorption", loaded, clean).status_code == 422


@pytest.mark.parametrize("mutate", [
    lambda r: r.update(scf_converged=False),
    lambda r: r.update(energy_hartree=None),
    lambda r: r.update(electron_count=12),
    lambda r: r["units"].update(energy="eV"),
    lambda r: r["units"].update(coordinates="bohr"),
    lambda r: r["provenance"].update(functional="PBE0"),
    lambda r: r["provenance"].update(qe_relativistic={"kind": "hubbard"}),
    lambda r: r.update(qe_relativistic={"kind": "soc"}),
    lambda r: r["provenance"].update(ecutwfc_ry=25),
    lambda r: r["provenance"].update(executable_sha256="d" * 64),
    lambda r: r["provenance"]["pseudopotentials"]["C"].update(sha256="f" * 64),
    lambda r: r["provenance"]["pseudopotentials"]["C"].update(element="N"),
    lambda r: r.update(lattice=np.eye(3).tolist()),
])
def test_reject_unverified_or_incompatible_energy(client, mutate):
    clean, vacancy = qe(client, "CCC", -30), qe(client, "CC", -18, update=mutate)
    assert compare(client, "defect", vacancy, clean, chemical_potentials_ev={"C": -10}).status_code == 422


def test_defect_must_use_same_lattice_and_kmesh(client):
    clean = qe(client, "CCC", -30)
    for bad in (qe(client, "CC", -15, lattice=np.eye(3).tolist()), qe(client, "CC", -15, kmesh=[2, 1, 1])):
        assert compare(client, "defect", bad, clean, chemical_potentials_ev={"C": -10}).status_code == 422


@pytest.mark.science
@pytest.mark.periodic
def test_real_periodic_substitution_balance(client, tmp_path):
    from quantum_lab.engines.periodic import run

    def compute(symbols):
        a = 3.5668
        spec = JobSpec.model_validate({
            "domain": "crystal", "task": "single_point", "method": "DFT", "functional": "PBE",
            "basis": "gth-szv", "mesh": [15, 15, 15], "threads": 1,
            "atoms": [{"symbol": symbols[0], "position": [0, 0, 0]},
                      {"symbol": symbols[1], "position": [a / 4] * 3}],
            "lattice": [[0, a / 2, a / 2], [a / 2, 0, a / 2], [a / 2, a / 2, 0]],
        }).model_dump(mode="json")
        result = run(spec, lambda *_: None, tmp_path / symbols[1])
        assert result["converged"]
        return save(client, spec, result), result["energy_hartree"]

    clean, first = compute(["C", "C"])
    replaced, second = compute(["C", "Si"])
    # Example reservoir values exercise signs and units, not a materials prediction.
    response = compare(client, "defect", replaced, clean, chemical_potentials_ev={"C": -150., "Si": -105.})
    assert response.status_code == 200, response.text
    assert response.json()["formation_energy_ev"] == pytest.approx((second - first) * Hartree - 45.)
