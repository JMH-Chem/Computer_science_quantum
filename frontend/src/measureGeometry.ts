const subtract = (a: number[], b: number[]) => a.map((n, axis) => n - b[axis]);
const dot = (a: number[], b: number[]) =>
  a.reduce((s, n, i) => s + n * b[i], 0);
const cross = (a: number[], b: number[]) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
function unit(vector: number[]) {
  const length = Math.hypot(...vector);
  return length > 1e-12 && Number.isFinite(length)
    ? vector.map((n) => n / length)
    : null;
}

// Positions are in Å. For A–B–C–D, rotate from the ABC to the BCD plane
// about B→C, using the same signed torsion convention as RDKit.
export function measureGeometry(points: number[][]): number | null {
  if (
    points.length < 2 ||
    points.length > 4 ||
    points.some((p) => p.length !== 3 || !p.every(Number.isFinite))
  )
    return null;
  const [a, b, c, d] = points;
  const ba = subtract(a, b);
  if (points.length === 2) {
    const distance = Math.hypot(...ba);
    return Number.isFinite(distance) ? distance : null;
  }
  const u = unit(ba),
    axis = unit(subtract(c, b));
  if (!u || !axis) return null;
  const degrees = 180 / Math.PI;
  if (points.length === 3)
    return Math.atan2(Math.hypot(...cross(u, axis)), dot(u, axis)) * degrees;
  const cd = unit(subtract(d, c));
  if (!cd) return null;
  const firstNormal = unit(cross(axis, u)),
    secondNormal = unit(cross(axis, cd));
  if (!firstNormal || !secondNormal) return null;
  return (
    Math.atan2(
      dot(cross(firstNormal, secondNormal), axis),
      dot(firstNormal, secondNormal),
    ) * degrees
  );
}
