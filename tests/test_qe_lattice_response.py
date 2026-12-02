import csv
import json
import xml.etree.ElementTree as ET

import numpy as np
import pytest
from ase import Atoms
from ase.io.espresso import read_fortran_namelist

from quantum_lab.engines import espresso, phonons
from quantum_lab.models import JobSpec


def _spec(symbols, **values):
    return JobSpec.model_validate({
        "domain": "crystal", "crystal_engine": "espresso", "method": "DFT",
        "atoms": [{"symbol": s, "position": [i, i, i]} for i, s in enumerate(symbols)],
        "lattice": np.diag([4, 4, 4]).tolist(), **values,
    })


def test_collinear_kinds_preserve_opposite_seeds_and_element_order(tmp_path):
    spec = _spec(["Fe", "O", "Fe", "Fe"], qe_starting_magnetizations=[0.3, 0, -0.3, 0.3], qe_smearing_ev=0.2)
    atoms = Atoms([a.symbol for a in spec.atoms], positions=[a.position for a in spec.atoms], cell=spec.lattice)
    provenance = espresso._write_input(tmp_path / "pw.in", spec, atoms, {"Fe": "Fe.UPF", "O": "O.UPF"})
    with (tmp_path / "pw.in").open() as stream:
        data, cards = read_fortran_namelist(stream)
    assert data["system"]["nspin"] == 2
    assert data["system"]["ntyp"] == 3
    assert [data["system"][f"starting_magnetization({i})"] for i in (1, 2, 3)] == [0.3, 0, -0.3]
    labels = espresso._site_labels(atoms.get_chemical_symbols(), spec.qe_starting_magnetizations)
    pos = cards.index("ATOMIC_POSITIONS angstrom")
    assert labels == [row.split()[0] for row in cards[pos+1:pos+5]] == ["Fe", "O", "Fe1", "Fe"]
    assert provenance["starting_magnetization_fractions"] == [0.3, 0, -0.3, 0.3]
    root = ET.fromstring("""
    <output><atomic_structure><atomic_positions>
    <atom name="Fe">0 0 0</atom><atom name="O">1 1 1</atom>
    <atom name="Fe1">2 2 2</atom><atom name="Fe">3 3 3</atom></atomic_positions>
    <cell><a1>4 0 0</a1><a2>0 4 0</a2><a3>0 0 4</a3></cell></atomic_structure>
    <magnetization><lsda>true</lsda><noncolin>false</noncolin><total>-1.2</total><absolute>3.6</absolute></magnetization>
    <convergence_info><scf_conv><convergence_achieved>true</convergence_achieved></scf_conv></convergence_info>
    <dft><functional>PBE</functional></dft><total_energy><etot>-10</etot></total_energy></output>""")
    document = ET.Element("espresso")
    document.append(root)
    xml_path = tmp_path / "pw.schema.xml"
    ET.ElementTree(document).write(xml_path)
    result = espresso._to_result(xml_path, spec, "test", 2, provenance)
    assert [a["symbol"] for a in result["atoms"]] == atoms.get_chemical_symbols()
    assert result["magnetism"]["magnetization_mu_b_per_atom"] == pytest.approx(-0.3)
    assert result["magnetism"]["absolute_magnetization_mu_b"] == pytest.approx(3.6)
    convergence = root.find("convergence_info/scf_conv/convergence_achieved")
    convergence.text = "false"
    ET.ElementTree(document).write(xml_path)
    unconverged = espresso._to_result(xml_path, spec, "test", 2, provenance)
    assert not unconverged["converged"] and "magnetism" not in unconverged
    convergence.text = "true"
    root.find("magnetization/lsda").text = "false"
    ET.ElementTree(document).write(xml_path)
    with pytest.raises(ValueError, match="공선"):
        espresso._to_result(xml_path, spec, "test", 2, provenance)
    root.find("atomic_structure/atomic_positions/atom").set("name", "Fe1")
    ET.ElementTree(document).write(xml_path)
    with pytest.raises(ValueError, match="순서"):
        espresso._to_result(xml_path, spec, "test", 2, provenance)


def test_gamma_central_differences_unequal_masses_and_unstable_mode(tmp_path):
    spec = _spec(["Si", "C"], task="phonons", phonon_displacement_angstrom=0.02)
    atoms = Atoms("SiC", positions=[a.position for a in spec.atoms], cell=spec.lattice)
    spring = np.diag([-0.5, 1., 2.])
    hessian = np.block([[spring, -spring], [-spring, spring]])
    residual = np.full((2, 3), 0.02)
    perturbation = 1.e-5 * np.eye(6)  # Small numerical violation of translational invariance.
    stiffness = hessian + perturbation

    def calculate(job, geometry, directory, emit):
        assert job.task == "single_point"
        dx = (geometry.positions - atoms.positions).ravel()
        return {"converged": True, "forces_ev_angstrom": residual - (stiffness @ dx).reshape(2, 3),
                "warnings": [], "analysis_artifacts": []}

    scratch = tmp_path / "scratch"
    scratch.mkdir()
    result = phonons.run_gamma(spec, atoms, lambda *_: None, tmp_path, scratch, calculate)
    modes = result["phonons"]
    assert modes["displaced_calculations"] == 12
    assert modes["stationary"] is False
    assert modes["reference_max_force_ev_angstrom"] == pytest.approx(np.sqrt(3)*0.02)
    signed = np.array(modes["frequencies_cm1"])
    reduced_inverse_mass = sum(1 / atoms.get_masses())
    expected = np.sign(spring.diagonal()) * np.sqrt(abs(spring.diagonal() + 0.5e-5) * reduced_inverse_mass)
    # Handbook conversion of sqrt(eV/Å²/amu) to a spectroscopic wavenumber.
    np.testing.assert_allclose(signed[[0, 4, 5]], expected * 521.4709, rtol=1e-6)
    np.testing.assert_array_equal(signed[1:4], 0)
    assert all(v > 0 for v in modes["raw_frequencies_cm1"][1:4])
    forces = json.loads((tmp_path / "phonon-forces.json").read_text())
    np.testing.assert_allclose(forces["cartesian_force_constants_ev_angstrom2"], stiffness)
    assert [p["offset_angstrom"] for p in forces["samples"][:2]] == [-0.02, 0.02]
    with (tmp_path / "phonons.csv").open() as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == 12
    np.testing.assert_allclose([float(r["signed_frequency_cm-1"]) for r in rows[6:]], signed)


def test_unconverged_displacement_suppresses_spectrum(tmp_path):
    spec = _spec(["Si"], task="phonons")
    atoms = Atoms("Si", positions=[[0, 0, 0]], cell=spec.lattice)

    def calculate(job, geometry, directory, emit):
        if (geometry.positions != atoms.positions).any():
            (directory / "pw.out").write_text("SCF unconverged")
            return {"converged": False}
        return {"converged": True, "warnings": [], "forces_ev_angstrom": [[0, 0, 0]]}

    with pytest.raises(RuntimeError, match="1/6"):
        phonons.run_gamma(spec, atoms, lambda *_: None, tmp_path, tmp_path, calculate)
    assert not (tmp_path / "phonons.csv").exists()
    assert (tmp_path / "failed-displacement-pw.out").read_text() == "SCF unconverged"
