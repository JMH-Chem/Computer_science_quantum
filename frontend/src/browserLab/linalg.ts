// Dense real matrices for the bounded (at most 16 basis functions) browser lab.
export type Matrix = Float64Array;
export function multiply(a: Matrix, b: Matrix, n: number, transposeA = false) {
  const c = new Float64Array(n * n);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < n; k++) {
      const aik = a[transposeA ? k * n + i : i * n + k];
      for (let j = 0; j < n; j++) c[i * n + j] += aik * b[k * n + j];
    }
  return c;
}
export function dot(a: Matrix, b: Matrix) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// Orthogonal Jacobi rotations. Each column of V is an eigenvector.
export function eigen(matrix: Matrix, n: number) {
  const a = matrix.slice(),
    v = new Float64Array(n * n);
  for (let i = 0; i < n; i++) v[i * n + i] = 1;
  for (let iteration = 0; iteration < 100 * n * n; iteration++) {
    let p = 0,
      q = 0,
      max = 0;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        if (Math.abs(a[i * n + j]) > max) {
          p = i;
          q = j;
          max = Math.abs(a[i * n + j]);
        }
      }
    if (max < 1e-13) {
      const order = Array.from({ length: n }, (_, i) => i).sort(
        (i, j) => a[i * n + i] - a[j * n + j],
      );
      const values = order.map((i) => a[i * n + i]);
      const vectors = v.map((_, k) => v[k - (k % n) + order[k % n]]);
      if (!values.every(Number.isFinite)) break;
      return { values, vectors };
    }
    const pp = a[p * n + p],
      qq = a[q * n + q],
      pq = a[p * n + q];
    const angle = 0.5 * Math.atan2(2 * pq, qq - pp);
    const c = Math.cos(angle),
      s = Math.sin(angle);
    for (let k = 0; k < n; k++) {
      if (k !== p && k !== q) {
        const kp = a[k * n + p],
          kq = a[k * n + q];
        a[k * n + p] = a[p * n + k] = c * kp - s * kq;
        a[k * n + q] = a[q * n + k] = s * kp + c * kq;
      }
      const vp = v[k * n + p],
        vq = v[k * n + q];
      v[k * n + p] = c * vp - s * vq;
      v[k * n + q] = s * vp + c * vq;
    }
    a[p * n + p] = c * c * pp + s * s * qq - 2 * s * c * pq;
    a[q * n + q] = s * s * pp + c * c * qq + 2 * s * c * pq;
    a[p * n + q] = a[q * n + p] = 0;
  }
  throw new Error("행렬을 대각화할 수 없습니다. 원자 좌표를 확인해 주세요.");
}

// Solve an augmented linear system with partial pivoting. Dependent DIIS
// residuals are discarded by the caller instead of amplifying round-off.
function solve(rows: number[][]) {
  const n = rows.length;
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++)
      if (Math.abs(rows[i][j]) > Math.abs(rows[pivot][j])) pivot = i;
    if (Math.abs(rows[pivot][j]) < 1e-13) return null;
    [rows[j], rows[pivot]] = [rows[pivot], rows[j]];
    const scale = rows[j][j];
    for (let k = j; k <= n; k++) rows[j][k] /= scale;
    for (let i = 0; i < n; i++)
      if (i !== j) {
        const coef = rows[i][j];
        for (let k = j; k <= n; k++) rows[i][k] -= coef * rows[j][k];
      }
  }
  return rows.map((row) => row[n]);
}

export type Iteration = { fock: Matrix; residual: Matrix };
export function extrapolate(history: Iteration[]): Matrix {
  while (history.length > 1) {
    const gram = history.map((a) =>
      history.map((b) => dot(a.residual, b.residual)),
    );
    const scale = Math.max(...gram.map((row, i) => row[i]));
    if (scale === 0) break;
    const weights = solve([
      ...gram.map((row) => [...row.map((x) => x / scale), 1, 0]),
      [...history.map(() => 1), 0, 1],
    ]);
    if (weights && weights.every((w) => Math.abs(w) < 1e4)) {
      return history[0].fock.map((_, k) =>
        history.reduce((x, item, i) => x + weights[i] * item.fock[k], 0),
      );
    }
    history.shift();
  }
  return history.at(-1)!.fock;
}
