/**
 * 接缝验收全流程集成测试（jsdom + napi-canvas + fake-indexeddb + Worker mock）。
 * 驱动真实 src/main.ts，覆盖：
 *  1. 验收点重叠区校验、试投图生成（十字像素/图号/最小 128 边）；
 *  2. 读数图号匹配、坐标 0～1、合缝判定（含各自达标却未合缝）；
 *  3. 移动验收点 → 两台图与读数全失效；
 *  4. 改某台四角/分辨率 → 只撤该机，另一台读数照用；
 *  5. 单机重发 → 换号、撤同侧旧读数、拒收旧图号读数；
 *  6. 刷新恢复（localStorage + IndexedDB），仍可下载有效试投图。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { waitFor } from './setup';

// 每个 import 都会执行 main.ts；用动态导入并配合重置 DOM
async function loadMain() {
  document.body.innerHTML = '<div id="app"></div>';
  vi.resetModules();
  const mod = await import('../src/main');
  return mod;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $(id) as HTMLInputElement;
const btn = (id: string) => $(id) as HTMLButtonElement;
const span = (id: string) => $(id) as HTMLSpanElement;
const link = (id: string) => $(id) as HTMLAnchorElement;
const div = (id: string) => $(id) as HTMLDivElement;

function fireChange(id: string, value: string) {
  input(id).value = value;
  input(id).dispatchEvent(new Event('change', { bubbles: true }));
}
function click(id: string) {
  btn(id).click();
}

/** 等待底图自动载入并出图成功 */
async function waitReady() {
  await waitFor(() => div('status').textContent.startsWith('✓'));
}

/** 等待一侧试投图生成（meta 出现「当前图号」） */
async function waitTrial(side: 'L' | 'R', figure: number) {
  const meta = span(side === 'L' ? 'metaL' : 'metaR');
  await waitFor(() => meta.textContent.includes(`当前图号 ${figure}`));
}

function submitReading(side: 'L' | 'R', figure: number, x: number, y: number) {
  const p = side === 'L' ? ['figL', 'rxL', 'ryL', 'readL'] : ['figR', 'rxR', 'ryR', 'readR'];
  input(p[0]).value = String(figure);
  input(p[1]).value = String(x);
  input(p[2]).value = String(y);
  btn(p[3]).click();
}

function pngSize(buf: Buffer) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

describe('接缝验收全流程', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('准备：样图自动载入并出图', async () => {
    await loadMain();
    await waitReady();
    expect(div('status').textContent).toContain('两路 PNG 已更新');
    expect(div('accHint').textContent).toContain('重叠区');
  });

  it('验收点在重叠区外时拒绝发图', async () => {
    await loadMain();
    await waitReady();
    // 默认重叠区 x∈[0.4,0.6]，把验收点挪到 x=0.2（仅左机区）
    fireChange('accX', '0.2');
    expect(div('accHint').textContent).toContain('不在两台机共同覆盖区');
    click('sendL');
    expect(div('accHint').textContent).toContain('不在重叠区');
    expect(span('metaL').textContent).toContain('未发图');
  });

  it('坐标与限值输入校验', async () => {
    await loadMain();
    await waitReady();
    fireChange('accX', '1.5');
    expect(div('accHint').textContent).toContain('0～1');
    expect(input('accX').value).toBe('0.5'); // 回弹
    fireChange('accLimit', '0');
    expect(div('accHint').textContent).toContain('正数');
    expect(input('accLimit').value).toBe('0.02');
  });

  it('生成两台试投图：图号、分辨率、十字像素、下载 PNG 标注', async () => {
    await loadMain();
    await waitReady();
    // 默认验收点 (0.5,0.5)，在重叠区内
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    expect(span('metaL').textContent).toContain('1920×1080');
    expect(span('metaR').textContent).toContain('1920×1080');
    // 左机映射 sx=0.6u → u=0.8333…；i=round(1599.5)=1600
    expect(span('metaL').textContent).toContain('十字像素 1600,540');
    // 右机 sx=0.4+0.6u → u=0.1666…；浮点下 u*1920-0.5=319.4999… → round=319
    expect(span('metaR').textContent).toContain('十字像素 319,540');
    // 两台十字都在输出范围内、j 居中
    expect(span('metaL').textContent).toMatch(/十字像素 \d+,540/);
    expect(span('metaR').textContent).toMatch(/十字像素 \d+,540/);
    // 下载链接可用且文件名含图号
    expect(link('tdlL').classList.contains('disabled')).toBe(false);
    expect(link('tdlL').download).toContain('fig1');
    // 试投预览 canvas 尺寸正确
    expect(input('figL').value).toBe('1');
  });

  it('试投分辨率每边至少 128：低于则拒绝', async () => {
    await loadMain();
    await waitReady();
    // 主渲染允许 1–2048；100 仍能正常出图，但试投要求每边 ≥128
    fireChange('lw', '100');
    await waitFor(() => div('status').textContent.includes('左 100×1080'));
    expect(div('status').textContent.startsWith('✓')).toBe(true);
    click('sendL');
    expect(div('accHint').textContent).toContain('128');
    expect(span('metaL').textContent).toContain('未发图');
    fireChange('lw', '1920');
    await waitReady();
  });

  it('读数：图号不符拒收、坐标越界拒收、正确收录', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    // 未发右机，左机先录
    submitReading('L', 2, 0.5, 0.5); // 图号 2 ≠ 当前 1
    expect(div('accHint').textContent).toContain('当前图号 1');
    expect(span('readInfoL').textContent).toContain('待录入');
    submitReading('L', 1, 1.3, 0.5); // 坐标越界
    expect(div('accHint').textContent).toContain('0～1');
    submitReading('L', 1, 0.5, 0.5); // 正确
    expect(span('readInfoL').textContent).toContain('有效读数');
    // 只有一台有效读数 → 不合缝判定
    expect(div('verdict').textContent).toContain('右机：缺');
  });

  it('两台各自达标却未合缝（单机偏离合格、两机间距超限）', async () => {
    await loadMain();
    await waitReady();
    fireChange('accLimit', '0.02');
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    // 验收点 (0.5,0.5)；左实测 (0.485,0.5) 偏离 0.015；右实测 (0.515,0.5) 偏离 0.015；间距 0.03 > 0.02
    submitReading('L', 1, 0.485, 0.5);
    submitReading('R', 1, 0.515, 0.5);
    const v = div('verdict').textContent;
    expect(v).toContain('左机偏离');
    expect(v).toContain('右机偏离');
    expect(v).toContain('两机间距');
    expect(v).toContain('未合缝');
    expect(div('verdict').classList.contains('errText')).toBe(true);
  });

  it('三项全达标 → 合缝合格', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    submitReading('L', 1, 0.502, 0.5);
    submitReading('R', 1, 0.504, 0.5);
    expect(div('verdict').textContent).toContain('合缝合格');
    expect(div('verdict').classList.contains('okText')).toBe(true);
  });

  it('单机重发：换号、撤同侧旧读数、另一台读数照用、拒收旧图号', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    submitReading('L', 1, 0.5, 0.5);
    submitReading('R', 1, 0.5, 0.5);
    expect(div('verdict').textContent).toContain('合缝合格');
    // 重发左机
    click('sendL');
    await waitTrial('L', 2);
    // 左机读数被撤、右机读数保留
    expect(span('readInfoL').textContent).toContain('待录入');
    expect(span('readInfoR').textContent).toContain('有效读数');
    expect(div('verdict').textContent).toContain('左机：缺');
    // 下一张图号提示为 3
    // 用旧图号 1 提交 → 拒收
    submitReading('L', 1, 0.5, 0.5);
    expect(div('accHint').textContent).toContain('当前图号 2');
    expect(span('readInfoL').textContent).toContain('待录入');
    // 用当前图号 2 提交 → 收录
    submitReading('L', 2, 0.5, 0.5);
    expect(span('readInfoL').textContent).toContain('有效读数');
    expect(div('verdict').textContent).toContain('合缝合格');
  });

  it('移动验收点：两台图与读数全部失效、图号归 1', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    submitReading('L', 1, 0.5, 0.5);
    submitReading('R', 1, 0.5, 0.5);
    // 移到重叠区内另一处 (0.45,0.5)
    fireChange('accX', '0.45');
    expect(span('metaL').textContent).toContain('未发图');
    expect(span('metaR').textContent).toContain('未发图');
    expect(span('readInfoL').textContent).toContain('无有效试投图');
    expect(span('readInfoR').textContent).toContain('无有效试投图');
    // 重新发图，图号重新从 1 开始
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
  });

  it('改左机四角：只撤左机图与读数，右机读数照用', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    submitReading('L', 1, 0.5, 0.5);
    submitReading('R', 1, 0.5, 0.5);
    // 直接操作内部状态模拟拖动左机角点（仍保持凸且覆盖合法）
    const dp = (window as unknown as { __dp: { state: { quadL: { x: number; y: number }[] } } }).__dp;
    dp.state.quadL[1] = { x: 0.62, y: 0 };
    // 触发一次渲染调度（resize 不会改 quad；直接派发 resolution change 不合适）
    // 这里通过改变窗口尺寸监听不可行，改用直接调用：调度由 change 事件触发，
    // 故派发一个左机分辨率「相同值」change 以走 scheduleRender → syncSideValidity
    input('lw').dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => span('metaL').textContent.includes('未发图'));
    // 左机撤下
    expect(span('readInfoL').textContent).not.toContain('有效读数');
    // 右机保留
    expect(span('metaR').textContent).toContain('当前图号 1');
    expect(span('readInfoR').textContent).toContain('有效读数');
  });

  it('改右机分辨率：只撤右机，左机读数照用', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    submitReading('L', 1, 0.5, 0.5);
    submitReading('R', 1, 0.5, 0.5);
    fireChange('rw', '1600'); // 仍 ≥128
    await waitFor(() => span('metaR').textContent.includes('未发图'));
    expect(span('metaL').textContent).toContain('当前图号 1');
    expect(span('readInfoL').textContent).toContain('有效读数');
    expect(span('readInfoR').textContent).not.toContain('有效读数');
  });

  it('刷新恢复：四角/分辨率/验收点/限值/有效读数恢复，试投图仍可下载', async () => {
    await loadMain();
    await waitReady();
    fireChange('accLimit', '0.03');
    click('sendL');
    await waitTrial('L', 1);
    click('sendR');
    await waitTrial('R', 1);
    submitReading('L', 1, 0.501, 0.5);
    submitReading('R', 1, 0.502, 0.5);
    expect(div('verdict').textContent).toContain('合缝合格');
    // 记录下载 URL 指向的 PNG 字节
    const hrefBefore = link('tdlL').href;
    expect(hrefBefore.startsWith('blob:')).toBe(true);

    // 模拟刷新：重新加载模块（localStorage 与 IndexedDB 由 fake-indexeddb 持久保留）
    await loadMain();
    await waitReady();
    // 配置恢复
    expect(input('accLimit').value).toBe('0.03');
    expect(input('accX').value).toBe('0.5');
    // 试投图恢复
    await waitTrial('L', 1);
    await waitTrial('R', 1);
    expect(span('readInfoL').textContent).toContain('有效读数');
    expect(span('readInfoR').textContent).toContain('有效读数');
    expect(div('verdict').textContent).toContain('合缝合格');
    // 下载链接重新生成且可拿到合法 PNG
    const hrefAfter = link('tdlL').href;
    expect(hrefAfter.startsWith('blob:')).toBe(true);
    const resp = await fetch(hrefAfter);
    const buf = Buffer.from(await resp.arrayBuffer());
    expect(buf.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    const dims = pngSize(buf);
    expect(dims).toEqual({ w: 1920, h: 1080 });
  });

  it('刷新后若四角已变（指纹不符）：该侧图与读数不恢复', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    submitReading('L', 1, 0.5, 0.5);
    // 篡改 localStorage 里的四角，模拟「发图后四角发生过变更但未走正常流程」
    const raw = JSON.parse(localStorage.getItem('dualProjector.config.v1')!);
    raw.quadL[0].x = 0.02;
    localStorage.setItem('dualProjector.config.v1', JSON.stringify(raw));
    await loadMain();
    // 篡改后等待底图载入（不要求主状态绿色，验收区恢复逻辑与主渲染相互独立）
    await waitFor(() => div('imgInfo').textContent.includes('1600×900'));
    expect(span('metaL').textContent).toContain('未发图');
    expect(span('readInfoL').textContent).not.toContain('有效读数');
  });

  it('试投 PNG 内含十字与图号标注（像素可检出非底图标记）', async () => {
    await loadMain();
    await waitReady();
    click('sendL');
    await waitTrial('L', 1);
    const resp = await fetch(link('tdlL').href);
    const buf = Buffer.from(await resp.arrayBuffer());
    // 十字中心像素 (1599,540) 附近应有纯白十字臂：解码 PNG 校验该位置为白
    const { loadImage } = await import('@napi-rs/canvas');
    const img = await loadImage(buf);
    const { createCanvas } = await import('@napi-rs/canvas');
    const c = createCanvas(img.width, img.height);
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    // 十字中心（像素 1600,540）取色应接近白
    const center = ctx.getImageData(1600, 540, 1, 1).data;
    expect(center[0]).toBeGreaterThan(230);
    expect(center[1]).toBeGreaterThan(230);
    expect(center[2]).toBeGreaterThan(230);
    // 十字水平臂上相邻像素也应为白（确认是十字而非单点）
    const arm = ctx.getImageData(1595, 540, 1, 1).data;
    expect(arm[0]).toBeGreaterThan(230);
    // 左上角图号标签：扫描标签框所在的顶部条带，应存在不透明深色底框像素
    const band = ctx.getImageData(6, 6, 120, 60).data;
    let dark = 0;
    for (let k = 0; k < band.length; k += 4) {
      if (band[k] < 40 && band[k + 1] < 40 && band[k + 2] < 40 && band[k + 3] > 200) dark++;
    }
    expect(dark).toBeGreaterThan(0);
  });
});
