import { applyMat3, invert3, unitSquareToQuad } from './homography';
import { rowInterval } from './geometry';
import { leftWeight } from './blend';
import { SRGB_TO_LINEAR, encodeLinear } from './srgb';
import type { BaseImage, Pt } from './types';

export interface RenderParams {
  base: BaseImage;
  quadL: Pt[];
  quadR: Pt[];
  outW: number;
  outH: number;
  side: 'left' | 'right';
}

/**
 * 透视校正渲染一台投影机的输出图。
 * 输出像素 (i,j) → 单位正方形 (u,v) → 单应 H → 幕面坐标 s：
 *  - s 落在幕外 → 填黑；
 *  - s 在幕面内 → 按该行左右机覆盖区间求本机线性光份额 w，
 *    从底图同一幕面坐标双线性取色（线性光空间），乘 w 后编码回 sRGB。
 * 两台机共用同一套「幕面 → 底图」映射，故同一点必取底图同一坐标。
 */
export function renderProjector(p: RenderParams): Uint8ClampedArray {
  const { base, quadL, quadR, outW, outH, side } = p;
  const quad = side === 'left' ? quadL : quadR;
  const H = unitSquareToQuad(quad);
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H;
  const bd = base.data;
  const bw = base.width;
  const bh = base.height;
  const out = new Uint8ClampedArray(outW * outH * 4);
  let idx = 0;
  for (let j = 0; j < outH; j++) {
    const v = (j + 0.5) / outH;
    const c0 = h1 * v + h2;
    const c1 = h4 * v + h5;
    const c2 = h7 * v + h8;
    for (let i = 0; i < outW; i++) {
      const u = (i + 0.5) / outW;
      const w = h6 * u + c2;
      let r = 0;
      let g = 0;
      let b = 0;
      if (w > 0) {
        const sx = (h0 * u + c0) / w;
        const sy = (h3 * u + c1) / w;
        if (sx >= 0 && sx <= 1 && sy >= 0 && sy <= 1) {
          const L = rowInterval(quadL, sy);
          const R = rowInterval(quadR, sy);
          if (L && R) {
            const wl = leftWeight(sx, L[1], R[0]);
            const wgt = side === 'left' ? wl : 1 - wl;
            if (wgt > 0) {
              // 幕面坐标 → 底图像素坐标（两台机完全一致）
              let px = sx * bw - 0.5;
              let py = sy * bh - 0.5;
              if (px < 0) px = 0;
              else if (px > bw - 1) px = bw - 1;
              if (py < 0) py = 0;
              else if (py > bh - 1) py = bh - 1;
              const x0 = Math.floor(px);
              const y0 = Math.floor(py);
              const x1 = x0 + 1 < bw ? x0 + 1 : x0;
              const y1 = y0 + 1 < bh ? y0 + 1 : y0;
              const fx = px - x0;
              const fy = py - y0;
              const i00 = (y0 * bw + x0) * 4;
              const i10 = (y0 * bw + x1) * 4;
              const i01 = (y1 * bw + x0) * 4;
              const i11 = (y1 * bw + x1) * 4;
              for (let c = 0; c < 3; c++) {
                const v00 = SRGB_TO_LINEAR[bd[i00 + c]];
                const v10 = SRGB_TO_LINEAR[bd[i10 + c]];
                const v01 = SRGB_TO_LINEAR[bd[i01 + c]];
                const v11 = SRGB_TO_LINEAR[bd[i11 + c]];
                const top = v00 + (v10 - v00) * fx;
                const bot = v01 + (v11 - v01) * fx;
                const lin = (top + (bot - top) * fy) * wgt;
                const enc = encodeLinear(lin);
                if (c === 0) r = enc;
                else if (c === 1) g = enc;
                else b = enc;
              }
            }
          }
        }
      }
      out[idx] = r;
      out[idx + 1] = g;
      out[idx + 2] = b;
      out[idx + 3] = 255;
      idx += 4;
    }
  }
  return out;
}

/**
 * 幕面叠加模拟：把两路输出经逆单应投回幕面，线性光相加。
 * 用于预览「两台同时点亮」时幕面上的实际效果。
 */
export function simulateScreen(
  left: BaseImage,
  right: BaseImage,
  quadL: Pt[],
  quadR: Pt[],
  outW: number,
  outH: number,
): Uint8ClampedArray {
  const invL = invert3(unitSquareToQuad(quadL));
  const invR = invert3(unitSquareToQuad(quadR));
  const out = new Uint8ClampedArray(outW * outH * 4);
  let idx = 0;
  for (let j = 0; j < outH; j++) {
    const sy = (j + 0.5) / outH;
    for (let i = 0; i < outW; i++) {
      const sx = (i + 0.5) / outW;
      let lr = 0;
      let lg = 0;
      let lb = 0;
      for (const [img, inv] of [
        [left, invL],
        [right, invR],
      ] as const) {
        const p = applyMat3(inv, sx, sy);
        if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) continue;
        const d = img.data;
        const w = img.width;
        const h = img.height;
        let px = p.x * w - 0.5;
        let py = p.y * h - 0.5;
        if (px < 0) px = 0;
        else if (px > w - 1) px = w - 1;
        if (py < 0) py = 0;
        else if (py > h - 1) py = h - 1;
        const x0 = Math.floor(px);
        const y0 = Math.floor(py);
        const x1 = x0 + 1 < w ? x0 + 1 : x0;
        const y1 = y0 + 1 < h ? y0 + 1 : y0;
        const fx = px - x0;
        const fy = py - y0;
        const i00 = (y0 * w + x0) * 4;
        const i10 = (y0 * w + x1) * 4;
        const i01 = (y1 * w + x0) * 4;
        const i11 = (y1 * w + x1) * 4;
        for (let c = 0; c < 3; c++) {
          const v00 = SRGB_TO_LINEAR[d[i00 + c]];
          const v10 = SRGB_TO_LINEAR[d[i10 + c]];
          const v01 = SRGB_TO_LINEAR[d[i01 + c]];
          const v11 = SRGB_TO_LINEAR[d[i11 + c]];
          const top = v00 + (v10 - v00) * fx;
          const bot = v01 + (v11 - v01) * fx;
          const lin = top + (bot - top) * fy;
          if (c === 0) lr += lin;
          else if (c === 1) lg += lin;
          else lb += lin;
        }
      }
      out[idx] = encodeLinear(lr);
      out[idx + 1] = encodeLinear(lg);
      out[idx + 2] = encodeLinear(lb);
      out[idx + 3] = 255;
      idx += 4;
    }
  }
  return out;
}
