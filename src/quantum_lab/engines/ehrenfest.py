"""Mixed quantum/classical full-CI Ehrenfest propagation in a transported AO frame."""
from __future__ import annotations

from math import comb

import numpy as np
from pyscf import ao2mo, fci, gto, lib, scf

from .molecular import HARTREE_EV, make_molecule
from .realtime import AU_FS
from .wavepacket import U_IN_ELECTRON_MASS

BOHR = lib.param.BOHR


def _frame(mol, previous=None):
    """Parallel transport spatial orbitals by the closest orthogonal polar factor."""
    values, vectors = np.linalg.eigh(mol.intor_symmetric("int1e_ovlp"))
    if values.min() < 1e-7:
        raise ValueError("핵 운동 중 기저가 선형 종속에 가까워졌습니다.")
    x = (vectors * values**-.5) @ vectors.T
    if previous is None:
        return x, 1.
    old, basis = previous
    # Parallel transport only the internal motion. A common boost of the
    # entire isolated molecule must leave electronic populations unchanged.
    displacement = mol.atom_coords() - old.atom_coords()
    center = np.average(displacement, axis=0, weights=mol.atom_mass_list(isotope_avg=True))
    aligned = mol.set_geom_(mol.atom_coords()-center, unit="Bohr", inplace=False)
    overlap = basis.T @ gto.intor_cross("int1e_ovlp", old, aligned) @ x
    u, singular, vh = np.linalg.svd(overlap)
    if singular.min() < .98:
        raise ValueError("인접 시각의 궤도 공간 겹침이 작습니다. 시간 간격을 줄이세요.")
    return x @ vh.T @ u.T, float(singular.min())


def _matrix(mol, x, size):
    one = x.T @ scf.hf.get_hcore(mol) @ x
    eri = ao2mo.kernel(mol.intor("int2e", aosym="s8"), x)
    _, matrix = fci.direct_spin1.pspace(one, eri, mol.nao, mol.nelectron, np=size)
    matrix[np.diag_indices(size)] += mol.energy_nuc()
    return matrix


def _force(mol, basis, state, step=1e-4):
    # Central derivative at fixed CI coefficients in the locally transported
    # frame. This includes the motion of the finite AO basis and nuclear term.
    coords = mol.atom_coords()
    force = np.zeros_like(coords)
    for i in np.ndindex(coords.shape):
        energies = []
        for sign in (-1, 1):
            shifted = coords.copy()
            shifted[i] += step*sign
            new = mol.set_geom_(shifted, unit="Bohr", inplace=False)
            x, _ = _frame(new, (mol, basis))
            energies.append(np.vdot(state, _matrix(new, x, state.size) @ state).real)
        force[i] = (energies[0] - energies[1])/(2*step)
    return force


def _initial_state(mol, values, vectors, index):
    d = int(np.sqrt(len(values)))
    singlets = []
    for i, vector in enumerate(vectors.T):
        spin = fci.spin_op.contract_ss(vector.reshape(d, d), mol.nao, mol.nelectron)
        if np.linalg.norm(spin) < 1e-7:
            singlets.append(i)
        if len(singlets) == index + 1:
            break
    if len(singlets) <= index or singlets[0] != 0:
        raise ValueError("단일항 바닥상태 또는 선택한 단일항을 분리할 수 없습니다.")
    root = singlets[-1]
    if np.any(np.abs(np.delete(values, root)-values[root]) < 1e-7):
        raise ValueError("초기 상태가 축퇴되어 한 상태를 지정할 수 없습니다.")
    return vectors[:, root].astype(complex), root


def ehrenfest(spec, emit, workdir):
    opt = spec["analysis"]
    mol, _ = make_molecule(spec, workdir)
    mol.verbose = 0
    size = comb(mol.nao, mol.nelectron//2)**2
    if not 2 <= size <= 512 or mol.nao > 12:
        raise ValueError("비단열 FCI 전파에는 2~512개의 Mₛ=0 행렬식과 최대 12개 공간 궤도가 필요합니다.")
    masses = mol.atom_mass_list(isotope_avg=True)[:, None]*U_IN_ELECTRON_MASS
    velocity = np.asarray(opt["velocities"] or np.zeros((mol.natm, 3))) * AU_FS/BOHR
    coords = mol.atom_coords()
    dt = opt["dt_fs"]/AU_FS
    basis, minimum = _frame(mol)
    values, vectors = np.linalg.eigh(_matrix(mol, basis, size))
    state, root = _initial_state(mol, values, vectors, opt["state"])
    rows = []
    for k in range(opt["steps"]+1):
        probabilities = np.abs(vectors.T @ state)**2
        kinetic = float(.5*np.sum(masses*velocity**2))
        electronic = float(values @ probabilities)
        if not np.isfinite(electronic+kinetic) or abs(probabilities.sum()-1) > 1e-8:
            raise ValueError("FCI 전파 중 파동함수 정규화 또는 에너지 검사에 실패했습니다.")
        if values[1]-values[0] < 1e-7:
            raise ValueError("바닥상태 축퇴로 점유율을 구분할 수 없습니다.")
        rows.append(dict(time_fs=k*opt["dt_fs"], ground_probability=float(probabilities[0]),
                         excited_probability=float(probabilities[1:].sum()), norm_error=float(abs(probabilities.sum()-1)),
                         kinetic_hartree=kinetic, electronic_hartree=electronic, total_hartree=electronic+kinetic,
                         positions_angstrom=(coords*BOHR).tolist(), velocities_angstrom_fs=(velocity*BOHR/AU_FS).tolist()))
        if k == opt["steps"]:
            break
        emit("stage", {"name": "ehrenfest", "message": f"FCI 전자와 고전 핵 동시 전파 {k+1}/{opt['steps']}"})
        # Half drift, midpoint wavefunction, mean-force kick, second half drift.
        for half in range(2):
            coords = coords + .5*dt*velocity
            point = mol.set_geom_(coords, unit="Bohr", inplace=False)
            if np.min(gto.inter_distance(point) + np.eye(point.natm)*100) < .4:
                raise ValueError("원자 사이가 너무 가까워져 전파를 중단했습니다.")
            basis, overlap = _frame(point, (mol, basis))
            minimum = min(minimum, overlap)
            mol = point
            values, vectors = np.linalg.eigh(_matrix(mol, basis, size))
            if half == 0:
                phase = np.exp(-.5j*dt*(values-values[0]))
                state = vectors @ (phase*(vectors.T @ state))
                velocity = velocity + dt*_force(mol, basis, state)/masses
                state = vectors @ (phase*(vectors.T @ state))
    drift = float(np.ptp([r["total_hartree"] for r in rows])*HARTREE_EV)
    if drift > .001:
        raise ValueError(f"전파 중 총에너지 범위가 {drift:.3g} eV입니다. 시간 간격을 줄여 0.001 eV 이하인지 확인하세요.")
    return dict(method="FCI Ehrenfest", rows=rows, symbols=[a["symbol"] for a in spec["atoms"]], determinants=size, initial_singlet=opt["state"],
                initial_root_ms0=root, min_overlap=minimum, energy_range_ev=drift, dt_fs=opt["dt_fs"],
                warnings=["고전 핵 단일 궤적과 유한 기저 FCI 평균장입니다. 핵 파동묶음 분기, 스핀 전환, 광자 방출은 포함하지 않습니다."])
