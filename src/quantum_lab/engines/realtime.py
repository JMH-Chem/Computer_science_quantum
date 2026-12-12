"""Delta-kick length-gauge real-time restricted HF / adiabatic Kohn-Sham evolution."""
from __future__ import annotations

import numpy as np
from scipy.constants import physical_constants

from .many_body import _reference
from .molecular import HARTREE_EV

AU_FS = physical_constants["atomic unit of time"][0]*1e15
AU_DEBYE = 2.541746473


def _unitary(hamiltonian, dt):
    energies, u = np.linalg.eigh(hamiltonian)
    return (u * np.exp(-1j*dt*energies)) @ u.conj().T


def _spectrum(response, dt, kick, damping):
    """Directional dipole strength density per eV, with zero padding only for display."""
    n = len(response)
    length = 2**int(np.ceil(np.log2(8*n)))
    omega = 2*np.pi*np.fft.rfftfreq(length, dt)
    windowed = response*np.exp(-np.arange(n)*dt*damping/HARTREE_EV)
    windowed[[0, -1]] *= .5
    imaginary = -np.fft.rfft(windowed, length).imag*dt/kick
    strength = 2*omega*imaginary/(np.pi*HARTREE_EV)
    keep = (omega*HARTREE_EV <= 60.)
    return dict(energy_ev=(omega[keep]*HARTREE_EV).tolist(), strength_per_ev=strength[keep].tolist())


def real_time(spec, emit, workdir):
    options = spec["analysis"]
    mf, n = _reference(spec, workdir, 40)
    dt, axis, kick = options["dt_au"], "xyz".index(options["axis"]), options["kick"]
    steps = options["steps"]
    c = mf.mo_coeff
    h = mf.get_hcore()
    r = mf.mol.intor_symmetric("int1e_r", comp=3)
    position = c.T @ r[axis] @ c
    static = mf.make_rdm1()
    occupied = _unitary(position, kick)[:, :n]
    ground_dipole = mf.dip_moment(dm=static, unit="Debye", verbose=0)

    def fields(q):
        dm = 2*q @ q.conj().T
        density = c @ dm @ c.T
        potential = mf.get_veff(mf.mol, density, hermi=1)
        fock = c.T @ (h + potential) @ c
        if not np.isfinite(fock).all() or not np.allclose(fock, fock.conj().T, atol=1e-10, rtol=0):
            raise ValueError("시간 의존 Fock 행렬이 에르미트 조건을 만족하지 않습니다.")
        return fock, density, potential

    def advance(q, current):
        # Implicit exponential midpoint rule, with an explicit residual bound.
        half = _unitary(current, dt/2) @ q
        for iteration in range(1, 17):
            midpoint, _, _ = fields(half)
            u = _unitary(midpoint, dt/2)
            updated = u @ q
            if np.linalg.norm(updated - half) < 1e-10:
                return u @ updated, iteration
            half = updated
        raise ValueError("중간 시각의 전자밀도가 수렴하지 않았습니다. 시간 간격을 줄이세요.")

    rows = []
    energies = []
    maximum_error = 0.
    iterations = 0
    for i in range(steps+1):
        fock, density, potential = fields(occupied)
        energy = float(mf.energy_tot(dm=density, h1e=h, vhf=potential).real)
        if not np.isfinite(energy):
            raise ValueError("실시간 전파 에너지가 유한하지 않습니다.")
        energies.append(energy)
        dipole = -np.einsum("xij,ji->x", r, density.real-static)
        error = float(np.linalg.norm(occupied.conj().T @ occupied-np.eye(n)))
        maximum_error = max(maximum_error, error)
        rows.append(dict(time_fs=i*dt*AU_FS, energy_hartree=energy,
                         delta_x_debye=float(dipole[0]*AU_DEBYE), delta_y_debye=float(dipole[1]*AU_DEBYE),
                         delta_z_debye=float(dipole[2]*AU_DEBYE), delta_parallel_au=float(dipole[axis]),
                         midpoint_iterations=iterations))
        if i % max(1, steps//50) == 0:
            emit("stage", {"name": "real_time", "message": f"전자밀도 전파 {i}/{steps} · {i*dt*AU_FS:.5f} fs"})
        if i < steps:
            occupied, iterations = advance(occupied, fock)
    drift = float(np.ptp(energies))
    excitation = float(energies[0]-mf.e_tot)
    if maximum_error > 1e-8 or drift > max(1e-9, abs(excitation)*.01):
        raise ValueError("전자 전파의 직교성 또는 에너지 보존 오차가 큽니다. 시간 간격과 SCF 조건을 확인하세요.")
    warnings = ["고정 핵 단일 방향 약한 충격 응답입니다. 시간 간격과 충격 세기를 줄이고 전파 길이를 늘려 비교하세요."]
    if np.exp(-steps*dt*options["damping_ev"]/HARTREE_EV) > .05:
        warnings.append("전파 끝에서 감쇠 창이 5%보다 큽니다. 유한 시간에 따른 잔물결과 음수는 흡수선으로 해석하지 마세요.")
    return dict(method="RT-TDHF" if spec["method"] == "HF" else "RT-TDDFT", axis=options["axis"],
                kick_au=kick, dt_au=dt, damping_ev=options["damping_ev"], ground_dipole_debye=ground_dipole.tolist(),
                energy_hartree=float(mf.e_tot), impulse_energy_hartree=excitation,
                energy_range_hartree=drift, max_orthogonality_error=maximum_error,
                resolution_ev=float(2*np.pi*HARTREE_EV/(steps*dt)),
                spectrum=_spectrum(np.array([p["delta_parallel_au"] for p in rows]), dt, kick, options["damping_ev"]),
                rows=rows, warnings=warnings)
