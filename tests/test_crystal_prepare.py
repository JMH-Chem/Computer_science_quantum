from __future__ import annotations

import numpy as np
import pytest
from ase.build import bulk

from quantum_lab.crystal_prepare import CrystalPrepareRequest, prepare_crystal


def request_from(crystal, operation, **updates):
    return CrystalPrepareRequest(
        operation=operation,
        atoms=[
            {"symbol": symbol, "position": position}
            for symbol, position in zip(
                crystal.get_chemical_symbols(), crystal.positions.tolist(), strict=True,
            )
        ],
        lattice=crystal.cell.array.tolist(),
        **updates,
    )


def test_surface_has_requested_layers_and_vacuum():
    copper = bulk("Cu", "fcc", a=3.6, cubic=True)
    request = request_from(copper, "surface", miller_indices=(1, 1, 1), layers=3, vacuum_angstrom=8)
    prepared = prepare_crystal(request)
    cell = np.asarray(prepared["lattice"])
    z = np.asarray([atom["position"][2] for atom in prepared["atoms"]])
    assert len(z) == 3 * len(copper)
    np.testing.assert_allclose(cell[:2, 2], [0, 0], atol=1e-10)
    assert z.min() == pytest.approx(8)
    assert cell[2, 2] - z.max() == pytest.approx(8)
    assert len(copper) == 4


@pytest.mark.parametrize("indices", [(1, 1, 1), (1, -1, 0), (-1, 0, 0)])
def test_equivalent_miller_indices_preserve_slab_area_and_positions(indices):
    copper = bulk("Cu", "fcc", a=3.6, cubic=True)
    reference = prepare_crystal(request_from(copper, "surface", miller_indices=indices))
    for factor in (2, 3):
        repeated = request_from(copper, "surface", miller_indices=tuple(i * factor for i in indices))
        assert repeated.miller_indices == indices
        assert prepare_crystal(repeated) == reference


def test_supercell_vacancy_uses_zero_based_ase_order():
    crystal = bulk("NaCl", "rocksalt", a=5.64, cubic=True)
    supercell = prepare_crystal(request_from(crystal, "supercell", repeats=(2, 1, 2)))
    removed_index = len(crystal) + 1
    vacancy = prepare_crystal(
        request_from(crystal, "supercell", repeats=(2, 1, 2), vacancy_index=removed_index),
    )
    np.testing.assert_allclose(supercell["lattice"], crystal.cell.array * [[2], [1], [2]])
    assert supercell["atoms"][removed_index]["symbol"] == crystal[1].symbol
    assert vacancy["atoms"] == (
        supercell["atoms"][:removed_index] + supercell["atoms"][removed_index + 1:]
    )
    assert vacancy["lattice"] == supercell["lattice"]


@pytest.mark.parametrize(
    ("operation", "updates", "message"),
    [
        ("surface", {"miller_indices": (0, 0, 0)}, "밀러 지수"),
        ("surface", {"vacancy_index": 0}, "빈자리"),
        ("supercell", {"repeats": (8, 8, 8)}, "최대 200"),
        ("supercell", {"vacancy_index": 4}, "유효한 원자 번호"),
    ],
)
def test_invalid_operation_parameters_fail_before_building(operation, updates, message):
    copper = bulk("Cu", "fcc", a=3.6, cubic=True)
    with pytest.raises(ValueError, match=message):
        request_from(copper, operation, **updates)


def test_duplicate_periodic_image_fails_before_building():
    copper = bulk("Cu", "fcc", a=3.6, cubic=True)
    copper[1].position = copper[0].position + copper.cell[0]
    with pytest.raises(ValueError, match="같은 위치"):
        prepare_crystal(request_from(copper, "supercell"))
