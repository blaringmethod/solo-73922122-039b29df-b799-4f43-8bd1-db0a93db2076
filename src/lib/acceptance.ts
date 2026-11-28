import { applyMat3, invert3, unitSquareToQuad } from './homography';
import type { Pt, Quad } from './types';

/** 左右两侧标识 */
export type Side = 'L' | 'R';

/** 布展员凭试投图号录入的实测点（幕面归一化坐标，0～1） */
export interface Reading {
  /** 录入时填写的试投图号，须与该机当前图号一致才有效 */
  figure: number;
  x: number;
  y: number;
}

/** 单个距离项的判定结果 */
export interface MetricResult {
  name: string;
  value: number;
  limit: number;
  pass: boolean;
}

/** 合缝判定结果：两台都有有效读数时才生成 */
export interface SeamVerdict {
  dL: MetricResult;
  dR: MetricResult;
  gap: MetricResult;
  /** 三项全部不超限才算合缝 */
  pass: boolean;
}

/** 凸四边形（严格凸）内/上是否包含点 p：四条边同向叉积，边界算落在区内 */
export function pointInConvexQuad(quad: Pt[], p: Pt): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = quad[i];
    const b = quad[(i + 1) % 4];
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    const s = cross > 0 ? 1 : cross < 0 ? -1 : 0;
    if (s !== 0) {
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
  }
  return true;
}

/**
 * 验收点是否落在两台机的共同覆盖区（各自凸四边形内部或边界）。
 * 调用前四角须已通过凸四边形校验。
 */
export function pointInOverlap(quadL: Pt[], quadR: Pt[], p: Pt): boolean {
  return pointInConvexQuad(quadL, p) && pointInConvexQuad(quadR, p);
}

/**
 * 幕面验收点 → 该机输出图上的最近输出像素。
 * 输出像素中心 (i+0.5,j+0.5)/尺寸 经单应 H 投到幕面；
 * 这里用逆单应 H⁻¹ 把幕面点映回输出归一化坐标后四舍五入取最近像素。
 */
export function nearestOutputPixel(
  quad: Pt[],
  outW: number,
  outH: number,
  target: Pt,
): { i: number; j: number } {
  const inv = invert3(unitSquareToQuad(quad));
  const uv = applyMat3(inv, target.x, target.y);
  const i = Math.round(uv.x * outW - 0.5);
  const j = Math.round(uv.y * outH - 0.5);
  return {
    i: Math.min(outW - 1, Math.max(0, i)),
    j: Math.min(outH - 1, Math.max(0, j)),
  };
}

/** 校验 0～1 坐标输入，返回数值或错误提示 */
export function parseNormCoord(raw: string): number | string {
  const v = Number(raw);
  if (!Number.isFinite(v) || v < 0 || v > 1) return '坐标须为 0～1 之间的数';
  return v;
}

/** 校验正的距离限值（幕面归一化单位） */
export function parseLimit(raw: string): number | string {
  const v = Number(raw);
  if (!Number.isFinite(v) || v <= 0) return '距离限值须为正数';
  return v;
}

/** 读数是否匹配该机当前试投图号（只收当前图号的读数） */
export function readingMatchesFigure(reading: Reading | null, figure: number): boolean {
  return !!reading && reading.figure === figure;
}

function metric(name: string, value: number, limit: number): MetricResult {
  return { name, value, limit, pass: value <= limit };
}

/**
 * 合缝判定：两台均有有效读数时调用。
 *  - dL/dR：各自实测点偏离验收点的距离；
 *  - gap：两机实测点之间的间距；
 * 三项均不超过限值才算合缝。距离均为幕面归一化坐标下的欧氏距离。
 */
export function evaluateSeam(
  target: Pt,
  readingL: Reading,
  readingR: Reading,
  limit: number,
): SeamVerdict {
  const dL = Math.hypot(readingL.x - target.x, readingL.y - target.y);
  const dR = Math.hypot(readingR.x - target.x, readingR.y - target.y);
  const gap = Math.hypot(readingR.x - readingL.x, readingR.y - readingL.y);
  const mL = metric('左机偏离', dL, limit);
  const mR = metric('右机偏离', dR, limit);
  const mG = metric('两机间距', gap, limit);
  return { dL: mL, dR: mR, gap: mG, pass: mL.pass && mR.pass && mG.pass };
}

/** 试投图四角/分辨率指纹：任一变化则旧图与旧读数失效（仅针对该机） */
export function sideFingerprint(quad: Quad, w: number, h: number): string {
  return JSON.stringify({ q: quad, w, h });
}
