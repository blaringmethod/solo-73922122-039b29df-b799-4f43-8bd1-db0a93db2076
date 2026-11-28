import type { Pt } from './types';

/** 3×3 单应矩阵，行主序，长度 9 */
export type Mat3 = number[];

/**
 * 由 4 组对应点求单应矩阵 H，使 dst_i ≅ H · src_i（齐次意义下）。
 * 使用 8 未知量（h33=1）+ 高斯消元（部分主元）。
 */
export function homographyFromPoints(src: Pt[], dst: Pt[]): Mat3 {
  const n = 8;
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const u = src[i].x;
    const v = src[i].y;
    const x = dst[i].x;
    const y = dst[i].y;
    A.push([u, v, 1, 0, 0, 0, -x * u, -x * v]);
    b.push(x);
    A.push([0, 0, 0, u, v, 1, -y * u, -y * v]);
    b.push(y);
  }
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    }
    if (Math.abs(A[piv][col]) < 1e-14) {
      throw new Error('单应矩阵奇异：四角退化（可能有重合点）');
    }
    if (piv !== col) {
      const ta = A[piv];
      A[piv] = A[col];
      A[col] = ta;
      const tb = b[piv];
      b[piv] = b[col];
      b[col] = tb;
    }
    const inv = 1 / A[col][col];
    for (let r = col + 1; r < n; r++) {
      const f = A[r][col] * inv;
      if (f === 0) continue;
      for (let c = col; c < n; c++) A[r][c] -= f * A[col][c];
      b[r] -= f * b[col];
    }
  }
  const h = new Array<number>(8).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let c = r + 1; c < n; c++) s -= A[r][c] * h[c];
    h[r] = s / A[r][r];
  }
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/** 单位正方形 (0,0)(1,0)(1,1)(0,1) → 四角 quad 的单应矩阵 */
export function unitSquareToQuad(quad: Pt[]): Mat3 {
  return homographyFromPoints(
    [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ],
    quad,
  );
}

export function applyMat3(m: Mat3, x: number, y: number): Pt {
  const w = m[6] * x + m[7] * y + m[8];
  return {
    x: (m[0] * x + m[1] * y + m[2]) / w,
    y: (m[3] * x + m[4] * y + m[5]) / w,
  };
}

export function invert3(m: Mat3): Mat3 {
  const a = m[0];
  const b = m[1];
  const c = m[2];
  const d = m[3];
  const e = m[4];
  const f = m[5];
  const g = m[6];
  const h = m[7];
  const i = m[8];
  const A = e * i - f * h;
  const B = c * h - b * i;
  const C = b * f - c * e;
  const det = a * A + d * B + g * C;
  if (Math.abs(det) < 1e-18) throw new Error('矩阵不可逆');
  const inv = 1 / det;
  return [
    A * inv,
    B * inv,
    C * inv,
    (f * g - d * i) * inv,
    (a * i - c * g) * inv,
    (c * d - a * f) * inv,
    (d * h - e * g) * inv,
    (b * g - a * h) * inv,
    (a * e - b * d) * inv,
  ];
}
