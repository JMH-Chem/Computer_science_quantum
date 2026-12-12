import json
import math
from copy import deepcopy
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pyscf import gto
from scipy.constants import R, h, k

from quantum_lab.api import create_app
from quantum_lab.engines import molecular
from quantum_lab.jobs import JobManager
from quantum_lab.models import JobSpec
from quantum_lab.provenance import execution_environment
from quantum_lab.reaction_balance import FARADAY, HARTREE_KJ_MOL, BalanceRequest, balance
from quantum_lab.storage import Store, atomic_json

WATER = [
    {"symbol": "O", "position": [0, 0, 0]},
    {"symbol": "H", "position": [0.77, 0, 0.64]},
    {"symbol": "H", "position": [-0.77, 0, 0.64]},
]
DIMER = WATER + [
    {"symbol": a["symbol"], "position": [*a["position"][:2], a["position"][2] + 3]} for a in WATER
]


def _fake(store, atoms, energy, *, saddle=False, solution=None, charge=0, change_result=None):
    """Synthetic stationary points for algebra and validation tests, not reference data."""
    job_spec = {
        "name": "calculation",
        "atoms": atoms,
        "charge": charge,
        "spin": abs(charge) % 2,
        "restricted": charge % 2 == 0,
        "solvent": solution,
        "task": "single_point" if solution else "transition_state" if saddle else "frequencies",
    }
    spec = JobSpec.model_validate(job_spec).model_dump(mode="json")
    job_id = store.create(spec)["id"]
    store.claim()
    modes = [1550, 3600, 3700] if len(atoms) == 3 else [200, 300, 400, 500, 600, 700] + [1550, 3600, 3700] * 2
    if saddle:
        modes[0] *= -1
    state = {
        "frequencies_cm1": modes,
        "stationary": True,
        "gradient_max_hartree_per_bohr": 1e-6,
        "rotor_type": "nonlinear",
        "spin_contaminated": False,
        "first_order_saddle": saddle,
        "thermochemistry": {"model": "ideal-gas RRHO"},
    }
    result = {
        "task": spec["task"],
        "atoms": atoms,
        "method": "HF",
        "converged": True,
        "scf_converged": True,
        "energy_hartree": energy,
        "electron_count": (10 if len(atoms) == 3 else 20) - charge,
        "provenance": {"basis_provider_version": "A", "libxc_version": "B"},
        "run_environment": {
            "source_sha256": {
                f"engines/{module}.py": "test"
                for module in ("properties", "thermochemistry", "molecular", "molecular_corrections")
            }
        },
        "engine": {"version": "C"},
        "reaction" if saddle else "vibrations": state,
    }
    if solution:
        result["solvation"] = {
            "solvent": solution,
            "model": "ddCOSMO",
            "equilibrium_solvation": True,
            "dielectric_constant": 78.4,
            "polarization_energy_hartree": -0.45,
        }
    if change_result:
        change_result(result)
    store.transition(job_id, "succeeded", result=result)
    atomic_json(
        store.job_dir(job_id) / "basis.json",
        {
            "resolved_pyscf_basis": {element: gto.basis.load("sto-3g", element) for element in ["H", "O"]},
        },
    )
    return job_id


def _association(store):
    return {
        "terms": [
            {"job_id": _fake(store, WATER, -75), "coefficient": -2},
            {"job_id": _fake(store, DIMER, -150.01), "coefficient": 1},
        ],
        "saddle": {"job_id": _fake(store, DIMER, -149.99, saddle=True)},
    }


def test_gas_bimolecular_rate_independent_of_reference_pressure(tmp_path):
    store = Store(tmp_path)
    body = _association(store)
    p1 = balance(store, BalanceRequest(**body))
    p2 = balance(store, BalanceRequest(**body, pressure_pa=1e6))
    rt = R * 298.15
    rate = p1["eyring"]
    assert rate["unit"] == "L mol⁻¹ s⁻¹"
    assert p1["standard_concentration_mol_l"] == pytest.approx(101325 / (1000 * rt))
    assert rate["rate"] == pytest.approx(
        k * 298.15 / h * 1000 * rt / 101325 * math.exp(-rate["activation_gibbs_kj_mol"] * 1000 / rt)
    )
    assert rate["log_rate"] == pytest.approx(p2["eyring"]["log_rate"], abs=1e-6)
    assert p1["log_equilibrium_constant"] == pytest.approx(-p1["delta_g_kj_mol"] * 1000 / rt)
    assert p1["equilibrium_constant"] == pytest.approx(math.exp(p1["log_equilibrium_constant"]))


def test_solution_cycle_uses_total_energy_and_one_standard_state_shift(tmp_path):
    store = Store(tmp_path)
    body = _association(store)
    gas = balance(store, BalanceRequest(**body))
    body["terms"][0]["solution_job_id"] = _fake(store, WATER, -75.002, solution="water")
    body["terms"][1]["solution_job_id"] = _fake(store, DIMER, -150.016, solution="water")
    body["saddle"]["solution_job_id"] = _fake(store, DIMER, -149.994, solution="water")
    solution = balance(store, BalanceRequest(**body))
    shift = R * 298.15 * math.log(1000 * R * 298.15 / 101325) / 1000
    assert solution["standard_shift_kj_mol"] == pytest.approx(-shift)
    assert solution["delta_g_kj_mol"] == pytest.approx(gas["delta_g_kj_mol"] - 0.002 * HARTREE_KJ_MOL - shift)
    assert solution["eyring"]["rate"] == pytest.approx(gas["eyring"]["rate"], rel=1e-7)
    assert solution["standard_concentration_mol_l"] == 1
    assert balance(store, BalanceRequest(**body, pressure_pa=2e5))["delta_g_kj_mol"] == pytest.approx(
        solution["delta_g_kj_mol"], abs=1e-6
    )


def test_reversal_keeps_reduction_sign(tmp_path):
    store = Store(tmp_path)
    neutral = _fake(store, WATER, -75)
    oxidized = _fake(store, WATER, -74.65, charge=1)

    def reaction(n):
        terms = [{"job_id": neutral, "coefficient": n}, {"job_id": oxidized, "coefficient": -n}]
        return balance(store, BalanceRequest(terms=terms, electrons_consumed=n, absolute_reference_v=4.2))

    red, ox = reaction(1), reaction(-1)
    assert red["delta_g_kj_mol"] == pytest.approx(-ox["delta_g_kj_mol"])
    assert red["reduction_potential_v"] == pytest.approx(-red["delta_g_kj_mol"] * 1000 / FARADAY - 4.2)
    assert red["reduction_potential_v"] == pytest.approx(ox["reduction_potential_v"])
    assert "log_equilibrium_constant" not in red


@pytest.mark.parametrize(
    "changes",
    [
        {"electrons_consumed": 1},
        {"absolute_reference_v": 0},
        {"temperature_kelvin": float("nan")},
        {"qrrho_cutoff_cm1": -5},
        {"pressure_pa": 0},
    ],
)
def test_reject_inconsistent_run_options(changes):
    with pytest.raises(ValidationError):
        BalanceRequest(terms=[{"job_id": uuid4(), "coefficient": c} for c in [-1, 1]], **changes)


def test_reject_unbalanced_or_mismatched_states(tmp_path):
    store = Store(tmp_path)
    body = _association(store)
    body["terms"][0]["coefficient"] = -1
    with pytest.raises(ValueError, match="원자"):
        balance(store, BalanceRequest(**body))
    body["terms"][0]["coefficient"] = -2
    body["saddle"] = None
    with pytest.raises(ValueError, match="전하"):
        balance(store, BalanceRequest(**body, electrons_consumed=1, absolute_reference_v=4.4))
    bad = deepcopy(body)
    bad["terms"][0]["job_id"] = _fake(
        store, WATER, -75, change_result=lambda r: r["vibrations"].update(spin_contaminated=True)
    )
    with pytest.raises(ValueError, match="스핀"):
        balance(store, BalanceRequest(**bad))
    bad = deepcopy(body)
    bad["terms"][0]["job_id"] = _fake(
        store, WATER, -75, change_result=lambda r: r["engine"].update(version="another")
    )
    with pytest.raises(ValueError, match="버전"):
        balance(store, BalanceRequest(**bad))
    bad = deepcopy(body)
    path = store.job_dir(bad["terms"][0]["job_id"]) / "basis.json"
    bases = json.loads(path.read_text())
    bases["resolved_pyscf_basis"]["O"][0][1][0] += 0.01
    atomic_json(path, bases)
    with pytest.raises(ValueError, match="기저"):
        balance(store, BalanceRequest(**bad))


def test_mixed_solution_jobs_are_rejected(tmp_path):
    store = Store(tmp_path)
    body = _association(store)
    body["saddle"] = None
    water, dimer = body["terms"]
    water["solution_job_id"] = _fake(store, WATER, -75, solution="water")
    with pytest.raises(ValidationError, match="용액 단일점"):
        BalanceRequest(**body)
    dimer["solution_job_id"] = _fake(store, DIMER, -150.01, solution="toluene")
    with pytest.raises(ValueError, match="용매"):
        balance(store, BalanceRequest(**body))
    altered = deepcopy(DIMER)
    altered[0]["position"][0] = 0.1
    dimer["solution_job_id"] = _fake(store, altered, -150.01, solution="water")
    with pytest.raises(ValueError, match="좌표"):
        balance(store, BalanceRequest(**body))


@pytest.mark.science
def test_real_gas_ammonia_synthesis_and_solution_cycle(tmp_path, monkeypatch):
    monkeypatch.setattr(JobManager, "start", lambda _: None)
    monkeypatch.setattr(JobManager, "stop", lambda _: None)
    app = create_app(tmp_path / "data")
    with TestClient(app) as client:
        store = app.state.store

        def calculate(spec):
            spec = JobSpec.model_validate(spec).model_dump(mode="json")
            job_id = store.create(spec)["id"]
            store.claim()
            result = molecular.run(spec, lambda *_: None, store.job_dir(job_id))
            result["run_environment"] = execution_environment()
            assert result["converged"]
            store.transition(job_id, "succeeded", result=result)
            return job_id, result

        terms = []
        values = []
        for atoms, coefficient in [
            ([("N", [0, 0, 0]), ("N", [0, 0, 1.10])], -1),
            ([("H", [0, 0, 0]), ("H", [0, 0, 0.74])], -3),
            (
                [
                    ("N", [0, 0, 0.12]),
                    ("H", [0.94, 0, -0.28]),
                    ("H", [-0.47, 0.814, -0.28]),
                    ("H", [-0.47, -0.814, -0.28]),
                ],
                2,
            ),
        ]:
            spec = {"threads": 1, "atoms": [{"symbol": symbol, "position": xyz} for symbol, xyz in atoms]}
            _, opt = calculate({**spec, "task": "optimize"})
            at_minimum = {**spec, "atoms": opt["atoms"]}
            freq_id, freq = calculate({**at_minimum, "task": "frequencies"})
            sp_id, sp = calculate({**at_minimum, "task": "single_point", "solvent": "water"})
            g = freq["vibrations"]["thermochemistry"]["gibbs_energy_hartree"]
            values.append((coefficient * g, coefficient * (sp["energy_hartree"] - freq["energy_hartree"])))
            terms.append({"job_id": freq_id, "solution_job_id": sp_id, "coefficient": coefficient})
        response = client.post("/api/reaction-balance", json={"terms": terms})
        assert response.status_code == 200, response.text
        solution = response.json()
        gas_terms = [{key: t[key] for key in ("job_id", "coefficient")} for t in terms]
        response = client.post("/api/reaction-balance", json={"terms": gas_terms})
        assert response.status_code == 200, response.text
        gas = response.json()
        assert gas["delta_g_kj_mol"] == pytest.approx(sum(g for g, _ in values) * HARTREE_KJ_MOL, abs=1e-6)
        shift = R * 298.15 * math.log(1000 * R * 298.15 / 101325) / 1000
        assert solution["delta_g_kj_mol"] == pytest.approx(
            gas["delta_g_kj_mol"] + sum(s for _, s in values) * HARTREE_KJ_MOL - 2 * shift, abs=1e-6
        )
