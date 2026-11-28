/**
 * Node 集成测试环境：
 *  - napi-canvas 提供真实 2D canvas / ImageData / createImageBitmap；
 *  - fake-indexeddb 提供 IndexedDB；jsdom 提供 DOM/localStorage；
 *  - Worker 用 mock 替代，内部直接调用真实 src/lib/render.ts（与 src/worker.ts 同一算法），
 *    保证 main.ts 的消息协议、状态机、持久化、验收流程全部按真实路径执行。
 */
import { beforeAll } from 'vitest';
import { createCanvas, Image as NapiImage, ImageData as NapiImageData, DOMMatrix } from '@napi-rs/canvas';
import 'fake-indexeddb/auto';
import path from 'node:path';
import { renderProjector, simulateScreen } from '../src/lib/render';
import type { BaseImage } from '../src/lib/types';

const win = window as unknown as Record<string, unknown>;

// ---- canvas 2D 上下文（实例级懒初始化，尺寸变化时重建底层 napi canvas） ----
function patchCanvas(proto: Record<string, unknown>): void {
  proto.getContext = function (type: string) {
    if (type !== '2d') return null;
    const w = this.width || 300;
    const h = this.height || 150;
    // 首次创建，或 DOM 尺寸已变（main 常先改 width/height 再取上下文绘制）
    if (!this.__ctx2d || this.__napiCanvas.width !== w || this.__napiCanvas.height !== h) {
      const c = createCanvas(w, h);
      this.__ctx2d = c.getContext('2d');
      this.__napiCanvas = c;
    }
    return this.__ctx2d;
  };
  proto.toBlob = function (cb?: (blob: Blob | null) => void): Promise<Blob> | void {
    // 确保底层 canvas 与 DOM 尺寸一致且内容已绘制（getContext 已按尺寸重建）
    const c: ReturnType<typeof createCanvas> = this.__napiCanvas ?? createCanvas(this.width, this.height);
    const make = (): Blob => {
      const buf = c.toBuffer('image/png');
      return new Blob([buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)], { type: 'image/png' });
    };
    if (typeof cb === 'function') {
      // 兼容回调风格（main.ts 的 toBlobP 使用）
      queueMicrotask(() => {
        try {
          cb(make());
        } catch {
          cb(null);
        }
      });
      return;
    }
    return Promise.resolve(make());
  };
}
patchCanvas(window.HTMLCanvasElement.prototype as unknown as Record<string, unknown>);

win.ImageData = NapiImageData;
(globalThis as unknown as Record<string, unknown>).ImageData = NapiImageData;
win.DOMMatrix = DOMMatrix;
(globalThis as unknown as Record<string, unknown>).DOMMatrix = DOMMatrix;
win.Image = NapiImage;

// ---- createImageBitmap ----
// 不依赖 instanceof（jsdom 与 node 的 Blob 属不同 realm），按结构特征判断
async function createImageBitmap(source: { width?: number; height?: number; arrayBuffer?: () => Promise<ArrayBuffer> }): Promise<{
  width: number;
  height: number;
  close: () => void;
  __canvas: ReturnType<typeof createCanvas>;
}> {
  let w = 0;
  let h = 0;
  let canvas: ReturnType<typeof createCanvas>;
  if (typeof source.arrayBuffer === 'function') {
    const buf = Buffer.from(await source.arrayBuffer());
    const img = new NapiImage();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = (e: unknown) => reject(e);
      img.src = buf;
    });
    w = img.width;
    h = img.height;
    canvas = createCanvas(w, h);
    canvas.getContext('2d').drawImage(img as never, 0, 0);
  } else {
    w = source.width!;
    h = source.height!;
    canvas = createCanvas(w, h);
  }
  return { width: w, height: h, close: () => undefined, __canvas: canvas };
}
win.createImageBitmap = createImageBitmap;
(globalThis as unknown as Record<string, unknown>).createImageBitmap = createImageBitmap;

// napi ctx.drawImage 需要原生 canvas：
//  - 测试位图 { __canvas } → 取内部 napi canvas；
//  - jsdom HTMLCanvasElement → 取 getContext 时挂载的 __napiCanvas。
const ctxProto = Object.getPrototypeOf(createCanvas(2, 2).getContext('2d'));
const origDrawImage = ctxProto.drawImage;
ctxProto.drawImage = function (img: unknown, ...rest: unknown[]) {
  const candidate = img as { __canvas?: unknown; __napiCanvas?: unknown };
  const unwrapped = candidate.__canvas ?? candidate.__napiCanvas ?? img;
  return origDrawImage.call(this, unwrapped, ...rest);
};

// ---- Worker mock：与 src/worker.ts 相同的渲染算法 ----
interface AnyMsg {
  type: string;
  seq: number;
  baseRev: number;
  base?: BaseImage;
  quadL?: { x: number; y: number }[];
  quadR?: { x: number; y: number }[];
  side?: 'L' | 'R';
  outW?: number;
  outH?: number;
  lw?: number;
  lh?: number;
  rw?: number;
  rh?: number;
  simW?: number;
  simH?: number;
}
class WorkerMock {
  onmessage: ((e: MessageEvent) => void) | null = null;
  private base: BaseImage | null = null;
  private baseRev = -1;
  constructor() {
    /* noop */
  }
  postMessage(raw: unknown): void {
    const m = raw as AnyMsg;
    queueMicrotask(() => {
      try {
        if (m.type === 'setBase') {
          this.base = m.base!;
          this.baseRev = m.baseRev;
          return;
        }
        if (m.type === 'render') {
          if (!this.base || m.baseRev !== this.baseRev) throw new Error('底图尚未同步到渲染线程');
          const left = renderProjector({
            base: this.base,
            quadL: m.quadL!,
            quadR: m.quadR!,
            outW: m.lw!,
            outH: m.lh!,
            side: 'left',
          });
          const right = renderProjector({
            base: this.base,
            quadL: m.quadL!,
            quadR: m.quadR!,
            outW: m.rw!,
            outH: m.rh!,
            side: 'right',
          });
          const sim = simulateScreen(
            { data: left, width: m.lw!, height: m.lh! },
            { data: right, width: m.rw!, height: m.rh! },
            m.quadL!,
            m.quadR!,
            m.simW!,
            m.simH!,
          );
          this.onmessage?.({
            data: { type: 'done', seq: m.seq, baseRev: m.baseRev, left, right, sim, lw: m.lw, lh: m.lh, rw: m.rw, rh: m.rh, simW: m.simW, simH: m.simH },
          } as MessageEvent);
          return;
        }
        if (m.type === 'trial') {
          if (!this.base || m.baseRev !== this.baseRev) throw new Error('底图尚未同步到渲染线程');
          const data = renderProjector({
            base: this.base,
            quadL: m.quadL!,
            quadR: m.quadR!,
            outW: m.outW!,
            outH: m.outH!,
            side: m.side === 'L' ? 'left' : 'right',
          });
          this.onmessage?.({
            data: { type: 'trialDone', seq: m.seq, baseRev: m.baseRev, side: m.side, data, outW: m.outW, outH: m.outH },
          } as MessageEvent);
        }
      } catch (err) {
        this.onmessage?.({
          data: {
            type: 'fail',
            seq: m.seq,
            baseRev: m.baseRev,
            side: m.type === 'trial' ? m.side : undefined,
            message: err instanceof Error ? err.message : String(err),
          },
        } as MessageEvent);
      }
    });
  }
  terminate(): void {
    this.onmessage = null;
  }
}
win.Worker = WorkerMock;
(globalThis as unknown as Record<string, unknown>).Worker = WorkerMock;

// ---- URL.createObjectURL / revokeObjectURL（jsdom 未实现） ----
const blobStore = new Map<string, Blob>();
let blobSeq = 0;
const URLCtor = win.URL as typeof URL;
(URLCtor as unknown as Record<string, unknown>).createObjectURL = (blob: Blob): string => {
  const u = `blob:node-test/${++blobSeq}`;
  blobStore.set(u, blob);
  return u;
};
(URLCtor as unknown as Record<string, unknown>).revokeObjectURL = (u: string): void => {
  blobStore.delete(u);
};

// ---- fetch sample.png ----
// jsdom 的 Response/Blob 不完整（缺 stream），这里返回一个满足 main 用法（ok / blob()）的轻量响应。
// blob() 给出 node Blob（带 arrayBuffer），createImageBitmap 按结构判断解码，不依赖 realm。
win.fetch = async (input: string | URL) => {
  const s = String(input);
  if (s.startsWith('blob:node-test/')) {
    const blob = blobStore.get(s);
    const b = blob ?? new Blob([]);
    return { ok: !!blob, blob: async () => b, arrayBuffer: async () => b.arrayBuffer() } as unknown as Response;
  }
  const { readFile } = await import('node:fs/promises');
  const file = path.resolve(__dirname, '..', 'public', path.basename(s));
  const buf = await readFile(file);
  const blob = new Blob([buf], { type: 'image/png' });
  return {
    ok: true,
    status: 200,
    blob: async () => blob,
    arrayBuffer: async () => blob.arrayBuffer(),
  } as unknown as Response;
};

win.requestAnimationFrame = (cb: FrameRequestCallback): number =>
  setTimeout(() => cb(performance.now()), 0) as unknown as number;
win.cancelAnimationFrame = (id: number): void => clearTimeout(id);

// ---- 工具：等待条件成立（napi 全分辨率渲染较慢，默认放宽到 30s） ----
export async function waitFor(fn: () => boolean, timeout = 30000, interval = 20): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`waitFor 超时：${fn.toString().slice(0, 80)}`);
}

beforeAll(() => {
  localStorage.clear();
});
