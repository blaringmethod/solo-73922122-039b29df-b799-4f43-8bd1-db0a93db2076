import { describe, it, expect } from 'vitest';
import { isConvexQuad, rowInterval, validateCoverage } from './geometry';
import type { Pt } from './types';

const L = (): Pt[] => [
  { x: 0, y: 0 },
  { x: 0.6, y: 0 },
  { x: 0.6, y: 1 },
  { x: 0, y: 1 },
];
const R = (): Pt[] => [
  { x: 0.4, y: 0 },
  { x: 1, y: 0 },
  { x: 1, y: 1 },
  { x: 0.4, y: 1 },
];

describe('isConvexQuad', () => {
  it('矩形为凸', () => {
    expect(isConvexQuad(L())).toBe(true);
  });
  it('逆时针同样接受', () => {
    expect(isConvexQuad([...L()].reverse())).toBe(true);
  });
  it('蝴蝶结（边交叉）拒绝', () => {
    const bowtie: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.6, y: 1 },
      { x: 0.6, y: 0 },
      { x: 0, y: 1 },
    ];
    expect(isConvexQuad(bowtie)).toBe(false);
  });
  it('凹四边形拒绝', () => {
    const concave: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.6, y: 0 },
      { x: 0.3, y: 0.3 },
      { x: 0, y: 0.6 },
    ];
    expect(isConvexQuad(concave)).toBe(false);
  });
  it('三点共线拒绝', () => {
    const collinear: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.3, y: 0 },
      { x: 0.6, y: 0 },
      { x: 0, y: 1 },
    ];
    expect(isConvexQuad(collinear)).toBe(false);
  });
});

describe('rowInterval', () => {
  it('矩形任意行为固定区间', () => {
    expect(rowInterval(L(), 0.5)).toEqual([0, 0.6]);
    expect(rowInterval(L(), 0)).toEqual([0, 0.6]);
    expect(rowInterval(L(), 1)).toEqual([0, 0.6]);
  });
  it('梯形区间随 y 线性变化', () => {
    const trap: Pt[] = [
      { x: 0.2, y: 0 },
      { x: 0.8, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const iv = rowInterval(trap, 0.5)!;
    expect(iv[0]).toBeCloseTo(0.1, 9);
    expect(iv[1]).toBeCloseTo(0.9, 9);
  });
  it('范围外返回 null', () => {
    expect(rowInterval(L(), 1.5)).toBeNull();
    expect(rowInterval(L(), -0.5)).toBeNull();
  });
});

describe('validateCoverage', () => {
  it('默认布局通过', () => {
    expect(validateCoverage(L(), R())).toBeNull();
  });
  it('右机覆盖幕面左缘 → 报错', () => {
    const r = R();
    r[0] = { x: 0, y: 0 };
    r[3] = { x: 0, y: 1 };
    expect(validateCoverage(L(), r)).toMatch(/左缘只能由左机/);
  });
  it('左机覆盖幕面右缘 → 报错', () => {
    const l = L();
    l[1] = { x: 1, y: 0 };
    l[2] = { x: 1, y: 1 };
    expect(validateCoverage(l, R())).toMatch(/右缘只能由右机/);
  });
  it('无重叠 → 报错', () => {
    const l: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 0.5, y: 1 },
      { x: 0, y: 1 },
    ];
    const r: Pt[] = [
      { x: 0.6, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0.6, y: 1 },
    ];
    expect(validateCoverage(l, r)).toMatch(/无重叠段/);
  });
  it('左机未覆盖左缘 → 报错', () => {
    const l = L();
    l[0] = { x: 0.1, y: 0 };
    l[3] = { x: 0.1, y: 1 };
    expect(validateCoverage(l, R())).toMatch(/左机未覆盖幕面左缘/);
  });
  it('右机未覆盖右缘 → 报错', () => {
    const r = R();
    r[1] = { x: 0.9, y: 0 };
    r[2] = { x: 0.9, y: 1 };
    expect(validateCoverage(L(), r)).toMatch(/右机未覆盖幕面右缘/);
  });
  it('梯形在顶部行失去重叠 → 报错（逐行检查）', () => {
    const l: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 },
      { x: 0.7, y: 1 },
      { x: 0, y: 1 },
    ];
    const r: Pt[] = [
      { x: 0.6, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0.4, y: 1 },
    ];
    // y=0 行：L=[0,0.5]，R=[0.6,1]，无重叠；y=1 行：L=[0,0.7]，R=[0.4,1]，有重叠
    expect(validateCoverage(l, r)).toMatch(/无重叠段/);
  });
  it('角点探出幕外仍可通过（幕外填黑）', () => {
    const l: Pt[] = [
      { x: -0.2, y: -0.1 },
      { x: 0.6, y: 0 },
      { x: 0.6, y: 1 },
      { x: -0.2, y: 1.1 },
    ];
    expect(validateCoverage(l, R())).toBeNull();
  });
});
