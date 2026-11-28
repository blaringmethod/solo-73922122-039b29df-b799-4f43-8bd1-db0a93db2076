import { describe, it, expect } from 'vitest';
import { homographyFromPoints, unitSquareToQuad, applyMat3, invert3 } from './homography';

const closeTo = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) < eps;

describe('homography', () => {
  it('单位正方形 → 四角，角点精确映射', () => {
    const quad = [
      { x: 0.1, y: 0.2 },
      { x: 0.7, y: 0.05 },
      { x: 0.8, y: 0.9 },
      { x: 0.0, y: 0.85 },
    ];
    const H = unitSquareToQuad(quad);
    const corners = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    corners.forEach((c, i) => {
      const p = applyMat3(H, c.x, c.y);
      expect(closeTo(p.x, quad[i].x, 1e-9)).toBe(true);
      expect(closeTo(p.y, quad[i].y, 1e-9)).toBe(true);
    });
  });

  it('仿射情形：平移 + 缩放', () => {
    const H = homographyFromPoints(
      [
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ],
      [
        { x: 2, y: 3 },
        { x: 6, y: 3 },
        { x: 6, y: 7 },
        { x: 2, y: 7 },
      ],
    );
    const p = applyMat3(H, 0.5, 0.5);
    expect(closeTo(p.x, 4)).toBe(true);
    expect(closeTo(p.y, 5)).toBe(true);
  });

  it('逆矩阵往返一致', () => {
    const quad = [
      { x: -0.2, y: 0.1 },
      { x: 0.9, y: -0.1 },
      { x: 1.1, y: 1.2 },
      { x: 0.05, y: 0.95 },
    ];
    const H = unitSquareToQuad(quad);
    const Hi = invert3(H);
    for (const [u, v] of [
      [0.2, 0.3],
      [0.9, 0.1],
      [0.5, 0.99],
    ]) {
      const s = applyMat3(H, u, v);
      const back = applyMat3(Hi, s.x, s.y);
      expect(closeTo(back.x, u, 1e-9)).toBe(true);
      expect(closeTo(back.y, v, 1e-9)).toBe(true);
    }
  });

  it('退化四点抛错', () => {
    expect(() =>
      homographyFromPoints(
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
          { x: 1, y: 1 },
          { x: 0, y: 1 },
        ],
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 0, y: 0 },
        ],
      ),
    ).toThrow();
  });
});
