import { defineConfig } from '@playwright/test';

// 公開版を確かめるときは、E2E_URL に公開URLを入れて実行する
const external = process.env.E2E_URL;
// 公開時と同じくサブパスに置いた、ビルド済みのファイルを試験する
const local = 'http://localhost:5299/vehicle-network-sim/';

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: process.env.CI ? 2 : 4,
  use: { baseURL: external ?? local, browserName: 'chromium' },
  projects: [
    { name: 'pc', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } },
  ],
  webServer: external ? undefined : { command: 'npm run build && node scripts/serve.mjs', url: local, reuseExistingServer: false, timeout: 120_000 },
});
