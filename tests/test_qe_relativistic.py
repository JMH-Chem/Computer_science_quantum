"""PWscf 6.7 input conventions, newer Hubbard cards, and XML consistency."""

from xml.etree import ElementTree as ET

import pytest
from ase import Atoms
from ase.io.espresso import read_fortran_namelist
from ase.units import create_units
from pydantic import ValidationError

from quantum_lab.engines import espresso
from quantum_lab.engines.qe_relativistic import check_version, read_result, validate_pseudos
from quantum_lab.models import JobSpec
from quantum_lab.qe_relativistic import QeRelativisticOptions

U = {"kind": "hubbard", "element": "Ni", "u_ev": 4, "syntax": "legacy"}
SOC = {"kind": "soc"}
BASE = {
    "crystal_engine": "espresso", "domain": "crystal", "method": "DFT", "kmesh": [2, 2, 2],
    "atoms": [{"symbol": "Ni", "position": [0, 0, 0]}], "qe_smearing_ev": .3,
    "lattice": [[0, 1.76, 1.76], [1.76, 0, 1.76], [1.76, 1.76, 0]],
}
FR = """
<PP_HEADER element="Ni" relativistic="full" has_so="T" number_of_proj="2" z_valence="18"/>
<PP_SPIN_ORB>
  <PP_RELBETA.1 lll="1" jjj=".5"/>
  <PP_RELBETA.2 lll="1" jjj="1.5"/>
</PP_SPIN_ORB>
"""


@pytest.mark.parametrize("options", [
    U | {"u_ev": 0}, U | {"u_ev": True}, U | {"u_ev": 40}, U | {"element": "Cu"},
    U | {"element": "Ni-3d"}, U | {"syntax": "auto"}, SOC | {"u_ev": 4}, {"kind": "hubbard"},
])
def test_invalid_qe_options(options):
    with pytest.raises(ValidationError):
        JobSpec.model_validate(BASE | {"qe_relativistic": options})


@pytest.mark.parametrize("patch", [
    {"task": "cell_optimize"}, {"task": "phonons"}, {"qe_starting_magnetizations": [.2]},
    {"crystal_engine": "pyscf", "qe_smearing_ev": None},
])
def test_invalid_soc_context(patch):
    with pytest.raises(ValidationError):
        JobSpec.model_validate(BASE | {"qe_relativistic": SOC} | patch)


@pytest.mark.parametrize("syntax", ["legacy", "modern"])
def test_distinct_spin_labels_receive_the_same_u(syntax, tmp_path):
    spec = JobSpec.model_validate(BASE | {
        "atoms": [*BASE["atoms"], {"symbol": "O", "position": [.5, .5, .5]},
                  {"symbol": "Ni", "position": [1., 1., 1.]}],
        "qe_starting_magnetizations": [.1, 0, -.1], "qe_relativistic": U | {"syntax": syntax},
    })
    path = tmp_path / "pw.in"
    espresso._write_input(path, spec, Atoms("NiONi", [a.position for a in spec.atoms], cell=spec.lattice),
                          {"Ni": "Ni.UPF", "O": "O.UPF"})
    with path.open() as stream:
        data, cards = read_fortran_namelist(stream)
    system = data["system"]
    assert system["nspin"] == 2
    if syntax == "legacy":
        assert system["lda_plus_u"]
        assert system["u_projection_type"] == "atomic"
        assert system["hubbard_u(1)"] == system["hubbard_u(3)"] == 4.
        assert "hubbard_u(2)" not in system
    else:
        assert "lda_plus_u" not in system
        assert cards[-3:] == ["HUBBARD (atomic)", "U Ni-3d 4.0", "U Ni1-3d 4.0"]


def test_pseudo_validation_uses_wavefunctions_and_spin_orbit_projectors(tmp_path):
    path = tmp_path / "Ni.UPF"
    opt = QeRelativisticOptions(**U)
    for wfc in ['<PP_CHI.1 label="3D" l="2"/>', "3D   2  8.00  Wavefunction"]:
        path.write_text(f"<PP_PSWFC>\n{wfc}\n</PP_PSWFC>")
        validate_pseudos(opt, {"Ni": path})
    path.write_text('<!-- <PP_PSWFC><PP_CHI.1 label="3D" l="2"/></PP_PSWFC> --><PP_BETA angular_momentum="2"/>')
    with pytest.raises(ValueError, match="3d"):
        validate_pseudos(opt, {"Ni": path})
    soc = QeRelativisticOptions(**SOC)
    path.write_text(FR)
    validate_pseudos(soc, {"Ni": path})
    for invalid in [FR.replace("full", "scalar"), FR.replace("1.5", ".5"), FR.replace("T", "F")]:
        path.write_text(invalid)
        with pytest.raises(ValueError, match="상대론"):
            validate_pseudos(soc, {"Ni": path})


def test_reject_scalar_upf_before_starting_pw(tmp_path, monkeypatch):
    (tmp_path / "Ni.UPF").write_text(FR.replace("full", "scalar"))
    monkeypatch.setattr(espresso, "_configured", lambda: (tmp_path / "pw.x", tmp_path))
    monkeypatch.setattr(espresso, "_launch", lambda *_: pytest.fail("should not start"))
    with pytest.raises(ValueError, match="상대론"):
        espresso.run(BASE | {"qe_relativistic": SOC}, lambda *_: None, tmp_path / "out")


@pytest.mark.parametrize(("version", "syntax", "unit"), [("6.7MaX", "legacy", "Ry"), ("7.3", "modern", "Hartree")])
def test_verify_output_u_units_and_projector(version, syntax, unit):
    options = QeRelativisticOptions(**(U | {"syntax": syntax}))
    value = 4 / create_units("2006")[unit]
    output = ET.fromstring(f"""
       <output><dft><dftU><lda_plus_u_kind>0</lda_plus_u_kind>
       <U_projection_type>atomic</U_projection_type>
       <Hubbard_U specie="Ni" label="3d">{value}</Hubbard_U></dftU></dft></output>""")
    def read():
        return read_result(options, ["Ni"], ["Ni"], version, output)
    assert read()["verified_u_ev"]["Ni"] == pytest.approx(4)
    output.find("dft/dftU/Hubbard_U").text = str(2 * value)
    with pytest.raises(ValueError, match="일치"):
        read()
    with pytest.raises(ValueError, match="형식"):
        check_version(options, "7.2" if syntax == "legacy" else "6.7")
    with pytest.raises(ValueError, match="버전"):
        check_version(options, "unknown")


def test_soc_writes_spinors_and_verifies_output(tmp_path):
    spec = JobSpec.model_validate(BASE | {"qe_relativistic": SOC})
    path = tmp_path / "pw.in"
    espresso._write_input(path, spec, Atoms("Ni", [(0, 0, 0)], cell=spec.lattice), {"Ni": "Ni.UPF"})
    with path.open() as stream:
        data, _ = read_fortran_namelist(stream)
    assert data["system"]["noncolin"] and data["system"]["lspinorb"]
    flags = "<noncolin>true</noncolin><spinorbit>true</spinorbit><lsda>false</lsda>"
    output = ET.fromstring(f"""<output><magnetization>{flags}</magnetization>
      <band_structure>{flags}<nbnd>28</nbnd></band_structure></output>""")
    assert read_result(spec.qe_relativistic, ["Ni"], ["Ni"], "6.7", output)["spinor_bands"] == 28
    output.find("magnetization/spinorbit").text = "false"
    with pytest.raises(ValueError, match="비공선"):
        read_result(spec.qe_relativistic, ["Ni"], ["Ni"], "6.7", output)


def test_gamma_levels_relative_to_fermi_require_converged_scf():
    from quantum_lab.engines.qe_relativistic import gamma_levels

    output = ET.fromstring("""<output><convergence_info><scf_conv>
        <convergence_achieved>true</convergence_achieved></scf_conv></convergence_info>
        <band_structure><fermi_energy>1D-1</fermi_energy>
        <ks_energies><k_point>0.5 0 0</k_point><eigenvalues>0.3 0.4</eigenvalues></ks_energies>
        <ks_energies><k_point>0 0 0</k_point><eigenvalues>0 0.2</eigenvalues></ks_energies>
        </band_structure></output>""")
    assert gamma_levels(output, 2) == pytest.approx([-2.72114, 2.72114], abs=1e-5)
    with pytest.raises(ValueError, match="Γ점"):
        gamma_levels(output, 3)
    output.find("convergence_info/scf_conv/convergence_achieved").text = "false"
    assert gamma_levels(output, 2) is None
