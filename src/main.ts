import './style.css';
import type { Pt } from './lib/types';
import { isConvexQuad, rowInterval, validateCoverage } from './lib/geometry';
import {
  evaluateSeam,
  nearestOutputPixel,
  parseLimit,
  parseNormCoord,
  pointInOverlap,
  readingMatchesFigure,
  sideFingerprint,
  type Reading,
  type SeamVerdict,
  type Side,
} from './lib/acceptance';
import {
  deleteTrialBlob,
  loadConfig,
  loadTrialBlob,
  saveConfig,
  saveTrialBlob,
  type StoredConfig,
} from './lib/storage';

// ---------------------------------------------------------------- DOM 骨架
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = `
<header>
  <h1>展厅双机投影配图</h1>
  <span class="hint">不透明 sRGB PNG · 四角透视校正 · 线性光融合 · 接缝验收 · 每边 ≤ 2048</span>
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
    <section class="accept">
      <h2>⑤ 接缝验收（重叠区取点）</h2>
      <p class="dim small">在幕面图上拖动 <span class="cA">紫色验收点</span>，或直接填坐标。
      验收点须同时落在两台机覆盖区内。移动验收点后，两台试投图与读数全部失效。</p>
      <div class="grid3">
        <label>验收 x <input id="accX" type="number" min="0" max="1" step="0.001" value="0.5" /></label>
        <label>验收 y <input id="accY" type="number" min="0" max="1" step="0.001" value="0.5" /></label>
        <label>距离限值 <input id="accLimit" type="number" min="0" step="0.001" value="0.02" /></label>
      </div>
      <div id="accHint" class="dim"></div>

      <div class="trialSide">
        <div class="trialHead cL">左机试投</div>
        <div class="row small">
          <button id="sendL" class="btn">生成/重发左机</button>
          <span id="metaL" class="dim">未发图</span>
          <a id="tdlL" class="dl disabled">下载试投图</a>
        </div>
        <div class="grid3 small">
          <label>图号 <input id="figL" type="number" min="1" step="1" /></label>
          <label>实测 x <input id="rxL" type="number" min="0" max="1" step="0.001" /></label>
          <label>实测 y <input id="ryL" type="number" min="0" max="1" step="0.001" /></label>
        </div>
        <div class="row small"><button id="readL" class="btn">提交左机读数</button><span id="readInfoL" class="dim"></span></div>
      </div>

      <div class="trialSide">
        <div class="trialHead cR">右机试投</div>
        <div class="row small">
          <button id="sendR" class="btn">生成/重发右机</button>
          <span id="metaR" class="dim">未发图</span>
          <a id="tdlR" class="dl disabled">下载试投图</a>
        </div>
        <div class="grid3 small">
          <label>图号 <input id="figR" type="number" min="1" step="1" /></label>
          <label>实测 x <input id="rxR" type="number" min="0" max="1" step="0.001" /></label>
          <label>实测 y <input id="ryR" type="number" min="0" max="1" step="0.001" /></label>
        </div>
        <div class="row small"><button id="readR" class="btn">提交右机读数</button><span id="readInfoR" class="dim"></span></div>
      </div>

      <div id="verdict" class="verdict dim">两台都有有效读数后判定合缝</div>
    </section>
  </aside>
  <main>
    <div class="canvasWrap"><canvas id="diagram"></canvas></div>
    <div class="previews">
      <figure><figcaption>左机输出 <span id="leftDim" class="dim"></span></figcaption><canvas id="prevL" width="320" height="180"></canvas></figure>
      <figure><figcaption>右机输出 <span id="rightDim" class="dim"></span></figcaption><canvas id="prevR" width="320" height="180"></canvas></figure>
      <figure><figcaption>幕面叠加模拟</figcaption><canvas id="prevSim" width="320" height="180"></canvas></figure>
    </div>
    <div class="previews trialPrev">
      <figure><figcaption>左机试投 <span id="trialLDim" class="dim"></span></figcaption><canvas id="trialPrevL" width="320" height="180"></canvas></figure>
      <figure><figcaption>右机试投 <span id="trialRDim" class="dim"></span></figcaption><canvas id="trialPrevR" width="320" height="180"></canvas></figure>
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

// 接缝验收控件
const accXEl = el<HTMLInputElement>('accX');
const accYEl = el<HTMLInputElement>('accY');
const accLimitEl = el<HTMLInputElement>('accLimit');
const accHint = el<HTMLDivElement>('accHint');
const verdictEl = el<HTMLDivElement>('verdict');
const sideCtl: Record<
  Side,
  {
    send: HTMLButtonElement;
    meta: HTMLSpanElement;
    tdl: HTMLAnchorElement;
    fig: HTMLInputElement;
    rx: HTMLInputElement;
    ry: HTMLInputElement;
    read: HTMLButtonElement;
    readInfo: HTMLSpanElement;
    prev: HTMLCanvasElement;
    prevDim: HTMLSpanElement;
  }
> = {
  L: {
    send: el<HTMLButtonElement>('sendL'),
    meta: el<HTMLSpanElement>('metaL'),
    tdl: el<HTMLAnchorElement>('tdlL'),
    fig: el<HTMLInputElement>('figL'),
    rx: el<HTMLInputElement>('rxL'),
    ry: el<HTMLInputElement>('ryL'),
    read: el<HTMLButtonElement>('readL'),
    readInfo: el<HTMLSpanElement>('readInfoL'),
    prev: el<HTMLCanvasElement>('trialPrevL'),
    prevDim: el<HTMLSpanElement>('trialLDim'),
  },
  R: {
    send: el<HTMLButtonElement>('sendR'),
    meta: el<HTMLSpanElement>('metaR'),
    tdl: el<HTMLAnchorElement>('tdlR'),
    fig: el<HTMLInputElement>('figR'),
    rx: el<HTMLInputElement>('rxR'),
    ry: el<HTMLInputElement>('ryR'),
    read: el<HTMLButtonElement>('readR'),
    readInfo: el<HTMLSpanElement>('readInfoR'),
    prev: el<HTMLCanvasElement>('trialPrevR'),
    prevDim: el<HTMLSpanElement>('trialRDim'),
  },
};

// ---------------------------------------------------------------- 状态
const COLOR_L = '#ff8a1e';
const COLOR_R = '#14c8ff';
const COLOR_A = '#c77dff';
const MARGIN = 0.16; // 幕面图四周留白（归一化单位），角点可拖到幕外
const MIN_TRIAL_SIDE = 128; // 试投分辨率每边至少 128 像素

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

/** 一侧试投图的运行态（Blob/URL 不进 localStorage，进 IndexedDB） */
interface TrialRecord {
  figure: number;
  blob: Blob;
  url: string;
  width: number;
  height: number;
  /** 发图时该机四角+分辨率指纹，用于变更后判定失效 */
  fingerprint: string;
  /** 十字中心所在的最近输出像素 */
  cross: { i: number; j: number };
}

interface SideState {
  /** 下一张试投图的图号（从 1 起，每次发图成功后 +1；移动验收点归 1） */
  nextFigure: number;
  record: TrialRecord | null;
  reading: Reading | null;
}

const state = {
  base: null as ImageData | null,
  baseCanvas: null as HTMLCanvasElement | null,
  baseRev: 0,
  quadL: defaultQuadL(),
  quadR: defaultQuadR(),
  lastGood: null as GoodPair | null,
  // 接缝验收
  target: { x: 0.5, y: 0.5 } as Pt,
  limit: 0.02,
  sides: {
    L: { nextFigure: 1, record: null, reading: null } as SideState,
    R: { nextFigure: 1, record: null, reading: null } as SideState,
  } as Record<Side, SideState>,
};

function quadOf(side: Side): Pt[] {
  return side === 'L' ? state.quadL : state.quadR;
}
function resOf(side: Side): { w: number; h: number } {
  return side === 'L'
    ? { w: Number(lwEl.value), h: Number(lhEl.value) }
    : { w: Number(rwEl.value), h: Number(rhEl.value) };
}

// ---------------------------------------------------------------- Worker
const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let seq = 0;
let trialSeq = 0;
/** 进行中的试投请求，防止同一侧重入 */
const trialPending: Record<Side, number> = { L: 0, R: 0 };

worker.onmessage = (e: MessageEvent) => {
  const m = e.data as {
    type: string;
    seq: number;
    baseRev: number;
    side?: Side;
    message?: string;
  };
  if (m.type === 'trialDone' && m.side) {
    const side = m.side;
    if (m.seq !== trialPending[side]) return; // 过期结果丢弃
    trialPending[side] = 0;
    if (m.baseRev !== state.baseRev) {
      pendingMeta[side] = null; // 底图已换，丢弃本次试投
      return;
    }
    applyTrial(e.data as TrialDoneMsg).catch((err: unknown) => {
      pendingMeta[side] = null;
      accError(`试投出图失败：${err instanceof Error ? err.message : String(err)}`);
    });
    return;
  }
  if (m.type === 'fail') {
    // 试投渲染失败：清掉该侧重入标志并在验收区提示
    if (m.side && m.seq === trialPending[m.side]) {
      trialPending[m.side] = 0;
      pendingMeta[m.side] = null;
      accError(`试投出图失败：${m.message ?? ''}`);
      return;
    }
    if (m.seq !== seq || m.baseRev !== state.baseRev) return; // 过期主渲染结果丢弃
    showError(`出图失败：${m.message ?? ''}`);
    return;
  }
  if (m.seq !== seq || m.baseRev !== state.baseRev) return; // 丢弃过期结果
  applyResult(e.data as DoneMsg).catch((err: unknown) => {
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
function accError(msg: string): void {
  accHint.className = 'dim errText';
  accHint.textContent = `⚠ ${msg}`;
}
function accInfo(msg: string): void {
  accHint.className = 'dim';
  accHint.textContent = msg;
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
  syncSideValidity();
  updateAccHint();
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
  dlR.download = `proj_left_${m.lw}x${m.lh}.png`;
  dlR.href = urlR;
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

  // 验收点（紫色菱形）
  drawAcceptPoint(ctx, X, Y);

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

function drawAcceptPoint(
  ctx: CanvasRenderingContext2D,
  X: (x: number) => number,
  Y: (y: number) => number,
): void {
  const cx = X(state.target.x);
  const cy = Y(state.target.y);
  const r = 9;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r, cy);
  ctx.closePath();
  ctx.fillStyle = COLOR_A;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#0d1017';
  ctx.stroke();
  ctx.fillStyle = '#0d1017';
  ctx.font = 'bold 11px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('验', cx, cy + 0.5);
}

// ---------------------------------------------------------------- 四角 + 验收点拖动
let drag: { side: 'L' | 'R'; idx: number } | null = null;
let dragAccept = false;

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
  // 验收点优先（紫色菱形）
  if (Math.hypot(state.target.x - p.x, state.target.y - p.y) < tol * 1.2) {
    dragAccept = true;
    diagram.setPointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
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
  if (dragAccept) {
    const p = toNorm(e);
    const x = Math.min(1, Math.max(0, p.x));
    const y = Math.min(1, Math.max(0, p.y));
    setAcceptPoint({ x, y });
    return;
  }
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
  if (drag) {
    persist();
    drag = null;
  }
  if (dragAccept) {
    persist();
    dragAccept = false;
  }
});

// ---------------------------------------------------------------- 其它控件
resetBtn.addEventListener('click', () => {
  state.quadL = defaultQuadL();
  state.quadR = defaultQuadR();
  // 重置四角：两台指纹都变，两侧试投图与读数全部撤下
  invalidateSide('L');
  invalidateSide('R');
  scheduleRender();
  persist();
});

for (const input of [lwEl, lhEl]) {
  input.addEventListener('change', () => {
    invalidateSide('L'); // 改左机分辨率只撤左机
    scheduleRender();
    persist();
  });
}
for (const input of [rwEl, rhEl]) {
  input.addEventListener('change', () => {
    invalidateSide('R'); // 改右机分辨率只撤右机
    scheduleRender();
    persist();
  });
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

// ================================================================
// 接缝验收
// ================================================================

/** 撤下一侧的试投图与读数（图变更/失效时调用） */
function invalidateSide(side: Side): void {
  const st = state.sides[side];
  if (st.record) {
    URL.revokeObjectURL(st.record.url);
    st.record = null;
  }
  st.reading = null;
  void deleteTrialBlob(side).catch(() => undefined);
  renderSide(side);
  renderVerdict();
}

/**
 * 四角拖动过程中按指纹判定失效：只撤下发生变更的那台，另一台读数照用。
 * 在 scheduleRender 中调用，读取当前四角/分辨率与试投图保存时的指纹比对。
 */
function syncSideValidity(): void {
  (['L', 'R'] as Side[]).forEach((side) => {
    const st = state.sides[side];
    if (!st.record) return;
    const res = readResolutions();
    if (typeof res === 'string') return;
    const { w, h } = resOf(side);
    const fp = sideFingerprint(quadOf(side) as [Pt, Pt, Pt, Pt], w, h);
    if (fp !== st.record.fingerprint) invalidateSide(side);
  });
}

/** 移动验收点：两台的图和读数都失效，图号各自归 1 */
function setAcceptPoint(p: Pt): void {
  state.target = { x: p.x, y: p.y };
  accXEl.value = String(+p.x.toFixed(4));
  accYEl.value = String(+p.y.toFixed(4));
  invalidateSide('L');
  invalidateSide('R');
  state.sides.L.nextFigure = 1;
  state.sides.R.nextFigure = 1;
  drawDiagram();
  updateAccHint();
  renderSide('L');
  renderSide('R');
  renderVerdict();
  persist();
}

accXEl.addEventListener('change', () => {
  const x = parseNormCoord(accXEl.value);
  if (typeof x === 'string') {
    accError(x);
    accXEl.value = String(state.target.x);
    return;
  }
  setAcceptPoint({ x, y: state.target.y });
});
accYEl.addEventListener('change', () => {
  const y = parseNormCoord(accYEl.value);
  if (typeof y === 'string') {
    accError(y);
    accYEl.value = String(state.target.y);
    return;
  }
  setAcceptPoint({ x: state.target.x, y });
});
accLimitEl.addEventListener('change', () => {
  const v = parseLimit(accLimitEl.value);
  if (typeof v === 'string') {
    accError(v);
    accLimitEl.value = String(state.limit);
    return;
  }
  state.limit = v;
  accLimitEl.value = String(v);
  renderVerdict();
  persist();
});

/** 验收点是否在重叠区（凸四边形校验通过后才判定，否则给前置提示） */
function updateAccHint(): void {
  if (!state.base) {
    accInfo('请先载入底图');
    return;
  }
  if (!isConvexQuad(state.quadL) || !isConvexQuad(state.quadR)) {
    accError('四角未构成凸四边形，无法判定重叠区');
    return;
  }
  const inOv = pointInOverlap(state.quadL, state.quadR, state.target);
  if (inOv) accInfo(`验收点 (${state.target.x.toFixed(3)}, ${state.target.y.toFixed(3)}) 位于重叠区，可发试投图`);
  else accError('验收点不在两台机共同覆盖区（重叠区）内，不能发试投图');
}

/** 发试投图前的公共校验 */
function validateTrialRequest(side: Side): string | { w: number; h: number } {
  if (!state.base) return '请先载入底图';
  const res = readResolutions();
  if (typeof res === 'string') return res;
  if (!isConvexQuad(state.quadL) || !isConvexQuad(state.quadR)) return '四角未构成凸四边形';
  const cov = validateCoverage(state.quadL, state.quadR);
  if (cov) return cov;
  if (!pointInOverlap(state.quadL, state.quadR, state.target)) return '验收点不在重叠区内';
  const { w, h } = resOf(side);
  if (w < MIN_TRIAL_SIDE || h < MIN_TRIAL_SIDE)
    return `${side === 'L' ? '左' : '右'}机试投分辨率每边至少 ${MIN_TRIAL_SIDE} 像素（当前 ${w}×${h}）`;
  return { w, h };
}

/** 在输出图上画十字（中心为最近输出像素）并标图号 */
function drawCrossAndLabel(
  canvas: HTMLCanvasElement,
  cross: { i: number; j: number },
  figure: number,
  side: Side,
): void {
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;
  const cx = cross.i + 0.5;
  const cy = cross.j + 0.5;
  const arm = Math.max(10, Math.round(Math.min(w, h) * 0.06));
  const thick = Math.max(2, Math.round(Math.min(w, h) / 240));
  // 像素中心对齐，保证十字中心落在该输出像素上
  const fx = Math.round(cx) + 0.5;
  const fy = Math.round(cy) + 0.5;
  const drawBar = (color: string, grow: number) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = thick + grow * 2;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(fx - arm - grow, fy);
    ctx.lineTo(fx + arm + grow, fy);
    ctx.moveTo(fx, fy - arm - grow);
    ctx.lineTo(fx, fy + arm + grow);
    ctx.stroke();
  };
  drawBar('#000000', 1.5); // 深色描边保证任何底图上都可见
  drawBar('#ffffff', 0);
  // 图号标注（左上角，含侧别与编号）
  const fontSize = Math.max(14, Math.round(Math.min(w, h) * 0.05));
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const label = `${side === 'L' ? 'L' : 'R'}-${figure}`;
  const pad = Math.round(fontSize * 0.4);
  const tw = ctx.measureText(label).width;
  // 不透明深色底框，保证文字与底框在任何投影画面上都清晰可辨
  ctx.fillStyle = '#000000';
  ctx.fillRect(pad, pad, tw + pad * 2, Math.round(fontSize * 1.5));
  ctx.fillStyle = side === 'L' ? COLOR_L : COLOR_R;
  ctx.fillText(label, pad * 2, pad + fontSize * 0.15);
}

interface TrialDoneMsg {
  seq: number;
  baseRev: number;
  side: Side;
  data: Uint8ClampedArray<ArrayBuffer>;
  outW: number;
  outH: number;
}

/** 生成/重发一侧试投图 */
function sendTrial(side: Side): void {
  const checked = validateTrialRequest(side);
  if (typeof checked === 'string') {
    accError(checked);
    return;
  }
  if (trialPending[side]) {
    accInfo(`${side === 'L' ? '左' : '右'}机试投图正在生成中…`);
    return;
  }
  const { w, h } = checked;
  const cross = nearestOutputPixel(quadOf(side), w, h, state.target);
  const figure = state.sides[side].nextFigure;
  trialSeq += 1;
  trialPending[side] = trialSeq;
  accInfo(`正在生成${side === 'L' ? '左' : '右'}机试投图（图号 ${figure}）…`);
  worker.postMessage({
    type: 'trial',
    seq: trialSeq,
    baseRev: state.baseRev,
    quadL: state.quadL.map((p) => ({ ...p })),
    quadR: state.quadR.map((p) => ({ ...p })),
    side,
    outW: w,
    outH: h,
    // cross/figure 不经过 worker，主线程按当前请求配对
  });
  // 暂存本次请求的十字与图号，完成时取用
  pendingMeta[side] = { cross, figure, w, h };
}

const pendingMeta: Record<Side, { cross: { i: number; j: number }; figure: number; w: number; h: number } | null> = {
  L: null,
  R: null,
};

async function applyTrial(m: TrialDoneMsg): Promise<void> {
  const meta = pendingMeta[m.side];
  pendingMeta[m.side] = null;
  if (!meta) return;
  const side = m.side;
  const canvas = document.createElement('canvas');
  canvas.width = m.outW;
  canvas.height = m.outH;
  canvas.getContext('2d')!.putImageData(new ImageData(m.data, m.outW, m.outH), 0, 0);
  drawCrossAndLabel(canvas, meta.cross, meta.figure, side);
  const blob = await toBlobP(canvas);
  if (!blob) throw new Error('试投 PNG 编码失败');
  const st = state.sides[side];
  if (st.record) URL.revokeObjectURL(st.record.url);
  const url = URL.createObjectURL(blob);
  const fingerprint = sideFingerprint(
    quadOf(side) as [Pt, Pt, Pt, Pt],
    meta.w,
    meta.h,
  );
  // 成功后换号（下一张 = 当前号 +1），并撤下同侧旧读数
  st.record = {
    figure: meta.figure,
    blob,
    url,
    width: meta.w,
    height: meta.h,
    fingerprint,
    cross: meta.cross,
  };
  st.nextFigure = meta.figure + 1;
  st.reading = null;
  // 预览
  const ctl = sideCtl[side];
  ctl.prev.width = m.outW;
  ctl.prev.height = m.outH;
  ctl.prev.getContext('2d')!.drawImage(canvas, 0, 0);
  ctl.prevDim.textContent = `${m.outW}×${m.outH}`;
  await saveTrialBlob(side, blob).catch(() => undefined);
  renderSide(side);
  renderVerdict();
  persist();
  accInfo(`${side === 'L' ? '左' : '右'}机试投图已生成（图号 ${meta.figure}），旧读数已撤下，请凭图号录入实测位置`);
}

sideCtl.L.send.addEventListener('click', () => sendTrial('L'));
sideCtl.R.send.addEventListener('click', () => sendTrial('R'));

/** 提交一侧读数：只收该机当前图号，坐标 0～1 */
function submitReading(side: Side): void {
  const ctl = sideCtl[side];
  const st = state.sides[side];
  if (!st.record) {
    accError(`请先生成${side === 'L' ? '左' : '右'}机试投图`);
    return;
  }
  const fig = Number(ctl.fig.value);
  if (!Number.isInteger(fig) || fig < 1) {
    accError('图号须为正整数');
    return;
  }
  if (fig !== st.record.figure) {
    accError(
      `只收${side === 'L' ? '左' : '右'}机当前图号 ${st.record.figure} 的读数（填写的是 ${fig}），读数未收录`,
    );
    return;
  }
  const x = parseNormCoord(ctl.rx.value);
  const y = parseNormCoord(ctl.ry.value);
  if (typeof x === 'string') {
    accError(`实测 x：${x}`);
    return;
  }
  if (typeof y === 'string') {
    accError(`实测 y：${y}`);
    return;
  }
  st.reading = { figure: fig, x, y };
  renderSide(side);
  renderVerdict();
  persist();
  accInfo(`${side === 'L' ? '左' : '右'}机读数已收录（图号 ${fig}）`);
}

sideCtl.L.read.addEventListener('click', () => submitReading('L'));
sideCtl.R.read.addEventListener('click', () => submitReading('R'));

/** 刷新一侧试投/读数区的显示 */
function renderSide(side: Side): void {
  const ctl = sideCtl[side];
  const st = state.sides[side];
  if (st.record) {
    ctl.meta.textContent = `当前图号 ${st.record.figure}（${st.record.width}×${st.record.height}，十字像素 ${st.record.cross.i},${st.record.cross.j}）`;
    ctl.tdl.classList.remove('disabled');
    ctl.tdl.href = st.record.url;
    ctl.tdl.download = `trial_${side === 'L' ? 'left' : 'right'}_${st.record.width}x${st.record.height}_fig${st.record.figure}.png`;
    // 图号输入预填当前图号，便于录入
    ctl.fig.value = String(st.record.figure);
  } else {
    ctl.meta.textContent = '未发图（图已失效或尚未生成）';
    ctl.tdl.classList.add('disabled');
    ctl.tdl.removeAttribute('href');
    ctl.fig.value = '';
    ctl.prev.getContext('2d')!.clearRect(0, 0, ctl.prev.width, ctl.prev.height);
    ctl.prevDim.textContent = '';
  }
  if (st.reading && readingMatchesFigure(st.reading, st.record?.figure ?? -1)) {
    ctl.readInfo.textContent = `有效读数：图号 ${st.reading.figure}，(${st.reading.x.toFixed(4)}, ${st.reading.y.toFixed(4)})`;
    ctl.readInfo.className = 'dim okText';
    ctl.rx.value = String(st.reading.x);
    ctl.ry.value = String(st.reading.y);
  } else {
    ctl.readInfo.textContent = st.record ? '待录入有效读数' : '无有效试投图';
    ctl.readInfo.className = 'dim';
    if (!st.reading) {
      ctl.rx.value = '';
      ctl.ry.value = '';
    }
  }
}

/** 合缝判定：两台都有有效读数才判 */
function renderVerdict(): void {
  const rL = state.sides.L.reading;
  const rR = state.sides.R.reading;
  const validL = rL && readingMatchesFigure(rL, state.sides.L.record?.figure ?? -1);
  const validR = rR && readingMatchesFigure(rR, state.sides.R.record?.figure ?? -1);
  if (!validL || !validR) {
    verdictEl.className = 'verdict dim';
    verdictEl.textContent = `两台都有有效读数才判合缝（左机：${validL ? '有效' : '缺'}，右机：${validR ? '有效' : '缺'}）`;
    return;
  }
  const v: SeamVerdict = evaluateSeam(state.target, rL!, rR!, state.limit);
  const fmt = (name: string, m: { value: number; limit: number; pass: boolean }) =>
    `${name} ${m.value.toFixed(4)}/限值 ${m.limit} ${m.pass ? '✓' : '✗超'}`;
  verdictEl.className = `verdict ${v.pass ? 'okText' : 'errText'}`;
  verdictEl.textContent = `${fmt(v.dL.name, v.dL)}；${fmt(v.dR.name, v.dR)}；${fmt(v.gap.name, v.gap)} ｜ ${
    v.pass ? '合缝合格' : '未合缝'
  }`;
}

// ================================================================
// 持久化（刷新恢复四角、分辨率、验收点、限值、有效读数；试投图走 IndexedDB）
// ================================================================
function persist(): void {
  const cfg: StoredConfig = {
    quadL: state.quadL.map((p) => ({ ...p })),
    quadR: state.quadR.map((p) => ({ ...p })),
    lw: Number(lwEl.value),
    lh: Number(lhEl.value),
    rw: Number(rwEl.value),
    rh: Number(rhEl.value),
    acceptance: {
      target: { ...state.target },
      limit: state.limit,
      L: {
        nextFigure: state.sides.L.nextFigure,
        fingerprint: state.sides.L.record?.fingerprint ?? null,
        reading: state.sides.L.reading ? { ...state.sides.L.reading } : null,
      },
      R: {
        nextFigure: state.sides.R.nextFigure,
        fingerprint: state.sides.R.record?.fingerprint ?? null,
        reading: state.sides.R.reading ? { ...state.sides.R.reading } : null,
      },
    },
  };
  saveConfig(cfg);
}

async function restore(): Promise<void> {
  const cfg = loadConfig();
  if (!cfg) return;
  // 四角与分辨率
  state.quadL = cfg.quadL.map((p) => ({ ...p }));
  state.quadR = cfg.quadR.map((p) => ({ ...p }));
  lwEl.value = String(cfg.lw);
  lhEl.value = String(cfg.lh);
  rwEl.value = String(cfg.rw);
  rhEl.value = String(cfg.rh);
  // 验收点与限值
  state.target = { ...cfg.acceptance.target };
  state.limit = cfg.acceptance.limit;
  accXEl.value = String(state.target.x);
  accYEl.value = String(state.target.y);
  accLimitEl.value = String(state.limit);

  await (['L', 'R'] as Side[]).reduce(async (prev, side) => {
    await prev;
    const saved = cfg.acceptance[side];
    const st = state.sides[side];
    st.nextFigure = saved.nextFigure;
    st.reading = saved.reading ? { ...saved.reading } : null;
    // 试投图：指纹仍与当前四角/分辨率一致才恢复（任一变更已撤下）
    if (saved.fingerprint) {
      const { w, h } = resOf(side);
      const fp = sideFingerprint(quadOf(side) as [Pt, Pt, Pt, Pt], w, h);
      const blob = await loadTrialBlob(side).catch(() => null);
      if (blob && fp === saved.fingerprint) {
        const url = URL.createObjectURL(blob);
        // 由 blob 重建位图取尺寸与十字像素；当前图号 = 下一张图号 - 1
        const bmp = await createImageBitmap(blob).catch(() => null);
        const currentFigure = saved.nextFigure - 1;
        if (bmp && currentFigure >= 1) {
          const cross = nearestOutputPixel(quadOf(side), bmp.width, bmp.height, state.target);
          st.record = {
            figure: currentFigure,
            blob,
            url,
            width: bmp.width,
            height: bmp.height,
            fingerprint: fp,
            cross,
          };
          const ctl = sideCtl[side];
          ctl.prev.width = bmp.width;
          ctl.prev.height = bmp.height;
          ctl.prev.getContext('2d')!.drawImage(bmp, 0, 0);
          bmp.close();
        } else {
          URL.revokeObjectURL(url);
        }
      } else if (blob) {
        // 配置已变更：旧图作废，清掉 IndexedDB
        void deleteTrialBlob(side).catch(() => undefined);
        st.reading = null;
      }
    }
    // 读数若不匹配当前图号，或图已不存在，视为失效
    if (st.reading && (!st.record || !readingMatchesFigure(st.reading, st.record.figure))) st.reading = null;
    renderSide(side);
  }, Promise.resolve());
  renderVerdict();
}

// ---------------------------------------------------------------- 启动
drawDiagram();
void restore().finally(() => {
  updateAccHint();
  void loadSample();
});

// 供端到端测试读取内部状态（只读引用，勿修改）
(window as unknown as { __dp: unknown }).__dp = { state, MARGIN, invalidateSide, setAcceptPoint, sendTrial };
