from __future__ import annotations

import sys
import xml.etree.ElementTree as ET

import pytest
from ase import Atoms
from ase.io.espresso import read_fortran_namelist

from quantum_lab.engines import espresso
from quantum_lab.models import JobSpec


def _spec(**options):
    return JobSpec.model_validate({
        "crystal_engine": "espresso", "domain": "crystal", "method": "DFT", "kmesh": [2, 2, 2],
        "atoms": [{"symbol": "Si", "position": [0, 0, 0]}, {"symbol": "Si", "position": [1.3, 1.3, 1.3]}],
        "lattice": [[0, 2.6, 2.6], [2.6, 0, 2.6], [2.6, 2.6, 0]],
        **options,
    })


def test_configuration_is_explicit_and_does_not_publish_paths(tmp_path, monkeypatch):
    monkeypatch.delenv(espresso.EXECUTABLE_ENV, raising=False)
    monkeypatch.delenv(espresso.PSEUDO_ENV, raising=False)
    unavailable = espresso.availability()
    assert unavailable["available"] is False
    assert unavailable["missing"] == [espresso.EXECUTABLE_ENV, espresso.PSEUDO_ENV]
    with pytest.raises(ValueError, match=espresso.EXECUTABLE_ENV):
        espresso.run(_spec().model_dump(), lambda *_: None, tmp_path)

    monkeypatch.setenv(espresso.EXECUTABLE_ENV, sys.executable)
    monkeypatch.setenv(espresso.PSEUDO_ENV, str(tmp_path))
    assert espresso.availability() == {"available": True, "missing": [], "reason": None}


@pytest.mark.parametrize("header", [
    '<PP_HEADER element="Si " z_valence="4.000D+00"/>',
    '<PP_HEADER\n element="Si" z_valence="4.0">\n</PP_HEADER>',
    "<PP_HEADER>\n 0 Version Number\n Si Element\n 4.0000 Z valence\n</PP_HEADER>",
])
def test_upf_metadata_and_xml_electron_count(tmp_path, header):
    upf = tmp_path / "Si.UPF"
    upf.write_text("<PP_INFO>non XML & unicode</PP_INFO>" + header)
    _, pseudos = espresso._prepare_pseudos(["Si"] * 2, tmp_path, tmp_path / "frozen")
    assert pseudos["Si"]["element"] == "Si"
    assert pseudos["Si"]["z_valence"] == 4
    path = tmp_path / "pw.schema.xml"
    path.write_text(
        f"<espresso><output>{_structure(0)}<convergence_info><scf_conv>"
        "<convergence_achieved>true</convergence_achieved></scf_conv></convergence_info>"
        "<dft><functional>PBE</functional></dft><total_energy><etot>-3</etot></total_energy>"
        "<band_structure><nelec>8</nelec></band_structure></output></espresso>"
    )
    assert espresso._to_result(path, _spec(), "test", 2, {"pseudopotentials": pseudos})["electron_count"] == 8
    path.write_text(path.read_text().replace(">8<", ">2<"))
    with pytest.raises(ValueError, match="전자 수"):
        espresso._to_result(path, _spec(), "test", 2, {"pseudopotentials": pseudos})


@pytest.mark.parametrize("header", [
    '<PP_HEADER element="H " z_valence="1.00"/>',
    '<PP_HEADER element="Si" z_valence="nan"/>',
    '<PP_HEADER element="Si" z_valence="15.0"/>',
    '<PP_HEADER element="Si"/>',
    '<!-- <PP_HEADER element="Si" z_valence="4.0"/> -->',
])
def test_upf_identity_checked_before_running_pw(tmp_path, monkeypatch, header):
    monkeypatch.setenv(espresso.EXECUTABLE_ENV, sys.executable)
    monkeypatch.setenv(espresso.PSEUDO_ENV, str(tmp_path))
    (tmp_path / "Si.UPF").write_text(header)
    monkeypatch.setattr(espresso, "_launch", lambda *_: pytest.fail("invalid UPF passed to PWscf"))
    with pytest.raises(ValueError, match="Si.UPF"):
        espresso.run(_spec().model_dump(), lambda *_: None, tmp_path / "out")


def test_written_input_converts_requested_smearing_and_ionic_step_units(tmp_path):
    spec = _spec(task="molecular_dynamics", qe_smearing_ev=0.2, qe_md_steps=2, qe_md_timestep_fs=0.5)
    target = tmp_path / "pw.in"
    espresso._write_input(target, spec, Atoms("Si2", [(0, 0, 0), (1.3, 1.3, 1.3)], cell=spec.lattice),
                          {"Si": "Si.UPF"})
    with target.open() as stream:
        data, cards = read_fortran_namelist(stream)
    assert data["control"]["calculation"] == "md"
    assert data["control"]["nstep"] == 2
    assert data["control"]["dt"] == pytest.approx(0.5 / 0.0483776865)
    assert data["electrons"]["conv_thr"] == pytest.approx(2 * spec.conv_tol)
    assert data["system"]["occupations"] == "smearing"
    assert data["system"]["smearing"] == "gaussian"
    assert data["system"]["degauss"] == pytest.approx(0.2 / 13.6056919)
    assert data["ions"]["ion_velocities"] == "from_input"
    assert data["ions"]["ion_temperature"] == "not_controlled"
    i = cards.index("ATOMIC_VELOCITIES")
    assert cards[i + 1:i + 3] == ["Si 0.0 0.0 0.0", "Si 0.0 0.0 0.0"]


def _structure(position):
    return (
        f'<atomic_structure><atomic_positions><atom name="Si">{position} 0 0</atom>'
        '<atom name="Si">2 2 2</atom></atomic_positions><cell><a1>10 0 0</a1>'
        '<a2>0 10 0</a2><a3>0 0 10</a3></cell></atomic_structure>'
    )


def test_md_result_pairs_coordinates_with_evaluated_energy_and_keeps_terminal_structure(tmp_path):
    spec = _spec(task="molecular_dynamics", qe_md_steps=2, qe_md_timestep_fs=0.5)
    scf = "<scf_conv><convergence_achieved>true</convergence_achieved></scf_conv>"
    path = tmp_path / "pw.schema.xml"
    path.write_text(
        "<espresso>"
        f'<step n_step="1">{scf}{_structure(0)}<total_energy><etot>-2</etot></total_energy></step>'
        f'<step n_step="2">{scf}{_structure(1)}<total_energy><etot>-3</etot></total_energy></step>'
        f"<output><convergence_info>{scf}</convergence_info>{_structure(2)}"
        "<dft><functional>PBE</functional></dft><total_energy><etot>-3</etot></total_energy></output></espresso>",
        encoding="utf-8",
    )
    result = espresso._to_result(path, spec, "test", observations=2, provenance={})
    assert result["converged"] is True
    assert result["energy_hartree"] == -3
    assert result["atoms"][0]["position"][0] == pytest.approx(0.52917720859)
    trajectory = result["dynamics"]
    assert trajectory["requested_steps"] == trajectory["completed_steps"] == 2
    assert [frame["time_fs"] for frame in trajectory["frames"]] == [0, 0.5, 1]
    assert [frame["energy_hartree"] for frame in trajectory["frames"]] == [-2, -3, None]
    assert trajectory["frames"][-1]["atoms"][0]["position"][0] == pytest.approx(2 * 0.52917720859)

    tree = ET.parse(path)
    tree.find("output/dft/functional").text = "LDA"
    tree.write(path)
    with pytest.raises(ValueError, match="PBE"):
        espresso._to_result(path, spec, "test", observations=2, provenance={})
