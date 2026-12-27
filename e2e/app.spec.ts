import { readFileSync } from 'node:fs';
import { expect, test as base, type Page } from '@playwright/test';

/** できあがった方式。src/protocols/index.ts と合わせる */
const READY = ['sent', 'lin', 'can', 'canfd'];
const NAMES: Record<string, string> = { sent: 'SENT', lin: 'LIN', can: 'CAN', canfd: 'CAN FD' };
const json = (path: string) => JSON.parse(readFileSync(`src/data/${path}`, 'utf8'));
interface Quiz { id: string; title: string; choices: string[]; answer: string; hints: string[]; explain: string }

// すべてのテストで、コンソールエラーと横はみ出しが無いことも確かめる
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
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), '横はみ出し').toBeLessThanOrEqual(0);
const open = (page: Page, place: string) => page.goto(`./#${place}`);

for (const id of ['sent', 'lin', 'can', 'canfd']) {
  if (READY.includes(id)) continue;
  test(`${NAMES[id]}は準備中と出る`, async ({ page }) => {
    await open(page, `${id}/lab`);
    await expect(page.getByRole('heading', { name: `${NAMES[id]}は準備中です` })).toBeVisible();
  });
}

for (const id of READY) {
  test.describe(NAMES[id], () => {
    test('見本を順に選ぶと、正常に受信できる', async ({ page }) => {
      await open(page, `${id}/lab`);
      const samples = page.locator('.samples button');
      for (let i = 0; i < (await samples.count()); i++) {
        await samples.nth(i).click();
        await expect(page.getByTestId('verdict')).toHaveText('OK');
        await fits(page);
      }
    });

    test('異常を1つずつ起こすと、正常時の波形と重なり、理由が順に開く', async ({ page }) => {
      await open(page, `${id}/lab`);
      const faults = page.getByRole('region', { name: '異常を起こす' });
      const buttons = faults.locator('.chips button');
      const count = await buttons.count();
      expect(count).toBeGreaterThanOrEqual(5);
      for (let i = 0; i < count; i++) {
        await buttons.nth(i).click();
        await expect(buttons.nth(i)).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.ghost').first()).toBeAttached();
        await fits(page);
      }
      await faults.getByRole('button', { name: '理由を見る' }).click();
      await expect(faults.getByText('なぜエラーか')).toBeVisible();
      await faults.getByRole('button', { name: '調べ方を見る' }).click();
      await expect(faults.getByText('調べ方:')).toBeVisible();
      await buttons.nth(count - 1).click();
      await expect(page.locator('.ghost')).toHaveCount(0);
    });

    test('区間を選ぶと、意味と計算の過程が出る', async ({ page }) => {
      await open(page, `${id}/lab`);
      const chips = page.getByRole('group', { name: '区間' }).getByRole('button');
      await chips.nth(1).click();
      await expect(page.getByRole('region', { name: '選んだ区間' })).toContainText((await chips.nth(1).textContent())!);
      const box = (await page.getByTestId('wave').boundingBox())!;
      await page.getByTestId('wave').click({ position: { x: box.width / 2, y: 90 } });
      await expect(page.getByRole('region', { name: '選んだ区間' })).toBeVisible();
    });

    test('拡大、移動、全体、時間の測定ができる', async ({ page }) => {
      await open(page, `${id}/lab`);
      const wave = page.getByTestId('wave');
      const home = await wave.getAttribute('data-view');
      await page.getByRole('button', { name: '拡大', exact: true }).click();
      const zoomed = await wave.getAttribute('data-view');
      expect(zoomed).not.toBe(home);
      await page.getByRole('button', { name: '後ろへ' }).click();
      expect(await wave.getAttribute('data-view')).not.toBe(zoomed);
      await page.getByRole('button', { name: '全体', exact: true }).click();
      expect(await wave.getAttribute('data-view')).toBe(home);
      await page.getByRole('button', { name: '時間を測る' }).click();
      const box = (await wave.boundingBox())!;
      await wave.click({ position: { x: box.width * 0.3, y: 90 } });
      await wave.click({ position: { x: box.width * 0.7, y: 90 } });
      await expect(page.locator('.wave .status')).toContainText(/A〜Bの間: [\d.]+us = [\d.]+/);
    });

    test('連続送信で一覧が出て、異常のフレームだけがエラーになる', async ({ page }) => {
      await open(page, `${id}/lab`);
      await page.getByRole('button', { name: '連続送信', exact: true }).click();
      const list = page.getByRole('region', { name: 'フレームの一覧' });
      await expect(list.getByText('○ OK').first()).toBeVisible();
      await expect(list.getByText('× エラー')).toHaveCount(0);
      await page.locator('.faults .chips button').filter({ hasText: /CRC|チェックサム/ }).first().click();
      await expect(list.getByText('× エラー').first()).toBeVisible();
      await list.getByRole('button', { name: '1番目のフレームを見る', exact: true }).click();
      await expect(page.getByTestId('frame-number')).toHaveText(/^1 \//);
      await expect(page.getByTestId('verdict')).toHaveText('OK');
      await page.getByRole('button', { name: '次のフレーム' }).click();
      await expect(page.getByTestId('frame-number')).toHaveText(/^2 \//);
    });

    test('準拠チェック: 根拠が出て波形が強調され、未確認は判定不可になる', async ({ page }) => {
      await open(page, `${id}/lab`);
      const list = json(`requirements/${id}.json`) as { id: string; status: string }[];
      for (const r of list.filter((x) => x.status === 'none')) await expect(page.locator(`[data-req="${r.id}"]`)).toHaveAttribute('data-verdict', '判定不可');
      // 判定不可の行には、必ず理由が出る
      for (const text of await page.locator('.checks [data-verdict="判定不可"] .value').allTextContents()) expect(text.length).toBeGreaterThan(3);
      await expect(page.locator('.checks [data-verdict="不適合"]')).toHaveCount(0);
      const row = page.locator('.checks [data-verdict="適合"]').first();
      const req = await row.getAttribute('data-req');
      await row.getByRole('button').click();
      await expect(page.getByTestId('mark')).toBeAttached();
      const same = page.locator(`[data-req="${req}"]`);
      await expect(same.getByText('確認状態')).toBeVisible();
      // 「原本確認済み」は、日付と一緒に残る
      await same.getByRole('checkbox').check();
      await expect(same).toContainText(/原本確認済み\(\d{4}-\d{2}-\d{2}\)/);
      await page.reload();
      await page.locator(`[data-req="${req}"]`).getByRole('button').click();
      await expect(page.locator(`[data-req="${req}"]`).getByRole('checkbox')).toBeChecked();
    });

    test('レッスンを最後まで読め、進み具合が残る', async ({ page }) => {
      await open(page, `${id}/lesson`);
      const lessons = json(`lessons/${id}.json`) as { title: string }[];
      for (const [i, l] of lessons.entries()) {
        await expect(page.getByRole('heading', { level: 2, name: l.title })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'テストの視点' })).toBeVisible();
        await fits(page);
        await page.getByRole('button', { name: i < lessons.length - 1 ? '読み終えて次へ' : '読み終えた', exact: true }).click();
      }
      await page.reload();
      await expect(page.getByText(`読み終えた数 ${lessons.length} / ${lessons.length}`)).toBeVisible();
      await page.getByRole('navigation').getByRole('button').first().click();
      await page.getByRole('button', { name: /^試す/ }).first().click();
      await expect(page.getByTestId('verdict')).toBeVisible();
    });

    test('クイズ: 不正解、ヒント、正解、進み具合の保存', async ({ page }) => {
      await open(page, `${id}/quiz`);
      const quizzes = json(`quizzes/${id}.json`) as Quiz[];
      const answers = page.getByRole('group', { name: '答え' });
      for (const [i, q] of quizzes.entries()) {
        await expect(page.getByRole('heading', { level: 2, name: q.title })).toBeVisible();
        // 問題文、波形、答えの順に並ぶ
        const tops = await page.evaluate(() => ['.goal', '.bench', '.choices'].map((s) => document.querySelector(s)!.getBoundingClientRect().top));
        expect(tops).toEqual([...tops].sort((a, b) => a - b));
        await answers.getByRole('button', { name: q.choices.find((c) => c !== q.answer)!, exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('ちがいます');
        for (const h of q.hints) {
          await page.getByRole('button', { name: 'ヒントを見る' }).click();
          await expect(page.getByText(h)).toBeVisible();
        }
        await answers.getByRole('button', { name: q.answer, exact: true }).click();
        await expect(page.getByRole('alert')).toContainText('正解です');
        await expect(page.getByText(q.explain)).toBeVisible();
        await fits(page);
        if (i < quizzes.length - 1) await page.getByRole('button', { name: '次の問題へ' }).click();
      }
      await page.reload();
      await expect(page.getByText(`正解 ${quizzes.length} / ${quizzes.length}`)).toBeVisible();
    });
  });
}

test('CAN: 2台同時送信の勝敗が表に出て、誤りが続くとバスオフになる', async ({ page }) => {
  await open(page, 'can/lab');
  await page.getByTestId('sample-arb').click();
  await expect(page.getByRole('region', { name: '順番争い' })).toContainText('Aが負け');
  await page.getByTestId('sample-basic').click();
  await page.getByRole('button', { name: 'ビット誤り' }).click();
  await page.getByRole('button', { name: '連続送信', exact: true }).click();
  await page.getByLabel('フレームの数').selectOption('40');
  await page.getByLabel('異常を続ける').check();
  const list = page.getByRole('region', { name: 'フレームの一覧' });
  await expect(list).toContainText('エラーパッシブ');
  await expect(list.getByText('バスオフになった').first()).toBeAttached();
});

test('CAN FD: CANとの比較が出て、FDFを外すとCANのフレームになる', async ({ page }) => {
  await open(page, 'canfd/lab');
  await page.getByTestId('sample-long').click();
  const table = page.getByRole('region', { name: 'CANとの比較' });
  await expect(table.getByRole('row', { name: 'フレームの数 8 1' })).toBeVisible();
  // 64byteのままCANにはできない
  await page.getByLabel('CAN FDで送る(FDF = 1)').uncheck();
  await expect(page.getByRole('alert')).toContainText('8byteまで');
  await page.getByTestId('sample-classic').click();
  await expect(page.getByRole('region', { name: '受信結果' })).toContainText('形式CAN');
  await expect(page.getByRole('region', { name: '受信結果' })).not.toContainText('CAN FD');
});

test('SENT: ニブルが足りない異常は、次の同期が来る連続送信で見せる', async ({ page }) => {
  await open(page, 'sent/lab');
  await page.getByRole('button', { name: 'ニブルが1個足りない' }).click();
  await expect(page.getByRole('button', { name: '連続送信', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('region', { name: '受信結果' })).toContainText('ニブルの数が足りません');
});

test('選択中のボタンは、マウスが載っていても文字を読める', async ({ page }) => {
  // 背景の透明度も含めて、文字とのコントラスト比を計算する
  const contrast = (el: Element) => {
    const parse = (c: string) => { const v = c.match(/[\d.]+/g)!.map(Number); return [v[0], v[1], v[2], v[3] ?? 1]; };
    const layers: number[][] = [];
    for (let e: Element | null = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); layers.push(c); if (c[3] === 1) break; }
    const back = layers.reverse().reduce((b, c) => [0, 1, 2].map((i) => c[i] * c[3] + b[i] * (1 - c[3])), [255, 255, 255]);
    const lum = (c: number[]) => { const [r, g, b] = c.map((x) => { const v = x / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
    const [x, y] = [lum(parse(getComputedStyle(el).color)), lum(back)].sort((m, n) => n - m);
    return { text: el.textContent, ratio: (x + 0.05) / (y + 0.05) };
  };
  for (const at of ['can/lab', 'sent/lab', 'lin/lesson', 'canfd/quiz']) {
    await open(page, at);
    const pressable = page.locator('main button[aria-pressed]');
    let checked = 0;
    for (let i = 0, n = await pressable.count(); i < n; i++) {
      await open(page, at);
      const button = pressable.nth(i);
      if (!(await button.isVisible()) || (await button.isDisabled())) continue;
      await button.click();
      const now = page.locator('button[aria-pressed="true"]:hover');
      // 押すと並びが変わり、マウスの下から外れるボタンもある
      const [found] = await now.evaluateAll((list, f) => list.map((el) => (0, eval)(`(${f})`)(el)), contrast.toString()) as { text: string; ratio: number }[];
      if (!found) continue;
      expect(found.ratio, `${at} ${found.text}`).toBeGreaterThan(4.5);
      checked++;
    }
    expect(checked, at).toBeGreaterThan(2);
  }
});

test('エラーデリミタの長さに、後ろの空き時間を含めた数を出さない', async ({ page }) => {
  for (const id of ['can', 'canfd']) {
    await open(page, `${id}/lab`);
    await page.getByRole('button', { name: 'スタッフエラー', exact: true }).click();
    await expect(page.locator('.checks li', { hasText: 'エラーデリミタを送る' })).toContainText('リセッシブ 8bit以上');
  }
});

test('枠どうしが重ならず、間が空いている', async ({ page }) => {
  for (const id of ['can', 'canfd']) {
    await open(page, `${id}/lab`);
    await page.getByTestId('sample-arb').click();
    const boxes = await page.locator('main .panel:visible, aside .panel:visible').evaluateAll((l) => l.map((e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.right, h: r.bottom, name: e.textContent!.slice(0, 12) }; }));
    expect(boxes.length).toBeGreaterThan(5);
    for (const a of boxes) for (const b of boxes) if (a !== b && a.y <= b.y && a.x < b.w && b.x < a.w) expect(b.y - a.h, `${id} ${a.name} / ${b.name}`).toBeGreaterThanOrEqual(6);
  }
});

test('不正な入力は説明が出て、直前の正しい波形が残り、再読み込みしても壊れない', async ({ page }) => {
  await open(page, 'sent/lab');
  const data = page.getByLabel('データ(ニブル、0〜15)');
  await data.fill('7 8');
  await expect(page.getByRole('region', { name: '受信結果' })).toContainText('7、8');
  for (const bad of ['', '16', '1 2 3 4 5 6 7', 'abc', '-1', '1.5']) {
    await data.fill(bad);
    await expect(data).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByRole('region', { name: '受信結果' })).toContainText('7、8');
  }
  // 全角の数字も読める
  await data.fill('３　４');
  await expect(page.getByRole('region', { name: '受信結果' })).toContainText('3、4');
  await page.reload();
  await expect(data).toHaveValue('3 4');
});

test('記録の書き出しと読み込み。壊れたファイルでは、いまの記録が変わらない', async ({ page }) => {
  await open(page, 'sent/lab');
  await page.getByLabel('データ(ニブル、0〜15)').fill('9 9 9');
  await page.getByRole('button', { name: 'メニュー' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '記録をファイルに保存' }).click()]);
  const file = await download.path();
  await page.getByLabel('データ(ニブル、0〜15)').fill('1');
  await page.getByLabel('記録のファイルを開く').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"a":1}') });
  await expect(page.getByRole('alert')).toContainText('読み込めません');
  await expect(page.getByLabel('データ(ニブル、0〜15)')).toHaveValue('1');
  await page.getByLabel('記録のファイルを開く').setInputFiles({ name: 'y.json', mimeType: 'application/json', buffer: readFileSync(file) });
  await expect(page.getByLabel('データ(ニブル、0〜15)')).toHaveValue('9 9 9');
});

test('比較表と用語集を見られ、用語を探せる', async ({ page }) => {
  await open(page, 'sent/reference');
  await expect(page.getByRole('region', { name: '4方式の比較' }).getByRole('row')).toHaveCount(json('comparison.json').length + 1);
  const terms = page.getByRole('region', { name: '用語集' });
  await terms.getByRole('searchbox').fill('nibble');
  await expect(terms.locator('dt').filter({ hasText: /^ニブル/ })).toBeVisible();
  await terms.getByRole('searchbox').fill('該当なしの言葉');
  await expect(terms.getByText('見つかりませんでした')).toBeVisible();
});

test('使い方を開いて閉じられる', async ({ page }) => {
  await open(page, 'sent/lab');
  await page.getByRole('button', { name: '使い方' }).click();
  await expect(page.getByRole('dialog')).toContainText('判定不可');
  await page.getByRole('dialog').getByRole('button', { name: '閉じる' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('PC幅では波形の右に受信結果が並び、スマホ幅では波形、受信結果、異常、入力、準拠チェックの順に並ぶ', async ({ page }, info) => {
  await open(page, 'sent/lab');
  if (info.project.name === 'pc') {
    const [bench, result] = await page.evaluate(() => ['.bench', '.result'].map((s) => document.querySelector(s)!.getBoundingClientRect().toJSON()));
    expect(result.left).toBeGreaterThanOrEqual(bench.right);
    expect(Math.abs(result.top - bench.top)).toBeLessThan(4);
    return;
  }
  const tops = await page.evaluate(() => ['.samples', '.bench', '.result', '.faults', '.form', '.checks'].map((s) => document.querySelector(s)!.getBoundingClientRect().top));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
});

test('2つのタブで開いても、片方の記録がもう片方で消えない', async ({ page, context }) => {
  await open(page, 'sent/lesson');
  const other = await context.newPage();
  await open(other, 'lin/lab');
  await expect(other.getByTestId('verdict')).toBeVisible();
  await page.getByRole('button', { name: '読み終えて次へ' }).click();
  await open(page, 'sent/lab');
  await page.getByLabel('データ(ニブル、0〜15)').fill('4 4 4');
  await page.locator('.checks li button').first().click();
  await page.locator('.checks li.open').getByRole('checkbox').check();
  await other.getByLabel('ID(00〜3F)').fill('2');
  await other.close();
  await page.reload();
  await expect(page.getByLabel('データ(ニブル、0〜15)')).toHaveValue('4 4 4');
  await page.locator('.checks li button').first().click();
  await expect(page.locator('.checks li.open').getByRole('checkbox')).toBeChecked();
  await open(page, 'sent/lesson');
  await expect(page.getByText(/読み終えた数 1 /)).toBeVisible();
  await open(page, 'lin/lab');
  await expect(page.getByLabel('ID(00〜3F)')).toHaveValue('2');
});

test('形の壊れた記録は読み込まず、いまの記録を残す', async ({ page }) => {
  await open(page, 'sent/lab');
  await page.getByLabel('データ(ニブル、0〜15)').fill('9 9 9');
  await page.getByLabel('記録のファイルを開く').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"vehicle-network-sim","version":1,"configs":"x","lessons":[],"quizzes":[],"originals":{}}') });
  await expect(page.getByRole('alert')).toContainText('読み込めません');
  await expect(page.getByLabel('データ(ニブル、0〜15)')).toHaveValue('9 9 9');
});

test('CAN FD: CANのフレームを送る設定にすると、CAN FDだけの異常は選べなくなり、起きていない異常の説明も出ない', async ({ page }) => {
  await open(page, 'canfd/lab');
  await page.getByLabel('データ(16進数)').fill('11 22');
  const faults = page.getByRole('region', { name: '異常を起こす' });
  await faults.getByRole('button', { name: 'Stuff Countの誤り' }).click();
  await expect(page.getByTestId('verdict')).toHaveText('エラー');
  await page.getByLabel('CAN FDで送る(FDF = 1)').uncheck();
  await expect(page.getByTestId('verdict')).toHaveText('OK');
  await expect(faults.getByRole('button', { name: 'Stuff Countの誤り' })).toHaveCount(0);
  await expect(faults.locator('.fault')).toHaveCount(0);
});

test('SENT: ポーズが長くなりすぎる組み合わせは、理由を出して受け付けない', async ({ page }) => {
  await open(page, 'sent/lab');
  await page.getByLabel('データ(ニブル、0〜15)').fill('9');
  await page.getByLabel('ポーズ', { exact: true }).selectOption('frame');
  await page.getByLabel('フレーム全体').fill('922');
  await expect(page.getByRole('region', { name: '送信データ' }).getByRole('alert')).toContainText('768');
  await expect(page.locator('.checks [data-verdict="不適合"]')).toHaveCount(0);
});
