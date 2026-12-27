import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

const NAME = '車載ネットワーク学習シミュレーター';

test('表示名が、ページ・共有用の見出し・READMEでそろっている', () => {
  const html = readFileSync('index.html', 'utf8');
  expect(html).toContain(`<title>${NAME}</title>`);
  expect(html).toContain(`property="og:title" content="${NAME}"`);
  expect(readFileSync('README.md', 'utf8').split('\n')[0]).toBe(`# ${NAME}`);
  expect(JSON.parse(readFileSync('package.json', 'utf8')).name).toBe('vehicle-network-sim');
});
