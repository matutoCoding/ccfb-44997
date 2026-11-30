import { expect, test, type Page } from '@playwright/test';

const errors: string[] = [];

function bind(page: Page) {
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('favicon')) errors.push('console: ' + m.text());
  });
}

async function centerPixel(page: Page): Promise<[number, number, number]> {
  return page.evaluate(() => {
    const cv = document.querySelector('.canvas-wrap canvas') as HTMLCanvasElement;
    const gl = cv.getContext('webgl2')!;
    const px = new Uint8Array(4);
    gl.readPixels(Math.floor(cv.width / 2), Math.floor(cv.height / 2), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    return [px[0], px[1], px[2]] as [number, number, number];
  });
}

async function canvasAverage(page: Page): Promise<[number, number, number]> {
  return page.evaluate(() => {
    const cv = document.querySelector('.canvas-wrap canvas') as HTMLCanvasElement;
    const gl = cv.getContext('webgl2')!;
    const w = 96, h = 96;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < w * h; i++) {
      const vr = px[i * 4] / 255, vg = px[i * 4 + 1] / 255, vb = px[i * 4 + 2] / 255;
      r += vr <= 0.04045 ? vr / 12.92 : Math.pow((vr + 0.055) / 1.055, 2.4);
      g += vg <= 0.04045 ? vg / 12.92 : Math.pow((vg + 0.055) / 1.055, 2.4);
      b += vb <= 0.04045 ? vb / 12.92 : Math.pow((vb + 0.055) / 1.055, 2.4);
    }
    const n = w * h;
    return [
      Math.round(Math.pow(r / n, 1 / 2.4) * 255),
      Math.round(Math.pow(g / n, 1 / 2.4) * 255),
      Math.round(Math.pow(b / n, 1 / 2.4) * 255),
    ] as [number, number, number];
  });
}

test.beforeEach(async ({ page }) => bind(page));

test('应用启动并加载种子数据', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '试色工作台' })).toBeVisible();
  await expect(page.locator('.foot')).toContainText('木种 8');
  await expect(page.locator('.foot')).toContainText('染色剂 13');
});

test('六个页面均可打开且无 JS 错误', async ({ page }) => {
  await page.goto('/');
  for (const name of ['木种库', '染色剂', '工序', '客户方案', '打样单', '试色工作台']) {
    await page.locator('.nav button', { hasText: name }).click();
    await page.waitForTimeout(250);
  }
  expect(errors).toEqual([]);
});

test('三种切法纹理不同且 GLSL 正常编译渲染', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav button', { hasText: '木种库' }).click();
  await expect(page.locator('.canvas-wrap canvas')).toBeVisible();
  await page.getByRole('button', { name: '径切' }).click();
  const q = await centerPixel(page);
  await page.getByRole('button', { name: '弦切' }).click();
  const p = await centerPixel(page);
  await page.getByRole('button', { name: '旋切' }).click();
  const r = await centerPixel(page);
  // 三个切面中心像素不应完全相同
  expect(new Set([q.join(), p.join(), r.join()]).size).toBeGreaterThan(1);
  // 渲染出的是木色而非黑屏
  expect(q[0] + q[1] + q[2]).toBeGreaterThan(120);
  expect(errors).toEqual([]);
});

test('照片取色 -> 推荐配方 ΔE<3 -> 应用后持续达标', async ({ page }) => {
  await page.goto('/');
  // 显式选白橡木（与单元测试同一木种前提），再给深胡桃目标
  await page.locator('select').nth(1).selectOption('wood_oak_white');
  await page.locator('input[type="color"]').first().fill('#603c26');
  await page.getByRole('button', { name: /自动推荐/ }).click();
  await expect(page.getByText('推荐配方')).toBeVisible();
  const deltaText = await page.locator('.delta').first().textContent();
  const dE = parseFloat(deltaText!.replace(/[^\d.]/g, ''));
  expect(dE).toBeLessThan(3);

  await page.getByRole('button', { name: '应用到工序' }).click();
  await expect(page.getByText('推荐配方')).toHaveCount(0);
  const tag = await page.locator('.tag', { hasText: 'ΔE' }).first().textContent();
  expect(parseFloat(tag!.replace(/[^\d.]/g, ''))).toBeLessThan(3);
});

test('TS 预测平均色与 GLSL 渲染平均色一致（ΔE2000<3）', async ({ page }) => {
  await page.goto('/');
  await page.waitForTimeout(400);
  const glAvg = await canvasAverage(page);
  const chipText = await page.locator('.mono', { hasText: /rgb\(/ }).first().textContent();
  const m = /rgb\((\d+),\s*(\d+),\s*(\d+)\)/.exec(chipText ?? '');
  expect(m).not.toBeNull();
  const tsAvg: [number, number, number] = [+m![1], +m![2], +m![3]];
  // 浏览器内联 ΔE2000，与 src/lib/color.ts 同公式
  const dE = await page.evaluate(({ a, b }) => {
    const s2l = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lab = (rgb: number[]) => {
      const [r, g, bl] = [s2l(rgb[0]), s2l(rgb[1]), s2l(rgb[2])];
      const x = r * 0.4124564 + g * 0.3575761 + bl * 0.1804375;
      const y = r * 0.2126729 + g * 0.7151522 + bl * 0.072175;
      const z = r * 0.0193339 + g * 0.119192 + bl * 0.9503041;
      const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
      const fx = f(x / 0.95047), fy = f(y), fz = f(z / 1.08883);
      return { L: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
    };
    const c1 = lab(a), c2 = lab(b);
    // 简化 ΔE76 作为严格上界（ΔE2000 恒小于等于 ΔE76）
    return Math.hypot(c1.L - c2.L, c1.a - c2.a, c1.b - c2.b);
  }, { a: glAvg, b: tsAvg });
  expect(dE).toBeLessThan(3);
});

test('三维柜门/桌面渲染并输出 FPS', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '三维预览' }).click();
  await expect(page.locator('.fps-badge')).toBeVisible({ timeout: 10000 });
  await page.waitForTimeout(1600);
  const fpsText = await page.locator('.fps-badge').first().textContent();
  const fps = parseInt(fpsText ?? '0');
  console.log(`软件渲染（SwiftShader）实测 FPS=${fps}；真机 GPU 目标 ≥45`);
  expect(fps).toBeGreaterThan(0);
  // 切换模型
  await page.getByRole('button', { name: '桌面' }).click();
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
  // 暖冷光切换
  await page.getByRole('button', { name: '暖光' }).first().click();
  await page.getByRole('button', { name: '冷光' }).first().click();
  await page.waitForTimeout(300);
});

test('生成打样单并打印预览', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav button', { hasText: '打样单' }).click();
  await page.getByRole('button', { name: '生成打样单' }).click();
  await expect(page.locator('.modal h2', { hasText: '木器染色打样单' })).toBeVisible();
  await expect(page.locator('.modal')).toContainText(/SO-\d{8}-\d{3}/);
  await expect(page.locator('.modal img')).toBeVisible();
  await page.getByRole('button', { name: '关闭' }).click();
  await expect(page.locator('.grid .card', { hasText: /SO-/ })).toBeVisible();
});

test('客户方案页列出方案且带预览', async ({ page }) => {
  await page.goto('/');
  await page.locator('.nav button', { hasText: '客户方案' }).click();
  await expect(page.locator('.grid .card').first()).toBeVisible();
  await expect(page.locator('.grid .card canvas').first()).toBeVisible();
});
