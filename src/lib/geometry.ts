import type { Pt } from './types';

/** 判断四点（按顺序）是否构成严格凸四边形（无共线、无交叉、无凹角） */
export function isConvexQuad(p: Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = p[i];
    const b = p[(i + 1) % 4];
    const c = p[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    if (Math.abs(cross) < 1e-12) return false;
    const s = cross > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/**
 * 凸四边形与水平线 y 的交集 x 区间。
 * 返回 [lo, hi]；不相交（或仅为零宽接触）时返回 null。
 * 注：半开区间规则在 y 恰等于四边形最大 y 时会漏边，此时向内部微移重试，
 * 保证闭区间 [ymin, ymax] 上都有定义（区间关于 y 连续）。
 */
export function rowInterval(quad: Pt[], y: number): [number, number] | null {
  let ymin = Infinity;
  let ymax = -Infinity;
  for (const p of quad) {
    if (p.y < ymin) ymin = p.y;
    if (p.y > ymax) ymax = p.y;
  }
  if (y < ymin || y > ymax) return null;
  const yy = y === ymax ? y - 1e-12 : y;
  let lo = Infinity;
  let hi = -Infinity;
  let n = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    // 半开区间规则，顶点处不重复计数
    if (a.y <= yy !== b.y <= yy) {
      const t = (yy - a.y) / (b.y - a.y);
      const x = a.x + (b.x - a.x) * t;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
      n++;
    }
  }
  return n >= 2 ? [lo, hi] : null;
}

const EDGE_EPS = 1e-9;
/** 每行重叠段的最小宽度（归一化），防止退化重叠 */
const OVERLAP_MIN = 1e-6;

/**
 * 校验两台投影对幕面 [0,1]×[0,1] 的覆盖是否满足布展要求：
 *  - 幕面左缘只由左机覆盖、右缘只由右机覆盖；
 *  - 每一行都须有一段重叠（左右机覆盖区间相交且长度 ≥ OVERLAP_MIN）。
 * 约束关于 y 分段线性，故只需在所有顶点 y 及相邻中点处探测即可严格判定。
 * 返回 null 表示通过，否则返回中文原因。
 */
export function validateCoverage(ql: Pt[], qr: Pt[]): string | null {
  const ys = new Set<number>([0, 1]);
  for (const p of ql) if (p.y > 0 && p.y < 1) ys.add(p.y);
  for (const p of qr) if (p.y > 0 && p.y < 1) ys.add(p.y);
  const sorted = [...ys].sort((a, b) => a - b);
  const probes: number[] = [];
  for (let i = 0; i < sorted.length; i++) {
    probes.push(sorted[i]);
    if (i + 1 < sorted.length) probes.push((sorted[i] + sorted[i + 1]) / 2);
  }
  for (const y of probes) {
    const L = rowInterval(ql, y);
    const R = rowInterval(qr, y);
    const tag = `第 ${y.toFixed(3)} 行`;
    if (!L || L[0] > EDGE_EPS) return `${tag}：左机未覆盖幕面左缘`;
    if (!R || R[1] < 1 - EDGE_EPS) return `${tag}：右机未覆盖幕面右缘`;
    if (R[0] <= EDGE_EPS) return `${tag}：幕面左缘只能由左机覆盖（右机越界）`;
    if (L[1] >= 1 - EDGE_EPS) return `${tag}：幕面右缘只能由右机覆盖（左机越界）`;
    if (L[1] - R[0] < OVERLAP_MIN) return `${tag}：左右机无重叠段`;
  }
  return null;
}
