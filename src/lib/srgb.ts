/** sRGB ⇄ 线性光 转换表（融合在线性光空间进行） */

export const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const c = i / 255;
  SRGB_TO_LINEAR[i] = c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

const ENCODE_N = 1 << 16;
const LINEAR_TO_SRGB = new Uint8Array(ENCODE_N);
for (let i = 0; i < ENCODE_N; i++) {
  const c = i / (ENCODE_N - 1);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  LINEAR_TO_SRGB[i] = Math.min(255, Math.max(0, Math.round(s * 255)));
}

/** 线性光值 [0,1] → sRGB 8bit */
export function encodeLinear(v: number): number {
  if (v <= 0) return 0;
  if (v >= 1) return 255;
  return LINEAR_TO_SRGB[Math.round(v * (ENCODE_N - 1))];
}
