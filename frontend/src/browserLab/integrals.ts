// Contracted Cartesian s and p Gaussians, atomic units. Exponents and
// coefficients: STO-3G (Hehre, Stewart & Pople, JCP 51, 2657, 1969),
// using the precision of the PySCF STO-3G data for numerical comparisons.
export const bohr = 0.52917721092;
export type Vector = [number, number, number];
export type Center = { symbol: string; position: Vector };
const shells: Record<string, [Vector, Vector?]> = {
  H: [[3.42525091, 0.62391373, 0.1688554]],
  He: [[6.36242139, 1.158923, 0.31364979]],
  Li: [
    [16.119575, 2.9362007, 0.7946505],
    [0.6362897, 0.1478601, 0.0480887],
  ],
  Be: [
    [30.167871, 5.4951153, 1.4871927],
    [1.3148331, 0.3055389, 0.0993707],
  ],
  B: [
    [48.791113, 8.8873622, 2.405267],
    [2.2369561, 0.5198205, 0.1690618],
  ],
  C: [
    [71.616837, 13.045096, 3.5305122],
    [2.9412494, 0.6834831, 0.2222899],
  ],
  N: [
    [99.106169, 18.052312, 4.8856602],
    [3.7804559, 0.8784966, 0.2857144],
  ],
  O: [
    [130.70932, 23.808861, 6.4436083],
    [5.0331513, 1.1695961, 0.380389],
  ],
  F: [
    [166.67913, 30.360812, 8.2168207],
    [6.4648032, 1.5022812, 0.4885885],
  ],
  Ne: [
    [207.01561, 37.708151, 10.205297],
    [8.2463151, 1.9162662, 0.6232293],
  ],
};
const elements = Object.keys(shells);
export const atomicNumber = (symbol: string) => elements.indexOf(symbol) + 1;
export const distance = (a: Vector, b: Vector) =>
  Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const axes = [0, 1, 2] as const;
const core: Vector = [0.15432897, 0.53532814, 0.44463454];
const valenceS: Vector = [-0.09996723, 0.39951283, 0.70011547];
const valenceP: Vector = [0.15591627, 0.60768372, 0.39195739];

function orbital(center: Vector, exp: Vector, weight: Vector, axis = -1) {
  const power = axis < 0 ? 1.5 : 2.5;
  let norm = 0;
  for (const i of axes)
    for (const j of axes)
      norm +=
        weight[i] *
        weight[j] *
        ((2 * Math.sqrt(exp[i] * exp[j])) / (exp[i] + exp[j])) ** power;
  const primitives = exp.map((a, i) => ({
    a,
    c:
      (weight[i] *
        ((2 * a) / Math.PI) ** 0.75 *
        (axis < 0 ? 1 : 2 * Math.sqrt(a))) /
      Math.sqrt(norm),
  }));
  return { center, axis, primitives };
}
type Orbital = ReturnType<typeof orbital>;

// Hermite expansion of the product along one axis (the exponential factor
// is included once for all axes). "raised" is its overlap moment with two
// extra powers at B, used for the second derivative in the kinetic energy.
function productAxis(
  pa: number,
  pb: number,
  w: number,
  l: boolean,
  r: boolean,
) {
  const moment = r ? pb : 1;
  const next = pb * moment + (r ? w : 0);
  const upper = pb * next + (r ? 2 : 1) * w * moment;
  const raised = l ? pa * upper + (r ? 3 : 2) * w * next : upper;
  const e =
    l && r
      ? [pa * pb + w, (pa + pb) * w, w * w]
      : l || r
        ? [l ? pa : pb, w]
        : [1];
  return { raised, e };
}
type Term = { x: number; y: number; z: number; e: number; phase: number };
type Pair = {
  p: number;
  center: Vector;
  factor: number;
  terms: Term[];
  order: number;
};

// Values (-2a)^m F_m(a |r|²) for all required Boys orders. Positive series
// for the highest order and downward recurrence avoid cancellation at zero.
function boys(a: number, r2: number, order: number, out: Float64Array) {
  const t = a * r2;
  if (t > 40) {
    out[0] = 0.5 * Math.sqrt(Math.PI / t);
    for (let m = 1; m <= order; m++)
      out[m] = ((2 * m - 1) * out[m - 1]) / (2 * t);
  } else {
    const exp = Math.exp(-t);
    let term = 1 / (2 * order + 1),
      sum = term;
    for (let k = 1; k <= 160; k++) {
      term *= (2 * t) / (2 * (order + k) + 1);
      sum += term;
      if (term < 1e-16 * sum) break;
    }
    out[order] = sum * exp;
    for (let m = order; m > 0; m--)
      out[m - 1] = (2 * t * out[m] + exp) / (2 * m - 1);
  }
  let factor = 1;
  for (let m = 1; m <= order; m++) {
    factor *= -2 * a;
    out[m] *= factor;
  }
}

function hermite(
  t: number,
  u: number,
  v: number,
  m: number,
  dx: number,
  dy: number,
  dz: number,
  f: Float64Array,
): number {
  if (t > 0)
    return (
      dx * hermite(t - 1, u, v, m + 1, dx, dy, dz, f) +
      (t > 1 ? (t - 1) * hermite(t - 2, u, v, m + 1, dx, dy, dz, f) : 0)
    );
  if (u > 0)
    return (
      dy * hermite(0, u - 1, v, m + 1, dx, dy, dz, f) +
      (u > 1 ? (u - 1) * hermite(0, u - 2, v, m + 1, dx, dy, dz, f) : 0)
    );
  if (v > 0)
    return (
      dz * hermite(0, 0, v - 1, m + 1, dx, dy, dz, f) +
      (v > 1 ? (v - 1) * hermite(0, 0, v - 2, m + 1, dx, dy, dz, f) : 0)
    );
  return f[m];
}

function coulomb(pair: Pair, other: Vector, f: Float64Array, second?: Pair) {
  const dx = pair.center[0] - other[0],
    dy = pair.center[1] - other[1],
    dz = pair.center[2] - other[2];
  const a = second ? (pair.p * second.p) / (pair.p + second.p) : pair.p;
  boys(a, dx * dx + dy * dy + dz * dz, pair.order + (second?.order ?? 0), f);
  let value = 0;
  for (const left of pair.terms) {
    if (!second)
      value += left.e * hermite(left.x, left.y, left.z, 0, dx, dy, dz, f);
    else
      for (const right of second.terms)
        value +=
          left.e *
          right.phase *
          hermite(
            left.x + right.x,
            left.y + right.y,
            left.z + right.z,
            0,
            dx,
            dy,
            dz,
            f,
          );
  }
  return value;
}

function contract(
  left: Orbital,
  right: Orbital,
  nuclei: { center: Vector; z: number }[],
  scratch: Float64Array,
) {
  const pairs: Pair[] = [];
  const r2 = distance(left.center, right.center) ** 2;
  const dipole: Vector = [0, 0, 0];
  let overlap = 0,
    kinetic = 0,
    attraction = 0;
  for (const { a, c } of left.primitives)
    for (const { a: b, c: d } of right.primitives) {
      const p = a + b;
      const factor = c * d * Math.exp((-a * b * r2) / p);
      const center = axes.map(
        (k) => (a * left.center[k] + b * right.center[k]) / p,
      ) as Vector;
      const xyz = axes.map((k) =>
        productAxis(
          center[k] - left.center[k],
          center[k] - right.center[k],
          0.5 / p,
          left.axis === k,
          right.axis === k,
        ),
      );
      const terms: Term[] = [];
      for (const [x, ex] of xyz[0].e.entries())
        for (const [y, ey] of xyz[1].e.entries())
          for (const [z, ez] of xyz[2].e.entries()) {
            const e = ex * ey * ez;
            if (e) terms.push({ x, y, z, e, phase: (x + y + z) % 2 ? -e : e });
          }
      if (!terms.length) continue;
      const pair = {
        p,
        center,
        factor,
        terms,
        order: Number(left.axis >= 0) + Number(right.axis >= 0),
      };
      pairs.push(pair);
      const scale = factor * (Math.PI / p) ** 1.5;
      const s = scale * xyz[0].e[0] * xyz[1].e[0] * xyz[2].e[0];
      overlap += s;
      kinetic += b * (right.axis < 0 ? 3 : 5) * s;
      for (const k of axes) {
        const other = scale * xyz[(k + 1) % 3].e[0] * xyz[(k + 2) % 3].e[0];
        kinetic -= 2 * b * b * xyz[k].raised * other;
        dipole[k] += center[k] * s + (xyz[k].e[1] ?? 0) * other;
      }
      for (const nucleus of nuclei)
        attraction -=
          ((nucleus.z * 2 * Math.PI * factor) / p) *
          coulomb(pair, nucleus.center, scratch);
    }
  return { pairs, overlap, h: kinetic + attraction, dipole };
}

function repulsion(first: Pair[], second: Pair[], scratch: Float64Array) {
  let integral = 0;
  for (const l of first)
    for (const r of second)
      integral +=
        (l.factor * r.factor * coulomb(l, r.center, scratch, r)) /
        (l.p * r.p * Math.sqrt(l.p + r.p));
  return 2 * Math.PI ** 2.5 * integral;
}

// Inputs in Å. Row-major one-electron matrices and chemists' (ij|kl) ERIs.
export function integrals(atoms: Center[]) {
  const nuclei = atoms.map(({ symbol, position }) => ({
    symbol,
    z: atomicNumber(symbol),
    center: position.map((x) => x / bohr) as Vector,
  }));
  const orbitals = nuclei.flatMap(({ symbol, center }) => {
    const [inner, outer] = shells[symbol];
    return [
      orbital(center, inner, core),
      ...(outer
        ? [
            orbital(center, outer, valenceS),
            ...axes.map((k) => orbital(center, outer, valenceP, k)),
          ]
        : []),
    ];
  });
  const n = orbitals.length,
    size = n * n;
  const S = new Float64Array(size),
    h = new Float64Array(size),
    eri = new Float64Array(size * size);
  const dipole = axes.map(() => new Float64Array(size));
  const scratch = new Float64Array(5);
  let nuclear = 0;
  for (const [i, a] of nuclei.entries())
    for (const b of nuclei.slice(0, i))
      nuclear += (a.z * b.z) / distance(a.center, b.center);
  const pairs: { ij: number; ji: number; pairs: Pair[] }[] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      const ij = i * n + j,
        ji = j * n + i;
      const pair = contract(orbitals[i], orbitals[j], nuclei, scratch);
      S[ij] = S[ji] = pair.overlap;
      h[ij] = h[ji] = pair.h;
      for (const k of axes) dipole[k][ij] = dipole[k][ji] = pair.dipole[k];
      pairs.push({ ij, ji, pairs: pair.pairs });
      for (const other of pairs) {
        const value = repulsion(pair.pairs, other.pairs, scratch);
        for (const ab of [ij, ji])
          for (const cd of [other.ij, other.ji])
            eri[ab * size + cd] = eri[cd * size + ab] = value;
      }
    }
  return { n, S, h, eri, dipole, nuclear, nuclei };
}
