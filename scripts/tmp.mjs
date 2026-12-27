import { chromium } from '@playwright/test';
await import('./serve.mjs');
const b = await chromium.launch(); const U = 'http://localhost:5299/vehicle-network-sim/';
const go = async (w, hash, name, act = async () => {}) => { const p = await b.newPage({ viewport: { width: w, height: 900 } }); await p.goto(U + hash); await p.reload(); await act(p); await p.screenshot({ path: `screenshots/w-${name}.png`, fullPage: true }); await p.close(); };
await Promise.all([
 go(1280, '#canfd/lesson', 'fd-lesson3', async (p) => { await p.getByRole('button', { name: /値の読み方/ }).click(); }),
 go(1280, '#canfd/reference', 'fd-ref'),
 go(1280, '', 'top'),
 go(390, '', 'top-phone'),
 go(390, '#canfd/reference', 'fd-ref-phone'),
 go(390, '#canfd/lesson', 'fd-lesson-phone', async (p) => { await p.getByRole('button', { name: /フレームの構造/ }).click(); }),
 go(1280, '#canfd/quiz', 'fd-quiz', async (p) => { await p.getByRole('button', { name: /急に遅くなった/ }).click(); await p.getByRole('button', { name: 'データの0' }).click(); for (let i = 0; i < 3; i++) await p.getByRole('button', { name: /ヒント/ }).first().click().catch(() => {}); }),
 go(390, '#can/lab', 'can-phone-arb', async (p) => { await p.getByTestId('sample-arb').click(); await p.getByRole('button', { name: '連続送信', exact: true }).click(); }),
]);
await b.close(); process.exit(0);
