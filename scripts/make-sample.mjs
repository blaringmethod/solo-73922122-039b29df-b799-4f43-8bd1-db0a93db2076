/**
 * 生成演示用样图 public/sample.png（1600×900，sRGB，不透明）。
 * 零依赖：手写 PNG 编码（zlib 来自 node 核心库）。
 * 运行：npm run make-sample
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const W = 1600;
const H = 900;
const px = new Uint8Array(W * H * 4);

function set(x, y, r, g, b) {
  const i = (y * W + x) * 4;
  px[i] = r;
  px[i + 1] = g;
  px[i + 2] = b;
  px[i + 3] = 255;
}

function blend(x, y, r, g, b, a) {
  const i = (y * W + x) * 4;
  px[i] = Math.round(px[i] * (1 - a) + r * a);
  px[i + 1] = Math.round(px[i + 1] * (1 - a) + g * a);
  px[i + 2] = Math.round(px[i + 2] * (1 - a) + b * a);
}

// 背景：平滑彩色渐变（便于观察融合带与取色一致性）
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const u = x / (W - 1);
    const v = y / (H - 1);
    const r = 36 + 190 * u;
    const g = 42 + 150 * v + 40 * Math.sin(u * Math.PI);
    const b = 200 - 130 * u * v;
    set(x, y, Math.round(r), Math.round(g), Math.round(b));
  }
}

// 网格线：每 100px 细线，每 400px 粗线
for (let x = 0; x < W; x++) {
  const major = x % 400 === 0;
  if (x % 100 !== 0) continue;
  for (let y = 0; y < H; y++) {
    blend(x, y, 255, 255, 255, major ? 0.85 : 0.3);
    if (major && x + 1 < W) blend(x + 1, y, 255, 255, 255, 0.85);
  }
}
for (let y = 0; y < H; y++) {
  const major = y % 400 === 0;
  if (y % 100 !== 0) continue;
  for (let x = 0; x < W; x++) {
    blend(x, y, 255, 255, 255, major ? 0.85 : 0.3);
    if (major && y + 1 < H) blend(x, y + 1, 255, 255, 255, 0.85);
  }
}

// 对角线（检验透视形变）
for (let d = 0; d < W + H; d++) {
  const x = d < W ? d : W - 1;
  const y = d < W ? 0 : d - W;
  if (x >= 0 && y < H) blend(x, y, 255, 255, 255, 0.25);
  const x2 = W - 1 - x;
  if (x2 >= 0 && y < H) blend(x2, y, 255, 255, 255, 0.25);
}

// 中央圆环
const cx = W / 2;
const cy = H / 2;
const R = 180;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const d = Math.abs(Math.hypot(x - cx, y - cy) - R);
    if (d < 2.5) blend(x, y, 255, 255, 255, 0.9 * (1 - d / 2.5));
  }
}

// 底部色条：R/G/B/灰 四条水平渐变
const barY0 = H - 110;
const barY1 = H - 30;
const segW = Math.floor(W / 4);
for (let y = barY0; y < barY1; y++) {
  for (let x = 0; x < W; x++) {
    const seg = Math.min(3, Math.floor(x / segW));
    const t = (x - seg * segW) / segW;
    const v = Math.round(t * 255);
    if (seg === 0) set(x, y, v, 0, 0);
    else if (seg === 1) set(x, y, 0, v, 0);
    else if (seg === 2) set(x, y, 0, 0, v);
    else set(x, y, v, v, v);
  }
}

// 四角标记（红/绿/蓝/黄），便于核对方向
const marks = [
  [0, 0, 255, 0, 0],
  [W - 60, 0, 0, 200, 0],
  [W - 60, H - 60, 0, 80, 255],
  [0, H - 60, 255, 220, 0],
];
for (const [x0, y0, r, g, b] of marks) {
  for (let y = y0; y < y0 + 60; y++) for (let x = x0; x < x0 + 60; x++) set(x, y, r, g, b);
}

// 白色外框
for (let x = 0; x < W; x++) {
  for (const y of [0, 1, H - 2, H - 1]) set(x, y, 255, 255, 255);
}
for (let y = 0; y < H; y++) {
  for (const x of [0, 1, W - 2, W - 1]) set(x, y, 255, 255, 255);
}

// ---- PNG 编码 ----
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ crcTable[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // color type RGBA
const raw = Buffer.alloc((W * 4 + 1) * H);
for (let y = 0; y < H; y++) {
  raw[y * (W * 4 + 1)] = 0; // filter: none
  Buffer.from(px.buffer, y * W * 4, W * 4).copy(raw, y * (W * 4 + 1) + 1);
}
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('sRGB', Buffer.from([0])), // 声明 sRGB（感知intent=0）
  chunk('IDAT', deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const outDir = fileURLToPath(new URL('../public', import.meta.url));
mkdirSync(outDir, { recursive: true });
writeFileSync(new URL('../public/sample.png', import.meta.url), png);
console.log(`sample.png 已生成：${W}×${H}，${(png.length / 1024).toFixed(0)} KB`);
