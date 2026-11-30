import { defineConfig } from '@playwright/test';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

// 优先用当前 Playwright 修订版；若其二进制损坏（本机曾出现 0 字节下载），回退到本地完整的旧版
const local = process.env.LOCALAPPDATA ?? '';
const preferred = join(local, 'ms-playwright/chromium_headless_shell-1255/chrome-headless-shell-win64/chrome-headless-shell.exe');
const fallback = join(local, 'ms-playwright/chromium_headless_shell-1161/chrome-win/headless_shell.exe');
const executablePath =
  existsSync(preferred) && statSync(preferred).size > 1_000_000 ? preferred : fallback;

export default defineConfig({
  testDir: './e2e',
  timeout: 60000,
  use: {
    baseURL: 'http://localhost:5199',
    launchOptions: {
      executablePath,
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    },
  },
  webServer: {
    command: 'npx vite preview --port 5199 --strictPort',
    url: 'http://localhost:5199',
    reuseExistingServer: !process.env.CI,
    timeout: 30000,
  },
});
