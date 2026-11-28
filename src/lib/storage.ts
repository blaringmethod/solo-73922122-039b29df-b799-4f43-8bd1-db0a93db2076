/**
 * 接缝验收持久化：
 *  - 配置（四角、分辨率、验收点、限值、图号、读数、指纹）放 localStorage；
 *  - 试投 PNG 体积较大，放 IndexedDB（刷新后仍可恢复并下载有效图）。
 * Blob 经结构化克隆可直接存入 IndexedDB；localStorage 只存可序列化数据。
 */

export interface StoredReading {
  figure: number;
  x: number;
  y: number;
}

export interface StoredSide {
  /** 下一张试投图的图号（当前图号 = nextFigure - 1，无图时 nextFigure=1） */
  nextFigure: number;
  fingerprint: string | null;
  reading: StoredReading | null;
}

export interface StoredAcceptance {
  target: { x: number; y: number };
  limit: number;
  L: StoredSide;
  R: StoredSide;
}

export interface StoredConfig {
  quadL: { x: number; y: number }[];
  quadR: { x: number; y: number }[];
  lw: number;
  lh: number;
  rw: number;
  rh: number;
  acceptance: StoredAcceptance;
}

const CONFIG_KEY = 'dualProjector.config.v1';
const DB_NAME = 'dual-projector-blend';
const STORE = 'trials';
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function saveConfig(cfg: StoredConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // 隐私模式等场景下降级为仅会话内有效，不阻断主流程
  }
}

export function loadConfig(): StoredConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const cfg = JSON.parse(raw) as StoredConfig;
    if (!cfg || !cfg.acceptance || !Array.isArray(cfg.quadL)) return null;
    return cfg;
  } catch {
    return null;
  }
}

/**
 * 试投图以 { ArrayBuffer, type } 形式存 IndexedDB。
 * 直接存 Blob 时，部分 IndexedDB 实现/测试垫片的结构化克隆会丢失 Blob 原型方法，
 * 故统一落盘为 ArrayBuffer，取回时重建 Blob，保证各环境行为一致。
 */
export async function saveTrialBlob(side: 'L' | 'R', blob: Blob): Promise<void> {
  const db = await openDb();
  const buf = await blob.arrayBuffer();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ buf, type: blob.type || 'image/png' }, side);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }).finally(() => db.close());
}

export async function loadTrialBlob(side: 'L' | 'R'): Promise<Blob | null> {
  const db = await openDb();
  try {
    const rec = await new Promise<{ buf: ArrayBuffer; type: string } | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(side);
      req.onsuccess = () => resolve(req.result as { buf: ArrayBuffer; type: string } | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!rec || !rec.buf) return null;
    return new Blob([rec.buf], { type: rec.type || 'image/png' });
  } finally {
    db.close();
  }
}

export async function deleteTrialBlob(side: 'L' | 'R'): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(side);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  }).finally(() => db.close());
}
