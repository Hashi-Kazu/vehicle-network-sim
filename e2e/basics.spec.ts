import { readFileSync } from 'node:fs';
import { expect, test as base, type Page } from '@playwright/test';

const LIST: { id: string; title: string; questions: { question: string; choices: string[]; answer: string; explain: string }[] }[] = JSON.parse(readFileSync('src/data/basics.json', 'utf8'));
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), '横はみ出し').toBeLessThanOrEqual(0);
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(String(e)));
    await use(page);
    await fits(page);
    expect(errors).toEqual([]);
  },
});
const chapter = (page: Page, i: number) => page.getByRole('navigation', { name: '基礎の一覧' }).getByRole('button').nth(i).click();

test('全章を読み、確認問題に答えられる。進み具合が残り、最後はSENTのレッスンへ進む', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: '基礎', exact: true }).click();
  for (const [i, l] of LIST.entries()) {
    await expect(page.getByRole('heading', { name: l.title, exact: true })).toBeVisible();
    for (const q of l.questions) {
      const box = page.getByRole('group', { name: q.question });
      await box.getByRole('button', { name: q.choices.find((c) => c !== q.answer)!, exact: true }).click();
      await expect(box.getByText('× ちがいます')).toBeVisible();
      await expect(box.getByText(q.explain)).toHaveCount(0);
      await box.getByRole('button', { name: q.answer, exact: true }).click();
      await expect(box.getByText('○ 正解です')).toBeVisible();
      await expect(box.getByText(q.explain)).toBeVisible();
    }
    await fits(page);
    if (i === LIST.length - 1) {
      await page.reload();
      await expect(page.getByText(`読み終えた数 ${i} / ${LIST.length}`)).toBeVisible();
    }
    await page.getByRole('button', { name: /^読み終えて/ }).click();
  }
  await expect(page.getByRole('heading', { name: '何のための通信か' })).toBeVisible();
  await expect(page.getByText('読み終えた数 0 / 6')).toBeVisible();
});

test('触って確かめる部品が、操作に合わせて変わる', async ({ page }) => {
  await page.goto('./#sent/basics');
  const status = page.locator('.widget [role=status]');
  await chapter(page, 1);
  await page.getByRole('button', { name: '時間を測る' }).click();
  const svg = (await page.getByTestId('wave').boundingBox())!;
  // 波形の左端は40px、右の余白は8px。全体は0〜900us
  const x = (us: number) => 40 + ((svg.width - 48) * us) / 900;
  for (const us of [40, 340]) await page.getByTestId('wave').click({ position: { x: x(us) + 2, y: 100 } });
  await expect(status).toContainText('300us');

  await chapter(page, 2);
  await expect(status).toContainText('0x4A');
  const tops = await page.locator('.bits button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
  expect(new Set(tops).size, '8個が1行に並ぶ').toBe(1);
  await page.getByRole('button', { name: '128: 0' }).click();
  await expect(status).toContainText('1100 1010 = 16進数 0xCA = 10進数 202');

  await chapter(page, 3);
  await expect(status).toContainText('読めます');
  await page.getByLabel('ずれ', { exact: true }).fill('5');
  await expect(status).toContainText('0.475bit');
  await page.getByLabel('ずれ', { exact: true }).fill('-5.5');
  await expect(status).toContainText('となりのbitを読んでしまいます');

  await chapter(page, 4);
  await page.getByRole('button', { name: 'データ1: 1' }).click();
  await expect(status).toContainText('誤りだと分かります');
  await page.getByRole('button', { name: 'データ2: 0' }).click();
  await expect(status).toContainText('誤りに気付けません');

  await chapter(page, 5);
  await page.getByRole('button', { name: 'GNDにつなぐ(Low)' }).click();
  await expect(status).toContainText('0V(Low)');
  await page.getByRole('button', { name: '断線', exact: true }).click();
  await expect(status).toContainText('5V(High)');

  await chapter(page, 6);
  await expect(status).toContainText('どちらとも言い切れません');
  await page.getByLabel('測定値', { exact: true }).fill('990');
  await expect(status).toContainText('合格と言えます');
});

test('基礎から方式を選ぶと、実験の画面が開く', async ({ page }) => {
  await page.goto('./#sent/basics');
  await page.getByRole('group', { name: '通信方式' }).getByRole('button', { name: 'LIN', exact: true }).click();
  await expect(page.locator('.samples')).toBeVisible();
});
