import { expect, test } from '@playwright/test';

test('トップ画面が、名前と注意書き付きで開く', async ({ page }) => {
  await page.goto('./');
  await expect(page).toHaveTitle('車載ネットワーク学習シミュレーター');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('車載ネットワーク');
  await expect(page.getByText('学習用ツールであり、規格への適合を証明するものではありません').first()).toBeVisible();
});
