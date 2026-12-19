import { axes, integrals } from "./integrals.ts";
import {
  dot,
  eigen,
  extrapolate,
  multiply,
  type Matrix,
  type Iteration,
} from "./linalg.ts";
import { readGeometry } from "./geometry.ts";

export function runRHF(source: string) {
  const { atoms, electrons } = readGeometry(source);
  const { n, S, h, eri, dipole, nuclear, nuclei } = integrals(atoms);
  const occ = electrons / 2;
  const overlap = eigen(S, n);
  if (overlap.values[0] < 1e-7)
    throw new Error(
      "기저 함수들이 거의 겹칩니다. 원자 사이 거리를 늘려 보세요.",
    );
  const X = overlap.vectors.map((v, k) => v / Math.sqrt(overlap.values[k % n]));
  const orbitals = (f: Matrix) => {
    const { values, vectors } = eigen(
      multiply(X, multiply(f, X, n), n, true),
      n,
    );
    const coefficients = multiply(X, vectors, n);
    const density = new Float64Array(n * n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        for (let a = 0; a < occ; a++)
          density[i * n + j] +=
            2 * coefficients[i * n + a] * coefficients[j * n + a];
    return { density, values };
  };
  function buildFock(D: Matrix) {
    const f = h.slice();
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++)
        for (let k = 0; k < n; k++)
          for (let l = 0; l < n; l++)
            f[i * n + j] +=
              D[k * n + l] *
              (eri[((i * n + j) * n + k) * n + l] -
                0.5 * eri[((i * n + k) * n + j) * n + l]);
    return f;
  }
  // Superpose spherical atomic populations to avoid starting in an
  // unphysical charge distribution or the wrong symmetry (e.g. N₂).
  const atomic = new Float64Array(n * n);
  let index = 0;
  for (const { z } of nuclei) {
    const populations =
      z <= 2
        ? [z]
        : [2, Math.min(2, z - 2), ...Array(3).fill(Math.max(0, z - 4) / 3)];
    for (const population of populations)
      atomic[index++ * (n + 1)] = population;
  }
  let D: Matrix = orbitals(buildFock(atomic)).density;
  const history: Iteration[] = [];
  const iterations: number[] = [];
  for (let cycle = 0; cycle < 80; cycle++) {
    const fock = buildFock(D);
    const energy = nuclear + 0.5 * (dot(D, h) + dot(D, fock));
    const fds = multiply(fock, multiply(D, S, n), n);
    const residual = fds.map(
      (x, i) => x - fds[(i % n) * n + Math.floor(i / n)],
    );
    const error = Math.sqrt(dot(residual, residual));
    const change = Math.abs(energy - (iterations.at(-1) ?? Infinity));
    iterations.push(energy);
    if (change < 1e-10 && error < 1e-8) {
      // A commuting density alone can be an excited solution. Recheck the
      // occupied subspace by filling the final orbitals from lowest energy.
      const { values, density } = orbitals(fock);
      const delta = density.map((x, i) => x - D[i]);
      if (dot(delta, delta) < 1e-12) {
        const moments = axes.map(
          (k) =>
            nuclei.reduce((sum, a) => sum + a.z * a.center[k], 0) -
            dot(D, dipole[k]),
        );
        return {
          energy,
          iterations,
          orbitals: values,
          electrons,
          functions: n,
          dipoleDebye: Math.hypot(...moments) * 2.5417464157449032,
          residual: error,
          nuclear,
        };
      }
    }
    history.push({ fock, residual });
    if (history.length > 7) history.shift();
    D = orbitals(extrapolate(history)).density;
  }
  throw new Error(
    "80회 안에 전자 분포가 수렴하지 않았습니다. 원자 사이 거리를 확인하거나 설치판에서 다른 계산 방법을 시도해 보세요.",
  );
}
export type RHFResult = ReturnType<typeof runRHF>;
