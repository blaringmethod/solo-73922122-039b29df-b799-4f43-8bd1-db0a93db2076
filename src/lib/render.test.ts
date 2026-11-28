import { describe, it, expect } from 'vitest';
import { renderProjector, simulateScreen } from './render';
import { SRGB_TO_LINEAR, encodeLinear } from './srgb';
import { leftWeight } from './blend';
import { validateCoverage } from './geometry';
import type { BaseImage, Pt } from './types';

/** 平滑三通道渐变底图（双线性插值下可精确还原） */
function gradientBase(w: number, h: number): BaseImage {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      data[i] = Math.round((x / (w - 1)) * 255);
      data[i + 1] = Math.round((y / (h - 1)) * 255);
      data[i + 2] = Math.round(((x / (w - 1)) * 0.5 + (y / (h - 1)) * 0.5) * 255);
      data[i + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

/** 与 render 内部一致的「幕面坐标 → 底图线性光双线性采样」（不计权重） */
function sampleBaseLinear(base: BaseImage, sx: number, sy: number): [number, number, number] {
  const { data: bd, width: bw, height: bh } = base;
  let px = sx * bw - 0.5;
  let py = sy * bh - 0.5;
  px = Math.min(bw - 1, Math.max(0, px));
  py = Math.min(bh - 1, Math.max(0, py));
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(x0 + 1, bw - 1);
  const y1 = Math.min(y0 + 1, bh - 1);
  const fx = px - x0;
  const fy = py - y0;
  const out: [number, number, number] = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const v00 = SRGB_TO_LINEAR[bd[(y0 * bw + x0) * 4 + c]];
    const v10 = SRGB_TO_LINEAR[bd[(y0 * bw + x1) * 4 + c]];
    const v01 = SRGB_TO_LINEAR[bd[(y1 * bw + x0) * 4 + c]];
    const v11 = SRGB_TO_LINEAR[bd[(y1 * bw + x1) * 4 + c]];
    const top = v00 + (v10 - v00) * fx;
    const bot = v01 + (v11 - v01) * fx;
    out[c] = top + (bot - top) * fy;
  }
  return out;
}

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

describe('sRGB 查找表', () => {
  it('全部 256 级往返无损', () => {
    for (let i = 0; i < 256; i++) {
      expect(encodeLinear(SRGB_TO_LINEAR[i])).toBe(i);
    }
  });
  it('已知值：线性 0.5 → sRGB 188', () => {
    expect(encodeLinear(0.5)).toBe(188);
  });
});

describe('leftWeight', () => {
  it('端点与中点', () => {
    expect(leftWeight(0.4, 0.6, 0.4)).toBe(1); // 重叠左端 100%
    expect(leftWeight(0.6, 0.6, 0.4)).toBe(0); // 重叠右端 0%
    expect(leftWeight(0.5, 0.6, 0.4)).toBeCloseTo(0.5, 12);
    expect(leftWeight(0.2, 0.6, 0.4)).toBe(1); // 左机独占
    expect(leftWeight(0.8, 0.6, 0.4)).toBe(0); // 右机独占
  });
});

describe('renderProjector', () => {
  const base = gradientBase(64, 48);

  it('幕外填黑', () => {
    const wideL: Pt[] = [
      { x: -0.25, y: 0 },
      { x: 0.6, y: 0 },
      { x: 0.6, y: 1 },
      { x: -0.25, y: 1 },
    ];
    const out = renderProjector({ base, quadL: wideL, quadR, outW: 85, outH: 60, side: 'left' });
    // u < 0.25/0.85 ≈ 0.294 的列落在幕外（sx<0），应为黑
    for (let j = 0; j < 60; j++) {
      for (let i = 0; i < 20; i++) {
        const k = (j * 85 + i) * 4;
        expect(out[k]).toBe(0);
        expect(out[k + 1]).toBe(0);
        expect(out[k + 2]).toBe(0);
        expect(out[k + 3]).toBe(255); // 不透明
      }
    }
  });

  it('单机覆盖处保留原亮度', () => {
    const out = renderProjector({ base, quadL, quadR, outW: 60, outH: 48, side: 'left' });
    // 逐像素核对左机独占区（sx ≤ 0.4）：输出 = 原图在该幕面坐标处的值
    for (const j of [6, 24, 40]) {
      const sy = (j + 0.5) / 48;
      for (let i = 0; i < 60; i++) {
        const sx = ((i + 0.5) / 60) * 0.6;
        if (sx > 0.38) continue;
        const k = (j * 60 + i) * 4;
        const lin = sampleBaseLinear(base, sx, sy);
        for (let c = 0; c < 3; c++) {
          expect(Math.abs(out[k + c] - encodeLinear(lin[c]))).toBeLessThanOrEqual(2);
        }
      }
    }
  });

  it('重叠段内线性光份额逐像素符合斜坡（左 100%→0%，右补足）', () => {
    const L = renderProjector({ base, quadL, quadR, outW: 60, outH: 48, side: 'left' });
    const R = renderProjector({ base, quadL, quadR, outW: 60, outH: 48, side: 'right' });
    const j = 24;
    const sy = (j + 0.5) / 48;
    for (let i = 0; i < 60; i++) {
      // 左机 sx = 0.6u；右机 sx = 0.4 + 0.6u，同一 i 落在同一幕面列
      const sxL = ((i + 0.5) / 60) * 0.6;
      const sxR = 0.4 + ((i + 0.5) / 60) * 0.6;
      const linL = sampleBaseLinear(base, sxL, sy);
      const linR = sampleBaseLinear(base, sxR, sy);
      const k = (j * 60 + i) * 4;
      for (let c = 0; c < 3; c++) {
        const expL = encodeLinear(linL[c] * leftWeight(sxL, 0.6, 0.4));
        const expR = encodeLinear(linR[c] * (1 - leftWeight(sxR, 0.6, 0.4)));
        expect(Math.abs(L[k + c] - expL)).toBeLessThanOrEqual(2);
        expect(Math.abs(R[k + c] - expR)).toBeLessThanOrEqual(2);
      }
    }
  });

  it('两机投到幕面同一点时取色坐标一致（重建误差有界）', () => {
    const L = renderProjector({ base, quadL, quadR, outW: 90, outH: 72, side: 'left' });
    const R = renderProjector({ base, quadL, quadR, outW: 90, outH: 72, side: 'right' });
    const SW = 128;
    const SH = 96;
    const sim = simulateScreen(
      { data: L, width: 90, height: 72 },
      { data: R, width: 90, height: 72 },
      quadL,
      quadR,
      SW,
      SH,
    );
    let maxErr = 0;
    let sum = 0;
    for (let j = 0; j < SH; j++) {
      for (let i = 0; i < SW; i++) {
        const sx = (i + 0.5) / SW;
        const sy = (j + 0.5) / SH;
        const lin = sampleBaseLinear(base, sx, sy);
        const k = (j * SW + i) * 4;
        for (let c = 0; c < 3; c++) {
          const err = Math.abs(sim[k + c] - encodeLinear(lin[c]));
          maxErr = Math.max(maxErr, err);
          sum += err;
        }
      }
    }
    expect(maxErr).toBeLessThanOrEqual(3);
    expect(sum / (SW * SH * 3)).toBeLessThanOrEqual(0.6);
  });

  it('梯形（梯形校正）四角下重建仍然成立', () => {
    // 底边探出幕外、左右边倾斜的 keystone 情形；须先通过覆盖校验
    const tl: Pt[] = [
      { x: 0, y: 0 },
      { x: 0.68, y: 0 },
      { x: 0.6, y: 1.05 },
      { x: -0.04, y: 1.02 },
    ];
    const tr: Pt[] = [
      { x: 0.32, y: 0 },
      { x: 1, y: 0 },
      { x: 1.04, y: 1.02 },
      { x: 0.4, y: 1.05 },
    ];
    expect(validateCoverage(tl, tr)).toBeNull();
    const L = renderProjector({ base, quadL: tl, quadR: tr, outW: 90, outH: 72, side: 'left' });
    const R = renderProjector({ base, quadL: tl, quadR: tr, outW: 90, outH: 72, side: 'right' });
    const SW = 128;
    const SH = 96;
    const sim = simulateScreen(
      { data: L, width: 90, height: 72 },
      { data: R, width: 90, height: 72 },
      tl,
      tr,
      SW,
      SH,
    );
    let maxErr = 0;
    for (let j = 0; j < SH; j++) {
      for (let i = 0; i < SW; i++) {
        // 跳过幕面最外圈像素：四边形探出幕外时，幕外黑像素经双线性采样
        // 会渗入幕面边缘约一个输出像素宽（真实投影同样存在该半像素级边缘衰减）
        if (i === 0 || j === 0 || i === SW - 1 || j === SH - 1) continue;
        const lin = sampleBaseLinear(base, (i + 0.5) / SW, (j + 0.5) / SH);
        const k = (j * SW + i) * 4;
        for (let c = 0; c < 3; c++) {
          maxErr = Math.max(maxErr, Math.abs(sim[k + c] - encodeLinear(lin[c])));
        }
      }
    }
    expect(maxErr).toBeLessThanOrEqual(3);
  });
});
