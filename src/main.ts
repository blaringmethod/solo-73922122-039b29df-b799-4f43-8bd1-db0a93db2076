import './style.css';
import type { Pt } from './lib/types';
import { isConvexQuad, rowInterval, validateCoverage } from './lib/geometry';

// ---------------------------------------------------------------- DOM 骨架
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
<header>
  <h1>展厅双机投影配图</h1>
  <span class="hint">不透明 sRGB PNG · 四角透视校正 · 线性光融合 · 每边 ≤ 2048</span>
</header>
<div class="layout">
  <aside class="panel">
    <section>
      <h2>① 底图（幕面内容）</h2>
      <div class="row">
        <label class="btn">上传 PNG<input id="file" type="file" accept="image/png" hidden /></label>
        <button id="loadSample" class="btn">载入样图</button>
      </div>
      <div id="imgInfo" class="dim">未载入底图</div>
    </section>
    <section>
      <h2>② 投影机分辨率</h2>
      <div class="grid2">
        <label>左机宽 <input id="lw" type="number" min="1" max="2048" step="1" value="1920" /></label>
        <label>左机高 <input id="lh" type="number" min="1" max="2048" step="1" value="1080" /></label>
        <label>右机宽 <input id="rw" type="number" min="1" max="2048" step="1" value="1920" /></label>
        <label>右机高 <input id="rh" type="number" min="1" max="2048" step="1" value="1080" /></label>
      </div>
    </section>
    <section>
      <h2>③ 四角定位</h2>
      <p class="dim">在幕面图上拖动圆点（<span class="cL">橙＝左机</span>、<span class="cR">青＝右机</span>，
      角序 1左上 2右上 3右下 4左下）。靠近幕边自动吸附，可拖到幕外。</p>
      <button id="reset" class="btn">重置四角</button>
      <div id="overlapInfo" class="dim"></div>
    </section>
    <div id="status" class="status">就绪</div>
    <section>
      <h2>④ 下载（成对更新）</h2>
      <button id="download" class="btn primary">下载两路 PNG</button>
      <div class="row dim small">若浏览器拦截多个下载，可分别点：
        <a id="dlL" class="dl disabled">左机</a> / <a id="dlR" class="dl disabled">右机</a>
      </div>
    </section>
  </aside>
  <main>
    <div class="canvasWrap"><canvas id="diagram"></canvas></div>
    <div class="previews">
      <figure><figcaption>左机输出 <span id="leftDim" class="dim"></span></figcaption><canvas id="prevL" width="320" height="180"></canvas></figure>
      <figure><figcaption>右机输出 <span id="rightDim" class="dim"></span></figcaption><canvas id="prevR" width="320" height="180"></canvas></figure>
      <figure><figcaption>幕面叠加模拟</figcaption><canvas id="prevSim" width="320" height="180"></canvas></figure>
    </div>
  </main>
</div>
`;

function el<T extends HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}
const fileInput = el<HTMLInputElement>('file');
const loadSampleBtn = el<HTMLButtonElement>('loadSample');
const imgInfo = el<HTMLDivElement>('imgInfo');
const lwEl = el<HTMLInputElement>('lw');
const lhEl = el<HTMLInputElement>('lh');
const rwEl = el<HTMLInputElement>('rw');
const rhEl = el<HTMLInputElement>('rh');
const resetBtn = el<HTMLButtonElement>('reset');
const overlapInfo = el<HTMLDivElement>('overlapInfo');
const statusEl = el<HTMLDivElement>('status');
const downloadBtn = el<HTMLButtonElement>('download');
const dlL = el<HTMLAnchorElement>('dlL');
const dlR = el<HTMLAnchorElement>('dlR');
const diagram = el<HTMLCanvasElement>('diagram');
const prevL = el<HTMLCanvasElement>('prevL');
const prevR = el<HTMLCanvasElement>('prevR');
const prevSim = el<HTMLCanvasElement>('prevSim');
const leftDim = el<HTMLSpanElement>('leftDim');
const rightDim = el<HTMLSpanElement>('rightDim');

// ---------------------------------------------------------------- 状态
const COLOR_L = '#ff8a1e';
const COLOR_R = '#14c8ff';
const MARGIN = 0.16; // 幕面图四周留白（归一化单位），角点可拖到幕外

function defaultQuadL(): Pt[] {
  return [
    { x: 0, y: 0 },
    { x: 0.6, y: 0 },
    { x: 0.6, y: 1 },
    { x: 0, y: 1 },
  ];
}
function defaultQuadR(): Pt[] {
  return [
    { x: 0.4, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0.4, y: 1 },
  ];
}

interface GoodPair {
  blobL: Blob;
  blobR: Blob;
  urlL: string;
  urlR: string;
  lw: number;
  lh: number;
  rw: number;
  rh: number;
}

const state = {
  base: null as ImageData | null,
  baseCanvas: null as HTMLCanvasElement | null,
  baseRev: 0,
  quadL: defaultQuadL(),
  quadR: defaultQuadR(),
  lastGood: null as GoodPair | null,
};

// ---------------------------------------------------------------- Worker
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let seq = 0;

worker.onmessage = (e: MessageEvent) => {
  const m = e.data;
  if (m.seq !== seq || m.baseRev !== state.baseRev) return; // 丢弃过期结果
  if (m.type === 'fail') {
    showError(`出图失败：${m.message}`);
    return;
  }
  applyResult(m).catch((err: unknown) => {
    showError(`出图失败：${err instanceof Error ? err.message : String(err)}`);
  });
};

// ---------------------------------------------------------------- 状态提示
function suffix(): string {
  return state.lastGood ? '（已保留上一对可用图）' : '（暂无可用图）';
}
function showError(msg: string): void {
  statusEl.className = 'status err';
  statusEl.textContent = `⚠ ${msg}${suffix()}`;
}
function showOk(msg: string): void {
  statusEl.className = 'status ok';
  statusEl.textContent = `✓ ${msg}`;
}
function showBusy(): void {
  statusEl.className = 'status busy';
  statusEl.textContent = '… 渲染中';
}

// ---------------------------------------------------------------- 参数校验
function parseDim(input: HTMLInputElement): number | null {
  const v = Number(input.value);
  return Number.isInteger(v) && v >= 1 && v <= 2048 ? v : null;
}

function readResolutions(): { lw: number; lh: number; rw: number; rh: number } | string {
  const lw = parseDim(lwEl);
  const lh = parseDim(lhEl);
  const rw = parseDim(rwEl);
  const rh = parseDim(rhEl);
  if (lw === null || lh === null) return '左机分辨率每边须为 1–2048 的整数';
  if (rw === null || rh === null) return '右机分辨率每边须为 1–2048 的整数';
  return { lw, lh, rw, rh };
}

function validateAll(): string | null {
  if (!state.base) return '请先上传 PNG 底图或载入样图';
  const res = readResolutions();
  if (typeof res === 'string') return res;
  if (!isConvexQuad(state.quadL)) return '左机四角未构成凸四边形（凹角、共线或边交叉）';
  if (!isConvexQuad(state.quadR)) return '右机四角未构成凸四边形（凹角、共线或边交叉）';
  return validateCoverage(state.quadL, state.quadR);
}

// ---------------------------------------------------------------- 渲染调度
let timer = 0;
function scheduleRender(): void {
  drawDiagram();
  const err = validateAll();
  if (err) showError(err);
  window.clearTimeout(timer);
  timer = window.setTimeout(doRender, 140);
}

function doRender(): void {
  const err = validateAll();
  if (err) {
    showError(err);
    return;
  }
  const res = readResolutions();
  if (typeof res === 'string') {
    showError(res);
    return;
  }
  const base = state.base!;
  const simW = 640;
  const simH = Math.max(2, Math.round((simW * base.height) / base.width));
  seq += 1;
  showBusy();
  worker.postMessage({
    type: 'render',
    seq,
    baseRev: state.baseRev,
    quadL: state.quadL.map((p) => ({ ...p })),
    quadR: state.quadR.map((p) => ({ ...p })),
    ...res,
    simW,
    simH,
  });
}

interface DoneMsg {
  seq: number;
  baseRev: number;
  left: Uint8ClampedArray<ArrayBuffer>;
  right: Uint8ClampedArray<ArrayBuffer>;
  sim: Uint8ClampedArray<ArrayBuffer>;
  lw: number;
  lh: number;
  rw: number;
  rh: number;
  simW: number;
  simH: number;
}

function toBlobP(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** 渲染成功：先编码出两张 PNG，再原子地更新预览与「上一对可用图」 */
async function applyResult(m: DoneMsg): Promise<void> {
  const tmpL = document.createElement('canvas');
  tmpL.width = m.lw;
  tmpL.height = m.lh;
  tmpL.getContext('2d')!.putImageData(new ImageData(m.left, m.lw, m.lh), 0, 0);
  const tmpR = document.createElement('canvas');
  tmpR.width = m.rw;
  tmpR.height = m.rh;
  tmpR.getContext('2d')!.putImageData(new ImageData(m.right, m.rw, m.rh), 0, 0);
  const [blobL, blobR] = await Promise.all([toBlobP(tmpL), toBlobP(tmpR)]);
  if (!blobL || !blobR) throw new Error('PNG 编码失败');
  // await 期间可能已有更新的渲染在排队/完成，过期结果不得提交
  if (m.seq !== seq || m.baseRev !== state.baseRev) return;

  // 更新预览（两路 + 叠加模拟）
  prevL.width = m.lw;
  prevL.height = m.lh;
  prevL.getContext('2d')!.drawImage(tmpL, 0, 0);
  prevR.width = m.rw;
  prevR.height = m.rh;
  prevR.getContext('2d')!.drawImage(tmpR, 0, 0);
  prevSim.width = m.simW;
  prevSim.height = m.simH;
  prevSim.getContext('2d')!.putImageData(new ImageData(m.sim, m.simW, m.simH), 0, 0);
  leftDim.textContent = `${m.lw}×${m.lh}`;
  rightDim.textContent = `${m.rw}×${m.rh}`;

  // 成对替换「上一对可用图」
  if (state.lastGood) {
    URL.revokeObjectURL(state.lastGood.urlL);
    URL.revokeObjectURL(state.lastGood.urlR);
  }
  const urlL = URL.createObjectURL(blobL);
  const urlR = URL.createObjectURL(blobR);
  state.lastGood = { blobL, blobR, urlL, urlR, lw: m.lw, lh: m.lh, rw: m.rw, rh: m.rh };
  dlL.classList.remove('disabled');
  dlR.classList.remove('disabled');
  dlL.href = urlL;
  dlR.href = urlR;
  dlL.download = `proj_left_${m.lw}x${m.lh}.png`;
  dlR.download = `proj_right_${m.rw}x${m.rh}.png`;
  showOk(`两路 PNG 已更新（左 ${m.lw}×${m.lh}，右 ${m.rw}×${m.rh}）`);
}

// ---------------------------------------------------------------- 底图载入
let loadToken = 0;
async function setBaseFromBlob(blob: Blob, label: string): Promise<void> {
  const token = ++loadToken;
  try {
    const bmp = await createImageBitmap(blob);
    if (token !== loadToken) return; // 已有更新的底图在载入
    if (bmp.width < 2 || bmp.height < 2 || bmp.width > 8192 || bmp.height > 8192) {
      showError(`底图尺寸 ${bmp.width}×${bmp.height} 超出支持范围（2–8192）`);
      return;
    }
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, c.width, c.height);
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255; // 按不透明处理
    state.base = img;
    state.baseCanvas = c;
    state.baseRev += 1;
    try {
      worker.postMessage({
        type: 'setBase',
        baseRev: state.baseRev,
        base: { data: img.data, width: img.width, height: img.height },
      });
    } catch {
      showError('底图过大，无法送入渲染线程');
      return;
    }
    imgInfo.textContent = `${label}：${img.width}×${img.height}（按不透明处理）`;
    scheduleRender();
  } catch {
    showError('图片解码失败，请上传 PNG 文件');
  }
}

fileInput.addEventListener('change', () => {
  const f = fileInput.files?.[0];
  if (!f) return;
  if (f.type !== 'image/png') {
    showError('请上传 PNG 文件（不透明 sRGB）');
    fileInput.value = '';
    return;
  }
  void setBaseFromBlob(f, f.name);
  fileInput.value = '';
});

async function loadSample(): Promise<void> {
  try {
    const r = await fetch(`${import.meta.env.BASE_URL}sample.png`);
    if (!r.ok) throw new Error(String(r.status));
    await setBaseFromBlob(await r.blob(), '样图 sample.png');
  } catch {
    showError('样图加载失败');
  }
}
loadSampleBtn.addEventListener('click', () => void loadSample());

// ---------------------------------------------------------------- 幕面图绘制
function viewTransform(cssW: number, cssH: number, aspect: number) {
  const sx = cssW / (1 + 2 * MARGIN);
  const sy = cssH / (aspect + 2 * MARGIN);
  return {
    X: (x: number) => (x + MARGIN) * sx,
    Y: (y: number) => (y + MARGIN) * sy,
  };
}

function drawDiagram(): void {
  const wrap = diagram.parentElement!;
  const cssW = Math.max(280, wrap.clientWidth);
  const aspect = state.base ? state.base.height / state.base.width : 9 / 16;
  const cssH = Math.max(160, Math.round((cssW * (aspect + 2 * MARGIN)) / (1 + 2 * MARGIN)));
  const dpr = window.devicePixelRatio || 1;
  const pw = Math.round(cssW * dpr);
  const ph = Math.round(cssH * dpr);
  if (diagram.width !== pw || diagram.height !== ph) {
    diagram.width = pw;
    diagram.height = ph;
    diagram.style.width = `${cssW}px`;
    diagram.style.height = `${cssH}px`;
  }
  const ctx = diagram.getContext('2d')!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const { X, Y } = viewTransform(cssW, cssH, aspect);

  ctx.fillStyle = '#0d1017';
  ctx.fillRect(0, 0, cssW, cssH);

  // 幕面（底图铺满幕面矩形）
  if (state.baseCanvas) {
    ctx.drawImage(state.baseCanvas, X(0), Y(0), X(1) - X(0), Y(1) - Y(0));
  } else {
    ctx.fillStyle = '#1a2030';
    ctx.fillRect(X(0), Y(0), X(1) - X(0), Y(1) - Y(0));
    ctx.fillStyle = '#8a93a6';
    ctx.font = '14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('请上传 PNG 底图或载入样图', cssW / 2, cssH / 2);
  }

  // 覆盖分区着色（逐行扫描带）
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  const rows = 180;
  for (let k = 0; k < rows; k++) {
    const y = (k + 0.5) / rows;
    const L = rowInterval(state.quadL, y);
    const R = rowInterval(state.quadR, y);
    const y0 = Y(y - 0.5 / rows);
    const y1 = Y(y + 0.5 / rows);
    const band = (a: number, b: number, style: string) => {
      const lo = clamp01(a);
      const hi = clamp01(b);
      if (hi - lo <= 0) return;
      ctx.fillStyle = style;
      ctx.fillRect(X(lo), y0, X(hi) - X(lo), y1 - y0 + 0.6);
    };
    if (L && R) {
      band(L[0], Math.min(L[1], R[0]), 'rgba(255,138,30,0.30)'); // 左机独占
      band(Math.max(L[0], R[0]), Math.min(L[1], R[1]), 'rgba(255,214,0,0.38)'); // 重叠融合带
      band(Math.max(R[0], L[1]), R[1], 'rgba(20,200,255,0.30)'); // 右机独占
    } else if (L) {
      band(L[0], L[1], 'rgba(255,138,30,0.30)');
    } else if (R) {
      band(R[0], R[1], 'rgba(20,200,255,0.30)');
    }
  }

  // 两台机四角四边形与手柄
  drawQuad(ctx, state.quadL, X, Y, COLOR_L);
  drawQuad(ctx, state.quadR, X, Y, COLOR_R);

  // 幕面边框
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(X(0), Y(0), X(1) - X(0), Y(1) - Y(0));

  // 中行重叠信息
  const L = rowInterval(state.quadL, 0.5);
  const R = rowInterval(state.quadR, 0.5);
  overlapInfo.textContent =
    L && R && L[1] > R[0]
      ? `中行重叠：x ${R[0].toFixed(3)} – ${L[1].toFixed(3)}（宽 ${(100 * (L[1] - R[0])).toFixed(1)}%）`
      : '中行无重叠段';
}

function drawQuad(
  ctx: CanvasRenderingContext2D,
  q: Pt[],
  X: (x: number) => number,
  Y: (y: number) => number,
  color: string,
): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  q.forEach((p, i) => (i === 0 ? ctx.moveTo(X(p.x), Y(p.y)) : ctx.lineTo(X(p.x), Y(p.y))));
  ctx.closePath();
  ctx.stroke();
  q.forEach((p, i) => {
    ctx.beginPath();
    ctx.arc(X(p.x), Y(p.y), 8, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0d1017';
    ctx.stroke();
    ctx.fillStyle = '#0d1017';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), X(p.x), Y(p.y));
  });
}

// ---------------------------------------------------------------- 四角拖动
let drag: { side: 'L' | 'R'; idx: number } | null = null;

function toNorm(e: PointerEvent): Pt {
  const r = diagram.getBoundingClientRect();
  const aspect = state.base ? state.base.height / state.base.width : 9 / 16;
  return {
    x: ((e.clientX - r.left) / r.width) * (1 + 2 * MARGIN) - MARGIN,
    y: ((e.clientY - r.top) / r.height) * (aspect + 2 * MARGIN) - MARGIN,
  };
}

diagram.addEventListener('pointerdown', (e) => {
  const p = toNorm(e);
  const r = diagram.getBoundingClientRect();
  const tol = (14 / r.width) * (1 + 2 * MARGIN);
  let best: { side: 'L' | 'R'; idx: number; d: number } | null = null;
  const quads: Array<['L' | 'R', Pt[]]> = [
    ['L', state.quadL],
    ['R', state.quadR],
  ];
  for (const [side, q] of quads) {
    for (let idx = 0; idx < q.length; idx++) {
      const d = Math.hypot(q[idx].x - p.x, q[idx].y - p.y);
      if (d < tol && (!best || d < best.d)) best = { side, idx, d };
    }
  }
  if (best) {
    drag = { side: best.side, idx: best.idx };
    diagram.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
});

diagram.addEventListener('pointermove', (e) => {
  if (!drag) return;
  const p = toNorm(e);
  const lim = MARGIN - 0.02;
  let x = Math.min(1 + lim, Math.max(-lim, p.x));
  let y = Math.min(1 + lim, Math.max(-lim, p.y));
  if (Math.abs(x) < 0.012) x = 0;
  else if (Math.abs(x - 1) < 0.012) x = 1;
  if (Math.abs(y) < 0.012) y = 0;
  else if (Math.abs(y - 1) < 0.012) y = 1;
  const q = drag.side === 'L' ? state.quadL : state.quadR;
  q[drag.idx] = { x, y };
  scheduleRender();
});

window.addEventListener('pointerup', () => {
  drag = null;
});

// ---------------------------------------------------------------- 其它控件
resetBtn.addEventListener('click', () => {
  state.quadL = defaultQuadL();
  state.quadR = defaultQuadR();
  scheduleRender();
});

for (const input of [lwEl, lhEl, rwEl, rhEl]) {
  input.addEventListener('change', scheduleRender);
}

function saveBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

downloadBtn.addEventListener('click', () => {
  const g = state.lastGood;
  if (!g) {
    showError('暂无可用图，请先让预览成功出图');
    return;
  }
  saveBlob(g.blobL, `proj_left_${g.lw}x${g.lh}.png`);
  window.setTimeout(() => saveBlob(g.blobR, `proj_right_${g.rw}x${g.rh}.png`), 200);
});

window.addEventListener('resize', () => drawDiagram());

// ---------------------------------------------------------------- 启动
drawDiagram();
void loadSample();

// 供端到端测试读取内部状态（只读引用，勿修改）
(window as unknown as { __dp: unknown }).__dp = { state, MARGIN };
