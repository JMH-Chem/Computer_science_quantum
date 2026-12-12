"""Finite-molecule quasiparticles, singlet excitations and active-space DMRG."""
from __future__ import annotations

from importlib.metadata import version
from tempfile import TemporaryDirectory

import numpy as np
from pyscf import ao2mo, mcscf

from .molecular import HARTREE_EV, make_molecule


def _reference(spec, workdir, limit):
    from .analysis import _scf

    mol, _ = make_molecule(spec, workdir)
    nocc = mol.nelectron // 2
    if not 0 < nocc < mol.nao <= limit:
        raise ValueError(f"점유·비점유 궤도가 모두 있고 기저함수가 {limit}개 이하인 구조를 선택하세요.")
    if np.linalg.eigvalsh(mol.intor_symmetric("int1e_ovlp"))[0] < 1e-8:
        raise ValueError("기저의 선형 종속으로 응답 계산을 중단했습니다.")
    mf = _scf(mol, {**spec, "conv_tol": min(spec["conv_tol"], 1e-10)}, workdir)
    return mf, nocc


def gw_bse(spec, emit, workdir):
    from pyscf.gw.bse import BSE
    from pyscf.gw.gw_exact_df import GWExactDF, get_sigma_derivative

    options = spec["analysis"]
    mf, nocc = _reference(spec, workdir, 48)
    nmo = mf.mo_energy.size
    pairs = nocc * (nmo - nocc)
    if mf.mo_energy[nocc] - mf.mo_energy[nocc - 1] < 1e-4 or pairs > 320:
        raise ValueError("G₀W₀에는 양의 궤도 간격(0.0001 Eh 이상)과 320개 이하의 점유·가상 쌍이 필요합니다.")
    emit("stage", {"name": "gw", "message": f"직접 RPA {pairs}개 모드에서 선형화 G₀W₀ 계산"})
    gw = GWExactDF(mf, auxbasis="def2-universal-jkfit")
    gw.qpe_linearized = True
    gw.qpe_linearized_range = None
    gw.vhf_df = False
    gw.eta = 1e-5
    gw.outcore = False
    gw.initialize_df(auxbasis=gw.auxbasis)
    naux = gw.with_df.get_naoaux()
    # BSE builds the full auxiliary dielectric and several copies of Lpq.
    if 8 * (10*naux*nmo**2 + 8*naux**2 + 10*pairs*nmo**2) > spec["memory_mb"] * 2**19:
        raise ValueError("보조 기저와 응답 행렬에 필요한 메모리가 큽니다. 더 작은 기저를 선택하세요.")
    gw.Lpq = gw.ao2mo(mf.mo_coeff)
    gw.kernel()
    qp = np.asarray(gw.mo_energy)
    z = 1 / (1 - get_sigma_derivative(nocc, mf.mo_energy, mf.mo_energy, gw.exci, gw.rho, gw.eta))
    if (not np.isfinite(qp).all() or not np.isfinite(z).all() or not np.all(gw.exci > 0)
            or len(gw.exci) != pairs or np.any(z <= 0) or np.any(z > 1.001)):
        raise ValueError("RPA 여기 에너지 또는 준입자 잔여량 Z가 물리적 범위를 벗어났습니다.")
    gap = float(qp[nocc:].min() - qp[:nocc].max())
    if gap <= 0:
        raise ValueError("G₀W₀ 점유·비점유 준위가 역전됐습니다. 시작점과 기저를 점검하세요.")
    warnings = ["선형화 단발 G₀W₀입니다. 시작점·궤도 기저·보조 기저에 대한 수렴을 확인하세요."]
    if min(z) < .5:
        warnings.append("Z가 0.5 미만인 궤도가 있습니다. 단일 준입자 해석에 주의하세요.")
    rows = [dict(orbital=i+1, occupied=i < nocc, reference_ev=float(e*HARTREE_EV),
                 quasiparticle_ev=float(qp[i]*HARTREE_EV), weight=float(z[i]))
            for i, e in enumerate(mf.mo_energy)]
    data = dict(rows=rows, warnings=warnings, energy_hartree=float(mf.e_tot), auxiliary_basis=gw.auxbasis,
                auxiliary_count=naux, eta_hartree=gw.eta, rpa_modes=pairs,
                method="linearized G0W0, direct RPA, DF", gap_ev=gap*HARTREE_EV,
                reference_gap_ev=float((mf.mo_energy[nocc]-mf.mo_energy[nocc-1])*HARTREE_EV))
    if options["bse"]:
        emit("stage", {"name": "bse", "message": "정적 차폐 BSE 단일항 전체 대각화"})
        bse = BSE(gw)
        bse.TDA = options["tda"]
        with np.errstate(invalid="raise", divide="raise"):
            try:
                roots, x, y = bse.full_diagonalization("s")
            except (FloatingPointError, np.linalg.LinAlgError, AssertionError) as error:
                raise ValueError("BSE 응답이 불안정합니다. 시작점, 기저와 TDA 결과를 확인하세요.") from error
        gram = x[0].reshape(pairs, pairs)
        back = y[0].reshape(pairs, pairs)
        if (not np.all(np.isfinite(roots) & (roots > 0))
                or not np.allclose(gram @ gram.T - back @ back.T, np.eye(pairs), atol=1e-7)):
            raise ValueError("BSE 응답 에너지와 고유벡터의 정규화를 확인할 수 없습니다.")
        _, strengths = bse.get_oscillator_strength()
        if not np.isfinite(strengths).all() or np.any(strengths < 0):
            raise ValueError("BSE 전이 세기가 유한하지 않습니다.")
        data.update(tda=bse.TDA, excitations=[
            dict(state=i+1, energy_ev=float(e*HARTREE_EV), oscillator_strength=float(strengths[i]))
            for i, e in enumerate(roots)
        ])
    return data


def dmrg(spec, emit, workdir):
    try:
        from pyblock2.driver.core import DMRGDriver, SymmetryTypes
    except (ImportError, OSError) as error:
        raise ValueError("DMRG 엔진이 필요합니다. 설치본은 bash install-linux.sh --dmrg, 소스는 uv sync --group dmrg를 실행하세요.") from error
    options = spec["analysis"]
    n, ne = options["orbitals"], options["electrons"]
    bond, sweeps = options["bond_dimension"], options["sweeps"]
    mf, occupied = _reference(spec, workdir, 100)
    core = occupied - ne // 2
    if core < 0 or core+n > mf.mo_coeff.shape[1]:
        raise ValueError("지정한 활성 전자 또는 궤도가 전체 분자 공간을 벗어납니다.")
    if n * bond**2 * 192 > spec["memory_mb"] * 2**19:
        raise ValueError("활성 공간 또는 결합 차원을 줄이세요. DMRG 메모리 예산을 초과합니다.")
    cas = mcscf.CASCI(mf, n, ne)
    h, constant = cas.get_h1eff()
    g = ao2mo.restore(1, cas.get_h2eff(), n)
    emit("stage", {"name": "dmrg", "message": f"SU(2) DMRG({ne}, {n}) · 최대 결합 차원 {bond}"})
    from block2 import Random
    with TemporaryDirectory(dir=workdir) as scratch:
        driver = DMRGDriver(scratch=scratch, stack_mem=min(2**31, spec["memory_mb"]*2**19),
                            n_threads=spec["threads"], symm_type=SymmetryTypes.SU2)
        try:
            Random.rand_seed(1234)
            driver.initialize_system(n_sites=n, n_elec=ne, spin=0)
            mpo = driver.get_qc_mpo(h, g, ecore=constant, iprint=0)
            warm = max(4, bond//2)
            ket = driver.get_random_mps(tag="KET", bond_dim=warm, nroots=1)
            driver.dmrg(mpo, ket, n_sweeps=sweeps, bond_dims=[warm, warm, bond],
                        noises=[1e-5, 1e-6, 0.], thrds=[1e-9, 1e-10, 1e-12],
                        tol=0., iprint=0)
            dims, discarded, energy = driver.get_dmrg_results()
            energies = energy.reshape(-1)
            del ket, mpo
        finally:
            driver.finalize()
    if not np.all(np.isfinite(energies)) or not np.all(np.isfinite(discarded)) or len(energies) < 2:
        raise ValueError("DMRG 스윕 기록이 올바르지 않습니다.")
    rows = [dict(sweep=i+1, bond_dimension=int(dims[i]), energy_hartree=float(e),
                 discarded_weight=float(discarded[i])) for i, e in enumerate(energies)]
    converged = bool(len(rows) >= 4 and dims[-1] == dims[-2] == bond and abs(energies[-1]-energies[-2]) < 1e-8)
    warnings = ["정준 RHF 궤도의 고정 활성 공간입니다. 결합 차원을 늘리고 활성 궤도 선택을 검증하세요."]
    if not converged:
        warnings.append("최대 결합 차원에서 연속 스윕의 에너지 변화가 10⁻⁸ Eh 미만인지 확인하지 못했습니다.")
    return dict(rows=rows, converged=converged, method="SU(2) two-site DMRG-CASCI", block2_version=version("block2"),
                active_orbitals=list(range(core+1, core+n+1)), active_electrons=ne, seed=1234,
                reference_hartree=float(mf.e_tot), energy_hartree=float(energies[-1]), warnings=warnings)
