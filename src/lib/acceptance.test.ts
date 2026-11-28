import { describe, it, expect } from 'vitest';
import {
  evaluateSeam,
  nearestOutputPixel,
  parseLimit,
  parseNormCoord,
  pointInConvexQuad,
  pointInOverlap,
  readingMatchesFigure,
  sideFingerprint,
  type Reading,
} from './acceptance';
import type { Pt, Quad } from './types';

const quadL: Pt[] = [
  { x: 0, y: 0 },
  { x: 0.6, y: 0 },
  { x: 0.6, y: 1 },
  { x: 0, y: 1 },
];
const quadR: Pt[] = [
  { x: 0.4, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0.4, y: 1 },
];

describe('pointInConvexQuad', () => {
  it('矩形内/边界点判定', () => {
    expect(pointInConvexQuad(quadL, { x: 0.3, y: 0.5 })).toBe(true);
    expect(pointInConvexQuad(quadL, { x: 0, y: 0 })).toBe(true); // 顶点
    expect(pointInConvexQuad(quadL, { x: 0.6, y: 0.5 })).toBe(true); // 边上
    expect(pointInConvexQuad(quadL, { x: 0.7, y: 0.5 })).toBe(false); // 外侧
    expect(pointInConvexQuad(quadL, { x: -0.1, y: 0.5 })).toBe(false);
  });
  it('逆时针四边形同样成立', () => {
    const rev = [...quadL].reverse();
    expect(pointInConvexQuad(rev, { x: 0.3, y: 0.5 })).toBe(true);
    expect(pointInConvexQuad(rev, { x: 0.9, y: 0.5 })).toBe(false);
  });
  it('梯形（keystone）内点', () => {
    const trap: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.68, y: 0 },
      { x: 0.6, y: 1.05 },
      { x: -0.04, y: 1.02 },
    ];
    expect(pointInConvexQuad(trap, { x: 0.3, y: 0.5 })).toBe(true);
    expect(pointInConvexQuad(trap, { x: 0.66, y: 1.0 })).toBe(false);
  });
});

describe('pointInOverlap', () => {
  it('重叠区内外判定', () => {
    expect(pointInOverlap(quadL, quadR, { x: 0.5, y: 0.5 })).toBe(true);
    expect(pointInOverlap(quadL, quadR, { x: 0.45, y: 0.2 })).toBe(true);
    expect(pointInOverlap(quadL, quadR, { x: 0.2, y: 0.5 })).toBe(false); // 仅左机
    expect(pointInOverlap(quadL, quadR, { x: 0.8, y: 0.5 })).toBe(false); // 仅右机
  });
});

describe('nearestOutputPixel', () => {
  it('轴对齐矩形下逆映射与正向取像素一致', () => {
    // 左机：输出 (u,v) → 幕面 (0.6u, v)；验收点 (0.3, 0.5)
    const target = { x: 0.3, y: 0.5 };
    const { i, j } = nearestOutputPixel(quadL, 600, 400, target);
    // u = 0.5 → (i+0.5)/600 = 0.5 → i = 299.5 → 300（四舍五入）
    expect(i).toBe(300);
    expect(j).toBe(200);
  });
  it('像素坐标被夹在输出范围内', () => {
    const corner = nearestOutputPixel(quadL, 128, 128, { x: 0, y: 0 });
    expect(corner.i).toBeGreaterThanOrEqual(0);
    expect(corner.i).toBeLessThan(128);
    expect(corner.j).toBeGreaterThanOrEqual(0);
    expect(corner.j).toBeLessThan(128);
  });
  it('梯形下结果落在输出图内且为整数像素', () => {
    const trap: Quad = [
      { x: 0, y: 0 },
      { x: 0.68, y: 0 },
      { x: 0.6, y: 1.05 },
      { x: -0.04, y: 1.02 },
    ];
    const px = nearestOutputPixel(trap, 320, 240, { x: 0.4, y: 0.6 });
    expect(Number.isInteger(px.i)).toBe(true);
    expect(Number.isInteger(px.j)).toBe(true);
    expect(px.i).toBeGreaterThanOrEqual(0);
    expect(px.j).toBeGreaterThanOrEqual(0);
    expect(px.i).toBeLessThan(320);
    expect(px.j).toBeLessThan(240);
  });
});

describe('坐标与限值解析', () => {
  it('parseNormCoord 接受 0～1，拒绝越界与非数', () => {
    expect(parseNormCoord('0')).toBe(0);
    expect(parseNormCoord('1')).toBe(1);
    expect(parseNormCoord('0.35')).toBe(0.35);
    expect(typeof parseNormCoord('1.2')).toBe('string');
    expect(typeof parseNormCoord('-0.1')).toBe('string');
    expect(typeof parseNormCoord('abc')).toBe('string');
  });
  it('parseLimit 只接受正数', () => {
    expect(parseLimit('0.02')).toBe(0.02);
    expect(typeof parseLimit('0')).toBe('string');
    expect(typeof parseLimit('-1')).toBe('string');
    expect(typeof parseLimit('x')).toBe('string');
  });
});

describe('readingMatchesFigure', () => {
  it('只收当前图号', () => {
    const r: Reading = { figure: 2, x: 0.5, y: 0.5 };
    expect(readingMatchesFigure(r, 2)).toBe(true);
    expect(readingMatchesFigure(r, 3)).toBe(false);
    expect(readingMatchesFigure(null, 1)).toBe(false);
  });
});

describe('evaluateSeam', () => {
  const target = { x: 0.5, y: 0.5 };
  it('两台各自达标但间距超限 → 未合缝', () => {
    // 两实测点分居验收点两侧，各自距离 0.01 ≤ 0.02，间距 0.02... 取更大偏移
    const rL: Reading = { figure: 1, x: 0.485, y: 0.5 }; // 偏离 0.015
    const rR: Reading = { figure: 2, x: 0.515, y: 0.5 }; // 偏离 0.015，间距 0.03
    const v = evaluateSeam(target, rL, rR, 0.02);
    expect(v.dL.pass).toBe(true);
    expect(v.dR.pass).toBe(true);
    expect(v.gap.pass).toBe(false);
    expect(v.pass).toBe(false);
    expect(v.gap.value).toBeCloseTo(0.03, 12);
  });
  it('三项全达标 → 合缝合格', () => {
    const rL: Reading = { figure: 1, x: 0.505, y: 0.5 };
    const rR: Reading = { figure: 2, x: 0.51, y: 0.5 };
    const v = evaluateSeam(target, rL, rR, 0.02);
    expect(v.dL.pass).toBe(true);
    expect(v.dR.pass).toBe(true);
    expect(v.gap.pass).toBe(true);
    expect(v.pass).toBe(true);
  });
  it('单机偏离超限即不合格', () => {
    const rL: Reading = { figure: 1, x: 0.6, y: 0.5 }; // 偏离 0.1
    const rR: Reading = { figure: 2, x: 0.5, y: 0.5 };
    const v = evaluateSeam(target, rL, rR, 0.02);
    expect(v.dL.pass).toBe(false);
    expect(v.pass).toBe(false);
  });
  it('欧氏距离含 y 分量', () => {
    const rL: Reading = { figure: 1, x: 0.5, y: 0.53 };
    const rR: Reading = { figure: 2, x: 0.5, y: 0.5 };
    const v = evaluateSeam(target, rL, rR, 0.05);
    expect(v.dL.value).toBeCloseTo(0.03, 12);
  });
});

describe('sideFingerprint', () => {
  const q: Quad = [
    { x: 0, y: 0 },
    { x: 0.6, y: 0 },
    { x: 0.6, y: 1 },
    { x: 0, y: 1 },
  ];
  it('四角或分辨率变化则指纹变化', () => {
    const base = sideFingerprint(q, 1920, 1080);
    expect(sideFingerprint(q, 1920, 1080)).toBe(base);
    expect(sideFingerprint(q, 1280, 1080)).not.toBe(base);
    const moved: Quad = q.map((p, i) => (i === 0 ? { x: 0.01, y: p.y } : p)) as Quad;
    expect(sideFingerprint(moved, 1920, 1080)).not.toBe(base);
  });
});
