from quantum_lab.examples import examples
from quantum_lab.reports import _bundle_readme, report_html


def _job(example, **result):
    spec = next(x["spec"] for x in examples() if x["id"] == example)
    return {"spec": spec, "id": "test", "name": example, "created_at": "test", "status": "succeeded",
            "result": {"converged": True, **result}}


def test_phonon_dispersion_report_distinguishes_the_sampled_q_mesh():
    job = _job("silicon_dispersion", provenance={"pseudopotentials": {"Si": {"element": "Si", "z_valence": 4}}},
               phonons={"displaced_calculations": 12, "dispersion": {
                   "supercell_repeats": [2, 2, 2], "supercell_kmesh": [2, 2, 2],
                   "mesh_minimum_frequency_cm1": -4.567, "path": "GX<script>",
                   "dos": {"integrated_modes_per_cell": 6, "qmesh": [12, 12, 12]},
               }})
    html = report_html(job, [])
    assert "GX&lt;script&gt;" in html and "UPF 원소" in html
    assert "초격자 포논 분산" in html and "-4.567" in html and "[12, 12, 12]" in html
    assert "판정 범위는 Γ점" not in html
    assert "artifacts/phonon-dos.csv" in _bundle_readme(job)
    del job["result"]["phonons"]["dispersion"]
    assert "판정 범위는 Γ점" in report_html(job, [])
    assert "artifacts/phonon-dos.csv" not in _bundle_readme(job)


def test_electronic_response_report_and_bundle_name_curves_and_limits():
    job = _job("diamond", sampled_pdos={"channels": [
        {"atom_index": 0, "symbol": "C", "angular_momentum": "s", "electron_count": 1.23},
    ]}, optical_dielectric={"static_electronic": [4.5, 4.5, 4.5], "kpoint_count": 8})
    html = report_html(job, [])
    assert "Löwdin" in html and "1.23" in html
    assert "[4.5, 4.5, 4.5]" in html and "엑시톤" in html
    for name in ("sampled-pdos.csv", "optical-dielectric.csv"):
        assert name in html
        assert f"artifacts/{name}" in _bundle_readme(job)
