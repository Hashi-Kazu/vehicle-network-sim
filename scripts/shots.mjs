// 目視確認用のスクリーンショットを screenshots/ に作る。使い方: node scripts/shots.mjs sent (先に npm run build)
import { mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';

const id = process.argv[2] ?? 'sent';
const base = process.env.E2E_URL ?? 'http://localhost:5299/vehicle-network-sim/';
if (!process.env.E2E_URL) await import('./serve.mjs');
mkdirSync('screenshots', { recursive: true });
const browser = await chromium.launch();
for (const [size, width, height] of [['pc', 1280, 800], ['phone', 390, 844]]) {
  const page = await (await browser.newContext({ viewport: { width, height }, hasTouch: size === 'phone', isMobile: size === 'phone' })).newPage();
  const shot = (name) => page.screenshot({ path: `screenshots/${id}-${size}-${name}.png`, fullPage: true });
  await page.goto(`${base}#${id}/lab`);
  await page.locator('.segments button').nth(1).click();
  await shot('lab');
  await page.getByRole('button', { name: '連続送信', exact: true }).click();
  await page.locator('.faults .chips button').first().click();
  await page.locator('.checks li button').first().click();
  await shot('sequence');
  for (const view of ['lesson', 'quiz', 'reference']) {
    await page.goto(`${base}#${id}/${view}`);
    await page.waitForTimeout(150);
    await shot(view);
  }
}
await browser.close();
process.exit(0);
