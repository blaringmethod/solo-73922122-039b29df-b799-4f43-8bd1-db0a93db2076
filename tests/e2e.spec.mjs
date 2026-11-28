/**
 * 端到端自测（Playwright，无测试运行器依赖）。
 * 用法：先启动静态服务（npm run preview 或 docker compose up），再执行
 *   BASE_URL=http://127.0.0.1:4173 node tests/e2e.spec.mjs
 * 覆盖关键操作：样图自动载入出图、预览内容、分辨率修改、凸四边形校验、
 * 覆盖校验、失败保留上一对可用图、重置、成对下载及 PNG 尺寸校验。
 */
import { chromium } from 'playwright';
import { mkdirSync, readFileSync } from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173';
const OUT = new URL('./artifacts/', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) console.log(`  ✓ ${name}`);
  else {
    failures++;
    console.error(`  ✗ ${name} ${extra}`);
  }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 960 }, acceptDownloads: true });
const page = await ctx.newPage();
page.on('pageerror', (e) => {
  failures++;
  console.error('  ✗ 页面 JS 异常:', e.message);
});

// 幕面归一化坐标 → 页面 CSS 坐标（与 main.ts 的 viewTransform 对应）
async function toPage(nx, ny) {
  const box = await page.locator('#diagram').boundingBox();
  const { bw, bh } = await page.evaluate(() => ({
    bw: window.__dp.state.base.width,
    bh: window.__dp.state.base.height,
  }));
  const M = 0.16;
  const aspect = bh / bw;
  return {
    x: box.x + ((nx + M) / (1 + 2 * M)) * box.width,
    y: box.y + ((ny + M) / (aspect + 2 * M)) * box.height,
  };
}
async function dragNorm(from, to) {
  const a = await toPage(from[0], from[1]);
  const b = await toPage(to[0], to[1]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 12 });
  await page.mouse.up();
}
const statusText = () => page.locator('#status').textContent();
const waitOk = () =>
  page.waitForFunction(() => document.getElementById('status').textContent.startsWith('✓'), null, { timeout: 15000 });
const waitErr = () =>
  page.waitForFunction(() => document.getElementById('status').textContent.startsWith('⚠'), null, { timeout: 15000 });
const waitErrText = (t) =>
  page.waitForFunction(
    (t) => document.getElementById('status').textContent.startsWith('⚠') && document.getElementById('status').textContent.includes(t),
    t,
    { timeout: 15000 },
  );

// 读取 canvas 某相对位置像素
async function canvasPixel(sel, fx, fy) {
  return page.evaluate(
    ([sel, fx, fy]) => {
      const c = document.querySelector(sel);
      const ctx = c.getContext('2d');
      const x = Math.floor(c.width * fx);
      const y = Math.floor(c.height * fy);
      return Array.from(ctx.getImageData(x, y, 1, 1).data);
    },
    [sel, fx, fy],
  );
}

console.log('1) 页面加载与样图自动出图');
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await waitOk();
check('状态变绿（两路 PNG 已更新）', (await statusText()).includes('两路 PNG 已更新'));
check('底图信息为样图 1600×900', (await page.locator('#imgInfo').textContent()).includes('1600×900'));
check('左机输出标注 1920×1080', (await page.locator('#leftDim').textContent()).includes('1920×1080'));
check('重叠信息非空', (await page.locator('#overlapInfo').textContent()).includes('重叠'));

console.log('2) 预览内容合理性');
const pl = await canvasPixel('#prevL', 0.1, 0.5);
const pr = await canvasPixel('#prevR', 0.95, 0.5);
const prEdge = await canvasPixel('#prevR', 0.01, 0.5);
const sim = await canvasPixel('#prevSim', 0.5, 0.5);
check('左机输出左区有内容', pl[0] + pl[1] + pl[2] > 100, JSON.stringify(pl));
check('右机输出右区有内容', pr[0] + pr[1] + pr[2] > 100, JSON.stringify(pr));
check(
  '右机输出最左列远暗于右缘（融合带斜坡）',
  prEdge[0] + prEdge[1] + prEdge[2] < 0.35 * (pr[0] + pr[1] + pr[2]),
  `edge=${prEdge} right=${pr}`,
);
check('叠加模拟中心有内容', sim[0] + sim[1] + sim[2] > 100, JSON.stringify(sim));

console.log('3) 修改分辨率 → 成对重出');
await page.locator('#lw').fill('1280');
await page.locator('#lw').dispatchEvent('change');
await page.waitForFunction(() => document.getElementById('leftDim').textContent.includes('1280×1080'), null, { timeout: 15000 });
check('左机输出更新为 1280×1080', true);
check('状态仍为绿', (await statusText()).startsWith('✓'));

console.log('4) 非法分辨率 → 提示并保留上一对');
await page.locator('#lw').fill('3000');
await page.locator('#lw').dispatchEvent('change');
await waitErr();
check('提示 1–2048', (await statusText()).includes('1–2048'));
check('提示保留上一对可用图', (await statusText()).includes('已保留上一对可用图'));
check('左机预览仍是 1280×1080', (await page.locator('#leftDim').textContent()).includes('1280×1080'));
await page.locator('#lw').fill('1280');
await page.locator('#lw').dispatchEvent('change');
await waitOk();

console.log('5) 拖角破坏凸四边形 → 报错并保留');
await dragNorm([0, 0], [0.65, 0.05]); // 左机角1 拖到 (0.65,0.05)，造成边交叉
await waitErrText('凸四边形');
check('提示凸四边形', true);
check('保留上一对可用图', (await statusText()).includes('已保留上一对可用图'));
check('下载链接仍可用', await page.locator('#dlL:not(.disabled)').count());

console.log('6) 重置 → 恢复出图');
await page.locator('#reset').click();
await waitOk();
check('恢复绿色状态', true);

console.log('7) 右机越界覆盖幕面左缘 → 逐行覆盖校验报错');
await dragNorm([0.4, 0], [0, 0]); // 右机角1 拖到幕面左上角（吸附 x=0）
await waitErrText('左缘只能由左机');
check('提示左缘只能由左机覆盖', true);
await page.locator('#reset').click();
await waitOk();

console.log('8) 成对下载两路 PNG');
const [dl1] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
const dl2 = await page.waitForEvent('download');
const f1 = `${OUT}${dl1.suggestedFilename()}`;
const f2 = `${OUT}${dl2.suggestedFilename()}`;
await dl1.saveAs(f1);
await dl2.saveAs(f2);
function pngDims(path) {
  const b = readFileSync(path);
  const sig = b.subarray(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return null;
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}
const names = [dl1.suggestedFilename(), dl2.suggestedFilename()].sort();
check('文件名为 proj_left/proj_right', names[0].startsWith('proj_left_') && names[1].startsWith('proj_right_'), names.join(','));
const d1 = pngDims(f1);
const d2 = pngDims(f2);
const leftFile = dl1.suggestedFilename().startsWith('proj_left') ? d1 : d2;
const rightFile = dl1.suggestedFilename().startsWith('proj_right') ? d1 : d2;
check('左机 PNG 尺寸 1280×1080', leftFile && leftFile.w === 1280 && leftFile.h === 1080, JSON.stringify(leftFile));
check('右机 PNG 尺寸 1920×1080', rightFile && rightFile.w === 1920 && rightFile.h === 1080, JSON.stringify(rightFile));

await browser.close();
console.log(failures === 0 ? '\nE2E 全部通过' : `\nE2E 有 ${failures} 项失败`);
process.exit(failures === 0 ? 0 : 1);
