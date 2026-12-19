"""Numerical regression and validation of property workflow inputs."""
import json

import numpy as np
import pytest
from pydantic import ValidationError

from quantum_lab.engines.analysis import run
from quantum_lab.engines.strain_path import strain_curvature
from quantum_lab.examples import examples
from quantum_lab.models import JobSpec


def example(key):
    return next(e["spec"] for e in examples() if e["id"] == key)


def compute(tmp_path, key, **updates):
    result = run({**example(key), **updates}, lambda *_: None, tmp_path)
    assert json.loads((tmp_path / "analysis.json").read_text()) == result["analysis"]
    assert result["converged"]
    return result["analysis"]


@pytest.mark.parametrize("options", [
    {"kind": "counterpoise", "fragment_a": [1, 1]}, {"kind": "counterpoise", "fragment_a": [1, 2]},
    {"kind": "counterpoise", "fragment_a": [0]}, {"kind": "counterpoise", "fragment_a": [1, 2, 10]},
    {"kind": "convergence", "axis": "grid_level", "observable": "dipole", "values": [0, 1], "tolerance": .1},
    {"kind": "convergence", "axis": "basis", "observable": "dipole", "values": ["x", "X"], "tolerance": .1},
    {"kind": "convergence", "axis": "basis", "observable": "gap", "values": ["x", "y"], "tolerance": .1},
    {"kind": "nmr", "reference_ppm": {"C": 41}}, {"kind": "elastic"}, {"kind": "unregistered"},
    {"kind": "neb", "product": [[0, 0, 0], [1, 1, 1]]}, {"kind": "stability", "strain": .02},
])
def test_invalid_analysis_options(options):
    with pytest.raises(ValidationError):
        JobSpec(**{**example("water_counterpoise"), "analysis": options})


@pytest.mark.science
def test_psi4_water_dimer_counterpoise_and_fragment_exchange(tmp_path):
    # Independent Psi4 1.11 conventional HF, S22 water dimer. See docs/precision.md.
    first = compute(tmp_path / "ab", "water_counterpoise")
    second = compute(tmp_path / "ba", "water_counterpoise",
                     analysis={"kind": "counterpoise", "fragment_a": [4, 5, 6]})
    for case in (first, second):
        assert case["uncorrected_kcal_mol"] == pytest.approx(-7.48695384, abs=2e-5)
        assert case["corrected_kcal_mol"] == pytest.approx(-6.45071208, abs=2e-5)
        assert case["correction_kcal_mol"] > 0
        assert case["spaces"]["A_AB"]["electrons"] == 10
        assert case["spaces"]["A_AB"]["basis_functions"] == case["spaces"]["AB"]["basis_functions"]
    assert first["energies_hartree"]["A_AB"] == pytest.approx(second["energies_hartree"]["B_AB"], abs=1e-9)


@pytest.mark.science
@pytest.mark.parametrize("method", ["DFT", "MP2", "CCSD", "CCSD(T)"])
def test_correlated_fragment_space(tmp_path, method):
    atoms = [dict(symbol="He", position=[0, 0, z]) for z in [0., 3.]]
    result = compute(tmp_path, "water_counterpoise", method=method, basis="6-31g", atoms=atoms,
                     analysis=dict(kind="counterpoise", fragment_a=[1]))
    assert np.isfinite(result["corrected_kcal_mol"])
    assert result["energies_hartree"]["A"] == pytest.approx(result["energies_hartree"]["B"], abs=1e-9)


@pytest.mark.science
def test_dipole_and_grid_convergence(tmp_path):
    result = compute(tmp_path / "basis", "water_convergence")
    assert not result["passed"]
    assert result["rows"][1]["value"] == pytest.approx(2.63212, abs=2e-5)
    assert result["rows"][2]["delta"] == pytest.approx(.41124, abs=2e-5)
    grid = compute(tmp_path / "grid", "water_convergence", method="DFT",
                   analysis=dict(kind="convergence", axis="grid_level", observable="energy",
                                 tolerance=1, values=[1, 2]))
    assert grid["passed"] and grid["rows"][0]["delta"] is None


@pytest.mark.science
def test_stretched_hydrogen_is_externally_unstable(tmp_path):
    result = compute(tmp_path, "h2_stability")
    assert result["internal_stable"] and not result["external_stable"]
    assert sum(result["mp2_natural_occupations"]) == pytest.approx(2)


@pytest.mark.science
def test_giao_hydrogen_fluoride_pyscf_reference(tmp_path):
    # pyscf-properties 0.1.0 test_hf_msc.test_nr_giao_cpscf, using the current fine structure constant.
    data = compute(tmp_path, "water_nmr", atoms=[dict(symbol="H", position=[0, 0, .917]),
                                               dict(symbol="F", position=[0, 0, 0])],
                   basis="cc-pvdz", conv_tol=1e-12)
    assert sum(np.abs(x["tensor_ppm"]).sum() for x in data["rows"]) == pytest.approx(1358.9826065, abs=.01)


@pytest.mark.science
@pytest.mark.parametrize("method,xc", [("HF", "PBE"), ("DFT", "PBE"), ("DFT", "PBE0")])
def test_nmr_equivalent_hydrogens_and_element_reference(tmp_path, method, xc):
    data = compute(tmp_path, "water_nmr", method=method, functional=xc, basis="sto-3g",
                   analysis=dict(kind="nmr", reference_ppm={"H": 32.}))
    oxygen, h1, h2 = data["rows"]
    assert oxygen["shift_ppm"] is None
    assert h1["shift_ppm"] == pytest.approx(32 - h2["isotropic_ppm"], abs=2e-6)
    assert h1["isotropic_ppm"] == pytest.approx(np.trace(h1["tensor_ppm"]) / 3)


@pytest.mark.science
def test_inversion_neb(tmp_path):
    result = compute(tmp_path, "ammonia_neb")
    assert len(result["rows"]) == 5 and result["barrier_kcal_mol"] == pytest.approx(10.417, abs=.02)
    assert result["rows"][-1]["relative_kcal_mol"] == pytest.approx(0, abs=1e-5)


def test_elastic_all_components_and_engineering_shear():
    values = np.arange(36).reshape(6, 6)
    matrix = values + values.T + 100*np.eye(6)
    calls = []

    def energy(transform):
        calls.append(transform)
        e = transform - np.eye(3)
        strain = np.array([*np.diag(e), 2*e[1, 2], 2*e[0, 2], 2*e[0, 1]])
        return -15 + strain.sum() + .5 * strain @ matrix @ strain

    actual, stress, reference = strain_curvature(energy, .01)
    assert len(calls) == 43 and reference == -15
    np.testing.assert_allclose(actual, matrix, atol=1e-8)
    np.testing.assert_allclose(stress, np.ones(6), atol=1e-9)


def test_neb_rejects_rigid_equivalents():
    spec = example("h2_stability")
    with pytest.raises(ValidationError, match="생성물"):
        JobSpec(**{**spec, "analysis": {"kind": "neb", "product": [[1, 0, 0], [3, 0, 0]]}})


@pytest.mark.science
def test_dipole_difference_for_ion_invariant_under_translation(tmp_path):
    differences = []
    for i, dz in enumerate([0., -.60077385]):
        atoms = [{"symbol": "He", "position": [0, 0, dz]}, {"symbol": "H", "position": [0, 0, .8 + dz]}]
        jobs = []
        result = run(
            {**example("water_convergence"), "charge": 1, "atoms": atoms,
             "analysis": dict(kind="convergence", axis="basis", observable="dipole", values=["sto-3g", "6-31g"],
                              tolerance=.01)},
            lambda event, data: jobs.append(event), tmp_path / str(i),
        )
        assert "scf_iteration" not in jobs
        assert not result["analysis"]["passed"]
        differences.append(result["analysis"]["rows"][1]["delta"])
    assert differences[1] == pytest.approx(differences[0], abs=1e-7)


def test_elastic_rank_must_be_consistent_and_basis_retained(tmp_path, monkeypatch):
    from pathlib import Path

    from quantum_lab.engines import periodic

    ranks = iter([[8], [8], [7]])

    def evaluate(spec, emit, path):
        (Path(path) / "periodic_basis.json").write_text("{}")
        emit("scf_iteration", {})
        return {"converged": True, "energy_hartree": -5, "provenance": {
            "overlap_rank": {"scf_retained_orbitals": next(ranks)},
        }}

    events = []
    monkeypatch.setattr(periodic, "run", evaluate)
    with pytest.raises(ValueError, match="독립 궤도"):
        run({**example("diamond"), "task": "analysis", "analysis": {"kind": "elastic"}},
            lambda event, data: events.append(event), tmp_path)
    assert (tmp_path / "periodic_basis.json").exists()
    assert "scf_iteration" not in events


def test_report_distinguishes_analysis_completion_from_property_convergence(tmp_path):
    from quantum_lab.reports import report_html
    spec = example("water_convergence")
    result = run(spec, lambda *_: None, tmp_path)
    page = report_html(dict(id="test", created_at="2026-12-13", name="water", spec=spec, status="succeeded",
                            result=result), [])
    assert "물성별 수렴 검사" in page and "6-31g*" in page and "False" in page


def test_legacy_basis_report_distinguishes_unchecked_verdict():
    from quantum_lab.reports import report_html

    data = dict(kind="convergence", axis="basis", passed=True, rows=[
        {"setting": "6-31g"}, {"setting": "6-31g*", "within_tolerance": True, "delta": 0},
    ])
    spec = {**example("h2"), "task": "analysis",
            "analysis": dict(kind="convergence", axis="basis", values=["6-31g", "6-31g*"])}
    page = report_html(dict(id="old", created_at="2026-12-13", name="H2", spec=spec, status="succeeded",
                            result={"analysis": data, "converged": True}), [])
    assert "기저 중복 여부를 다시 검사" in page
    assert "이전 판정 (기저 중복 미확인)</td><td>True" in page
    assert "<th>이전 판정</th>" in page and "<th>통과</th>" not in page
    assert "마지막 두 유효 구간 통과" not in page


@pytest.mark.science
@pytest.mark.parametrize("values,count,passed", [
    (["6-31g", "6-31g*"], 1, None),
    (["6-31g", "6-31g**"], 2, False),
    (["6-31g", "6-31g**", "6-31g*", "def2-tzvp"], 3, False),
])
def test_hydrogen_convergence_uses_resolved_definitions(tmp_path, values, count, passed):
    import csv

    from quantum_lab.reports import report_html

    job_id = "basis-review"
    spec = {**example("h2"), "basis": "def2-svp", "task": "analysis",
            "analysis": dict(kind="convergence", axis="basis", values=values, observable="energy", tolerance=0.1)}
    result = run(spec, lambda *_: None, tmp_path, job_id=job_id)
    data = result["analysis"]
    assert data["distinct_settings"] == count
    assert data["checked_intervals"] == count - 1
    assert data["passed"] is passed
    assert [r["setting"] for r in data["rows"]] == values
    assert all(r["duplicate_of"] is None for r in data["rows"] if r["setting"] != "6-31g*")
    if "6-31g*" in values:
        duplicate = data["rows"][values.index("6-31g*")]
        assert duplicate["duplicate_of"] == "6-31g"
        assert duplicate["delta"] is None and duplicate["within_tolerance"] is None
    if "6-31g**" in values:
        assert data["rows"][1]["delta"] == pytest.approx(2.848, abs=0.001)
    if count == 3:
        assert data["rows"][-1]["compared_to"] == "6-31g**"
        assert data["rows"][-1]["delta"] == abs(data["rows"][-1]["value"] - data["rows"][1]["value"])
    page = report_html(dict(id=job_id, created_at="2026-12-20", name="H2", spec=spec, status="succeeded",
                            result=result), [])
    assert " → ".join(values) in page and "def2-svp" not in page.split("<h2>전체 입력</h2>")[0]
    assert ("판정 보류" in page) == (passed is None)
    with (tmp_path / "analysis.csv").open() as stream:
        rows = list(csv.DictReader(stream))
    assert len(rows) == len(values)
    assert all(r["job_id"] == job_id and r["unit"] == "kcal/mol" and float(r["tolerance"]) == 0.1 for r in rows)
    for row in rows:
        replay = JobSpec.model_validate_json(row["series_spec_json"])
        assert replay == JobSpec.model_validate(spec)
        assert float(row["scf_tolerance_hartree"]) == replay.conv_tol
        assert int(row["scf_max_cycle"]) == replay.max_cycle
        assert json.loads(row["atoms_angstrom_json"]) == replay.model_dump(mode="json")["atoms"]
