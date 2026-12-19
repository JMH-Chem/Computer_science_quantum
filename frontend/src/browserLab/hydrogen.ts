import { integrals } from "./integrals.ts";

export const minDistance = 0.3;
export const maxDistance = 3;
export type Method = "rhf" | "fci";
export type HydrogenInput = { distance: number; method: Method };
export const fmtDistance = (v: number) =>
  v
    .toFixed(5)
    .replace(/(\.\d\d)0+$/, "$1")
    .replace(/(\.\d{3,}?)0+$/, "$1");

// In homonuclear H₂ the symmetry-adapted bonding (g) and antibonding
// (u) orbitals diagonalize the RHF Fock matrix. In this minimal basis the
// even-singlet CI space consists of the g² and u² determinants alone.
export function hydrogen(distance: number) {
  if (
    !Number.isFinite(distance) ||
    distance < minDistance ||
    distance > maxDistance
  )
    throw new Error("결합 거리는 0.30 Å부터 3.00 Å까지 입력하세요.");
  const { S, h, eri, nuclear } = integrals([
    { symbol: "H", position: [0, 0, 0] },
    { symbol: "H", position: [0, 0, distance] },
  ]);
  const g = S[0] + S[1],
    u = S[0] - S[1];
  const gg = (h[0] + h[1]) / g,
    uu = (h[0] - h[1]) / u;
  // (AA|AA), (AA|BB), (AA|AB), (AB|AB), in chemists' notation.
  const a = eri[0],
    b = eri[3],
    c = eri[1],
    d = eri[5];
  const rhf = 2 * gg + (a + b + 4 * c + 2 * d) / (2 * g * g) + nuclear;
  const excited = 2 * uu + (a + b - 4 * c + 2 * d) / (2 * u * u) + nuclear;
  const coupling = (a - b) / (2 * g * u);
  const fci = (rhf + excited) / 2 - Math.hypot((rhf - excited) / 2, coupling);
  return { distance, rhf, fci };
}

export type EnergyPoint = ReturnType<typeof hydrogen>;
export function hydrogenMinimum(method: Method) {
  let lo = minDistance,
    hi = maxDistance;
  const ratio = (Math.sqrt(5) - 1) / 2;
  let left = hydrogen(hi - ratio * (hi - lo));
  let right = hydrogen(lo + ratio * (hi - lo));
  for (let i = 0; i < 40; i++) {
    if (left[method] < right[method]) {
      hi = right.distance;
      right = left;
      left = hydrogen(hi - ratio * (hi - lo));
    } else {
      lo = left.distance;
      left = right;
      right = hydrogen(lo + ratio * (hi - lo));
    }
  }
  return hydrogen(Number(((lo + hi) / 2).toFixed(5)));
}

export function hydrogenCurve() {
  return Array.from({ length: 109 }, (_, i) => hydrogen((12 + i) / 40));
}

// Hydrogen, finite proton mass. Vacuum wavelength without fine structure.
export function emission(upper: number, lower: number) {
  if (
    !Number.isInteger(upper) ||
    !Number.isInteger(lower) ||
    lower < 1 ||
    upper > 12 ||
    lower >= upper
  )
    throw new Error(
      "처음 준위는 마지막 준위보다 커야 합니다. 1부터 12까지의 정수를 선택하세요.",
    );
  const wavenumber = 10967758.34 * (1 / lower ** 2 - 1 / upper ** 2);
  return {
    upper,
    lower,
    nm: 1e9 / wavenumber,
    eV: 1.239841984332e-6 * wavenumber,
  };
}
