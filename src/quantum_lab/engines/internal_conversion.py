"""0 K displaced harmonic, first-derivative S1 -> S0 golden-rule estimate."""
from __future__ import annotations

import numpy as np
from pyscf import gto, lib
from scipy.constants import hbar, physical_constants
from scipy.stats import poisson

from .molecular import HARTREE_EV
from .wavepacket import U_IN_ELECTRON_MASS

HBAR_EV_S = hbar/physical_constants["electron volt"][0]


def _couplings(reference, modes, transition, surface, emit):
    """CIS singles contraction with derivatives of the occupied determinant.

    Align the displaced occupied orbitals by polar decomposition before taking
    differences. The AO cross overlap includes moving-basis contributions.
    """
    origin = reference.mol
    co, cv = transition.occupied, transition.virtual
    derivatives = []
    for i, mode in enumerate(modes):
        emit("stage", {"name": "internal_conversion", "message": f"모드별 S₁→S₀ 미분 결합 {i+1}/{len(modes)}"})
        step = .001  # sqrt(amu) * bohr
        projections = []
        for sign in (-1, 1):
            geometry = origin.atom_coords() + sign*step*mode
            mf = surface.reference(geometry * lib.param.BOHR)
            overlap = gto.intor_cross("int1e_ovlp", origin, mf.mol) @ mf.mo_coeff[:, mf.mo_occ == 2]
            left, singular, right = np.linalg.svd(co.T @ overlap)
            if singular.min() < .999:
                raise ValueError("변위 전후의 점유 공간이 달라 미분 결합을 구할 수 없습니다.")
            projections.append(cv.T @ overlap @ right.T @ left.T)
        diff = (projections[1]-projections[0])/(2*step*np.sqrt(U_IN_ELECTRON_MASS))
        derivatives.append(-np.sqrt(2)*np.sum(transition.x*diff.T))
    return np.asarray(derivatives)


def _density(quanta, shifts, couplings, gap, widths):
    """Bin final vibrational energies, retaining coherent promoting-mode terms.

    For each final product state store moments F², F*V, V². Recursive expansion
    F' = F*f, V' = V*f + F*g gives the exact sum within each energy bin.
    """
    quanta = np.asarray(quanta)
    if (not np.all(np.isfinite(quanta) & (quanta > 0)) or not np.isfinite(couplings).all()
            or not np.isfinite(shifts).all() or gap <= 0):
        raise ValueError("내부전환에 필요한 에너지 또는 모드가 올바르지 않습니다.")
    limit = gap + max(widths)*12
    spacing = min(widths)/(128*len(quanta))
    bins = int(np.ceil(limit/spacing)) + 1
    if bins > 300000 or np.min(quanta) < 0.0025:
        raise ValueError("매우 낮은 진동수 또는 큰 전이 에너지로 인해 조화 모드 근사를 보류했습니다.")
    moments = np.array([[1.], [0.], [0.]])
    for quantum, shift, coupling in zip(quanta, shifts, couplings, strict=True):
        stride = round(quantum/spacing)
        # At zero displacement the derivative still excites one quantum.
        orders = min((bins-1)//stride, int(poisson.ppf(1-1e-14, shift**2))+40)
        n = np.arange(orders+1)
        f = np.sqrt(poisson.pmf(n, shift**2))
        if shift < 0:
            f[1::2] *= -1
        g = coupling*(np.sqrt(n)*np.r_[0., f[:-1]]-shift*f)
        updated = np.zeros((3, min(bins, len(moments[0])+orders*stride)))
        for j, (a, b) in enumerate(zip(f, g, strict=True)):
            start = j*stride
            target = updated[:, start:start+len(moments[0])]
            ff, fv, vv = moments[:, :target.shape[1]]
            target[0] += a*a*ff
            target[1] += a*a*fv + a*b*ff
            target[2] += a*a*vv + 2*a*b*fv + b*b*ff
        moments = updated
    energy = spacing*np.arange(moments.shape[1])
    weights = np.maximum(0., moments[2])
    rates = []
    for width in widths:
        gaussian = np.exp(-.5*((gap-energy)/width)**2)/(np.sqrt(2*np.pi)*width)
        rates.append(float(2*np.pi/HBAR_EV_S * (gaussian @ weights)))
    return rates, spacing


def estimate(ground, surface, modes, shifts, quanta, gap, width, emit):
    from .emission import _transition
    _, transition, _ = _transition(ground, 1, None)
    d = _couplings(ground, modes, transition, surface, emit)
    # Atomic units of mass-weighted momentum, converted to eV.
    strength = d * np.sqrt(quanta/(2*HARTREE_EV)) * HARTREE_EV
    widths = [width/2, width, 2*width]
    rates, spacing = _density(quanta, shifts, strength, gap, widths)
    if not np.isfinite(rates).all() or max(rates) <= 0:
        raise ValueError("내부전환 결합 또는 유효 진동 상태밀도가 수치적으로 0입니다. 수율 판정을 보류합니다.")
    return dict(model="S1-S0 TDA singles, first derivative, displaced parallel harmonic modes, 0 K",
                mode_couplings_ev=strength.tolist(), signed_shifts=shifts.tolist(), bin_ev=spacing,
                assumed_width_ev=width, rate_per_second=rates[1],
                sensitivity=[dict(width_ev=w, rate_per_second=r) for w, r in zip(widths, rates, strict=True)])
