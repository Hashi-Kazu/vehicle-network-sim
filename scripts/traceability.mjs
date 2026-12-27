// 要件とテストの対応表を docs/traceability.md に書き出す。
// テストの名前にある [SENT-01] のような印を数えるだけなので、テストの中身までは保証しない。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

const STATUS = { public: '公開資料で確認', single: '資料1件のみ', none: '未確認' };
const BASIS = { standard: '規格', product: '製品ごと', simplified: '学習用' };
const found = new Map();
for (const dir of ['tests', 'e2e'])
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.ts')))
    for (const m of readFileSync(`${dir}/${file}`, 'utf8').matchAll(/\b(?:test|it|describe)(?:\.each\([\s\S]*?\))?\(\s*[`'"]((?:\[[A-Z]+-\d+\])+)/g))
      for (const [, id] of m[1].matchAll(/\[([A-Z]+-\d+)\]/g)) found.set(id, new Set([...(found.get(id) ?? []), `${dir}/${file}`]));

const out = ['# 要件とテストの対応表', '', '`npm run trace` で作り直します。テストの名前に付けた要件IDを集めたものです。', ''];
const missing = [];
for (const name of ['sent', 'lin', 'can', 'canfd']) {
  const list = JSON.parse(readFileSync(`src/data/requirements/${name}.json`, 'utf8'));
  if (!list.length) continue;
  out.push(`## ${list[0].id.split('-')[0]}`, '', '| ID | 対象 | 要件 | 種類 | 確認状態 | テスト |', '|---|---|---|---|---|---|');
  for (const r of list) {
    const tests = [...(found.get(r.id) ?? [])];
    if (!tests.length) missing.push(r);
    out.push(`| ${r.id} | ${r.side === 'tx' ? '送信側' : '受信側'} | ${r.text} | ${BASIS[r.basis]} | ${STATUS[r.status]} | ${tests.join('、') || '**なし**'} |`);
  }
  out.push('');
}
out.push('## テストのない要件', '', ...(missing.length ? missing.map((r) => `- ${r.id}: ${r.text}`) : ['ありません。']), '');
const text = out.join('\n');
if (process.argv.includes('--check')) {
  if (readFileSync('docs/traceability.md', 'utf8').replace(/\r/g, '') !== text) {
    console.error('docs/traceability.md が古くなっています。npm run trace で作り直してください。');
    process.exit(1);
  }
} else writeFileSync('docs/traceability.md', text);
console.log(`テストのない要件: ${missing.map((r) => r.id).join(', ') || 'なし'}`);
