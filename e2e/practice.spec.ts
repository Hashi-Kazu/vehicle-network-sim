import { expect, test as base, type Page } from '@playwright/test';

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
const step = (page: Page, name: string) => page.getByRole('navigation', { name: 'テスト体験の手順' }).getByRole('button', { name }).click();
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** テストを1件作る。rows は [種類, 値, 回数] */
async function design(page: Page, title: string, rows: [string, number, number][], temp: string, state: string, tick = '0') {
  await button(page, 'テストを足す').click();
  await page.getByLabel('テストの名前').fill(title);
  for (let i = 0; i < rows.length; i++) {
    if (i) await button(page, '続けて送る信号を足す').click();
    const row = page.getByRole('group', { name: `${i + 1}行目`, exact: true });
    await row.getByLabel('フレームの種類').selectOption({ label: rows[i][0] });
    await row.getByLabel('値').fill(String(rows[i][1]));
    await row.getByLabel('回数').fill(String(rows[i][2]));
  }
  await page.getByLabel('tickのずれ').fill(tick);
  await page.getByLabel('温度').fill(temp);
  await page.getByLabel('状態', { exact: true }).selectOption({ label: state });
}
async function execute(page: Page, id: number, actual: string, verdict: string) {
  await page.getByRole('group', { name: 'テストの一覧' }).getByRole('button', { name: new RegExp(`^T${id} `) }).click();
  await button(page, '実行する').click();
  await expect(page.getByTestId('outcome')).toContainText(`実際の結果${actual}`);
  await button(page, verdict).click();
}

test('設計、実行、判定、報告、答え合わせまで進める。記録は再読み込みしても残る', async ({ page }) => {
  await page.goto('./#sent/practice');
  await expect(page.getByRole('heading', { name: '仕事の流れ' })).toBeVisible();
  await fits(page);
  await button(page, '次へ: 仕様を読む').click();
  await expect(page.getByText('S4 故障にする条件')).toBeVisible();
  await button(page, '次へ: テストを設計する').click();
  await design(page, '異常3回で故障', [['正常', 650, 1], ['CRC不一致', 1000, 3]], '90', '故障');
  await design(page, '上限ちょうど', [['正常', 1900, 1]], '150', '正常');
  await design(page, '期待結果の誤り', [['正常', 100, 1]], '-20', '正常');
  await fits(page);
  await button(page, '次へ: 実行して判定する').click();
  await execute(page, 1, '25.0℃、正常', '合格');
  await execute(page, 2, '25.0℃、正常', '不合格');
  await expect(page.getByTestId('wave')).toBeVisible();
  await button(page, '4番目のフレームの波形を見る').click();
  await expect(page.getByText('オシロスコープ(4番目のフレーム)')).toBeVisible();
  await fits(page);
  await execute(page, 3, '90.0℃、正常', '不合格');
  await execute(page, 4, '-30.0℃、正常', '不合格');
  await button(page, '次へ: 不具合を報告する').click();
  const report = page.getByRole('region', { name: 'T2 の報告' });
  await report.getByLabel('要約').fill('異常が3回続いても故障にならない');
  await report.getByLabel('根拠の仕様').selectOption('S4');
  await page.getByRole('region', { name: 'T3 の報告' }).getByLabel('根拠の仕様').selectOption('S6');
  await fits(page);

  await page.reload();
  await step(page, '不具合を報告する');
  await expect(page.getByLabel('要約').first()).toHaveValue('異常が3回続いても故障にならない');
  await step(page, '振り返る');
  await expect(page.getByText('見つけた', { exact: true })).toHaveCount(0);
  await button(page, '答え合わせをする').click();
  const answer = page.getByRole('region', { name: '不具合の答え' });
  await expect(answer).toContainText('2件のうち、2件を見つけました');
  await expect(answer).toContainText('T3の報告は、根拠の仕様が違います');
  await expect(answer).not.toContainText('T2の報告は');
  const each = page.getByRole('region', { name: 'テストごとの答え' });
  await expect(each.getByText(/T4 .*仕様と違う/)).toBeVisible();
  await each.getByText(/T4 /).click();
  await expect(each).toContainText('あなたの期待結果は-20.0℃、正常ですが、仕様では-30.0℃、正常です');
  await button(page, 'すべてのテストをやり直す').click();
  await expect(page.getByRole('region', { name: '再テスト' }).getByText('合格', { exact: true })).toHaveCount(3);
});

test('見逃しと、合否の付け間違いが分かる。不具合の無い版もある', async ({ page }) => {
  await page.goto('./#sent/practice');
  await step(page, '実行して判定する');
  await execute(page, 1, '25.0℃、正常', '不合格');
  await step(page, '振り返る');
  await button(page, '答え合わせをする').click();
  await expect(page.getByRole('region', { name: '不具合の答え' })).toContainText('2件のうち、0件を見つけました');
  await expect(page.getByRole('region', { name: 'テストごとの答え' })).toContainText('合否 違う');
  await expect(page.getByRole('region', { name: 'テストの抜け' }).getByText('○', { exact: true })).toHaveCount(0);
  await page.getByLabel('テスト対象').selectOption({ label: 'ECU 試作4' });
  await expect(page.getByText('判定したテストがまだありません')).toBeVisible();
  await step(page, '実行して判定する');
  await execute(page, 1, '25.0℃、正常', '合格');
  await step(page, '振り返る');
  await button(page, '答え合わせをする').click();
  await expect(page.getByText('この版に、不具合はありません')).toBeVisible();
});

test('期待結果が空なら実行できない。不正な値は受け付けず、変えると結果が消える', async ({ page }) => {
  await page.goto('./#sent/practice');
  await step(page, 'テストを設計する');
  await button(page, 'テストを足す').click();
  await step(page, '実行して判定する');
  await page.getByRole('button', { name: /^T2 / }).click();
  await expect(page.getByText('期待結果の温度が空です')).toBeVisible();
  await expect(button(page, '実行する')).toHaveCount(0);
  await button(page, '設計に戻る').click();
  for (const [label, bad, good] of [['値', '4096', '4095'], ['回数', '11', '10'], ['tickのずれ', '30.5', '-30'], ['温度', 'abc', '９０']]) {
    const box = page.getByLabel(label, { exact: true });
    await box.fill(bad);
    await expect(box).toHaveAttribute('aria-invalid', 'true');
    await fits(page);
    await box.fill(good);
    await expect(box).toHaveAttribute('aria-invalid', 'false');
  }
  await step(page, '実行して判定する');
  await button(page, '実行する').click();
  await button(page, '不合格').click();
  await step(page, 'テストを設計する');
  await page.getByLabel('テストの名前').fill('名前だけ変える');
  await step(page, '実行して判定する');
  await expect(page.getByTestId('outcome')).toBeVisible();
  await step(page, 'テストを設計する');
  await page.getByLabel('回数').fill('2');
  await step(page, '実行して判定する');
  await expect(button(page, '実行する')).toBeVisible();
});

test('CAN: 送らない周期、カウンター、途絶のテストを作り、不具合を見つける。SENTの記録とは混ざらない', async ({ page }) => {
  await page.goto('./#sent/practice');
  await step(page, 'テストを設計する');
  await page.getByLabel('テストの名前').fill('SENTのテスト');
  await page.getByRole('group', { name: '通信方式' }).getByRole('button', { name: 'CAN', exact: true }).click();
  await expect(page.getByText('車速を表示するメーターECU')).toBeVisible();
  await fits(page);
  await step(page, '仕様を読む');
  await expect(page.getByText('C5 途絶')).toBeVisible();
  await step(page, 'テストを設計する');
  await expect(page.getByLabel('テストの名前')).toHaveValue('通常の速度を受け取る');
  await expect(page.getByLabel('tickのずれ')).toHaveCount(0);
  await button(page, 'テストを足す').click();
  await page.getByLabel('テストの名前').fill('約500ms届かない');
  await button(page, '続けて送る信号を足す').click();
  const row = page.getByRole('group', { name: '2行目', exact: true });
  await row.getByLabel('フレームの種類').selectOption({ label: '送らない' });
  await expect(row.getByLabel('値')).toHaveCount(0);
  await row.getByLabel('回数').fill('4');
  await page.getByLabel('速度').fill('0');
  await page.getByLabel('状態', { exact: true }).selectOption({ label: '途絶' });
  await fits(page);
  await step(page, '実行して判定する');
  await execute(page, 1, '60.00km/h、正常', '合格');
  await execute(page, 2, '60.00km/h、正常', '不合格');
  await expect(page.getByText('何も送らない周期を4回はさむ')).toBeVisible();
  await expect(page.getByTestId('wave')).toBeVisible();
  await button(page, '5番目の周期の波形を見る').click();
  await expect(page.getByText('オシロスコープ(5番目の周期)')).toBeVisible();
  await fits(page);
  await step(page, '不具合を報告する');
  await page.getByLabel('根拠の仕様').selectOption('C5');
  await page.reload();
  await step(page, '振り返る');
  await button(page, '答え合わせをする').click();
  const answer = page.getByRole('region', { name: '不具合の答え' });
  await expect(answer).toContainText('2件のうち、1件を見つけました');
  await expect(answer).not.toContainText('根拠の仕様が違います');
  await page.getByText(/^T2 約500ms/).click();
  await expect(page.getByText(/450msを超えたので、途絶にする/)).toBeVisible();
  await page.getByRole('group', { name: '通信方式' }).getByRole('button', { name: 'SENT', exact: true }).click();
  await step(page, 'テストを設計する');
  await expect(page.getByLabel('テストの名前')).toHaveValue('SENTのテスト');
});

test('LIN: 応答なし、方式の違い、速さのずれのテストを作り、不具合を見つける', async ({ page }) => {
  await page.goto('./#lin/practice');
  await expect(page.getByText('窓の位置を管理するボディECU')).toBeVisible();
  await fits(page);
  await step(page, '仕様を読む');
  await expect(page.getByText('L5 通信異常にする条件')).toBeVisible();
  await step(page, 'テストを設計する');
  await button(page, 'テストを足す').click();
  await page.getByLabel('テストの名前').fill('Classicの応答');
  await button(page, '続けて送る信号を足す').click();
  const row = page.getByRole('group', { name: '2行目', exact: true });
  await row.getByLabel('フレームの種類').selectOption({ label: '応答なし' });
  await expect(row.getByLabel('値')).toHaveCount(0);
  await row.getByLabel('フレームの種類').selectOption({ label: 'Classicで計算' });
  await row.getByLabel('値').fill('40');
  const drift = page.getByLabel('応答の速さのずれ');
  await drift.fill('2.5');
  await expect(drift).toHaveAttribute('aria-invalid', 'true');
  await drift.fill('-2');
  await page.getByLabel('位置').fill('50');
  await fits(page);
  await step(page, '実行して判定する');
  await execute(page, 1, '50.0%、正常', '合格');
  await execute(page, 2, '20.0%、正常', '不合格');
  await expect(page.getByText('応答の速さを、マスターから-2%ずらす')).toBeVisible();
  await button(page, '2番目の周期の波形を見る').click();
  await expect(page.getByTestId('wave')).toBeVisible();
  await fits(page);
  await step(page, '不具合を報告する');
  await page.getByLabel('根拠の仕様').selectOption('L4');
  await page.reload();
  await step(page, '振り返る');
  await button(page, '答え合わせをする').click();
  await expect(page.getByRole('region', { name: '不具合の答え' })).toContainText('2件のうち、1件を見つけました');
  await expect(page.getByRole('region', { name: 'テストの抜け' }).getByText('○', { exact: true })).not.toHaveCount(0);
});

test('CAN FD: 形の違うメッセージのテストを作り、不具合を見つける', async ({ page }) => {
  await page.goto('./#canfd/practice');
  await expect(page.getByText('前の車との距離を受け取る運転支援ECU')).toBeVisible();
  await fits(page);
  await step(page, '仕様を読む');
  await expect(page.getByText('F3 データの長さ')).toBeVisible();
  await step(page, 'テストを設計する');
  await button(page, 'テストを足す').click();
  await page.getByLabel('テストの名前').fill('32byteのメッセージ');
  await button(page, '続けて送る信号を足す').click();
  const row = page.getByRole('group', { name: '2行目', exact: true });
  await row.getByLabel('フレームの種類').selectOption({ label: '32byteある' });
  await row.getByLabel('値').fill('800');
  await page.getByLabel('距離').fill('80');
  await fits(page);
  await step(page, '実行して判定する');
  await execute(page, 1, '50.0m、正常', '合格');
  await execute(page, 2, '50.0m、正常', '不合格');
  await button(page, '2番目の周期の波形を見る').click();
  await expect(page.getByTestId('wave')).toBeVisible();
  await fits(page);
  await step(page, '不具合を報告する');
  await page.getByLabel('根拠の仕様').selectOption('F3');
  await page.reload();
  await step(page, '振り返る');
  await button(page, '答え合わせをする').click();
  await expect(page.getByRole('region', { name: '不具合の答え' })).toContainText('2件のうち、1件を見つけました');
  await fits(page);
});

test('どの方式にも、テスト体験がある', async ({ page }) => {
  for (const [id, text] of [['sent', '冷却水の温度'], ['lin', '窓の位置'], ['can', '車速'], ['canfd', '前の車との距離']]) {
    await page.goto(`./#${id}/practice`);
    await expect(page.getByRole('main').getByText(text).first()).toBeVisible();
  }
});
