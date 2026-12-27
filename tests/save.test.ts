import { expect, test } from 'vitest';
import { EMPTY, intact, parse, serialize, type Saved } from '../src/core/save';
import { sent } from '../src/protocols/sent';

const full: Saved = { configs: { sent: { ...sent.defaults, data: [1, 2], tickUs: 5.5 } }, lessons: ['sent-1'], quizzes: ['sent-r1'], originals: { 'SENT-03': '2026-12-27' } };

test('書き出したものを読み込むと、元に戻る', () => {
  expect(parse(serialize(full))).toEqual(full);
  expect(parse(serialize(EMPTY))).toEqual(EMPTY);
});
test('壊れたデータと、ほかのアプリのデータは読み込まない', () => {
  for (const t of ['', '{', 'null', '[]', '{"app":"breadboard-sim","version":1}', '{"app":"vehicle-network-sim","version":9}']) expect(parse(t)).toBeNull();
});
test('範囲の外の値と、知らない項目は捨てる', () => {
  const s = parse(JSON.stringify({ app: 'vehicle-network-sim', version: 1, configs: { sent: { data: [99], tickUs: 'x', tickError: 1000, evil: 1 }, other: {} }, lessons: [1, 'a', 'a'], quizzes: 'x', originals: { 'SENT-01': '昨日', 'NO-1': '2026-01-01', 'SENT-02': '2026-01-01' } }))!;
  expect(s.configs).toEqual({ sent: sent.defaults });
  expect(s.lessons).toEqual(['a']);
  expect(s.quizzes).toEqual([]);
  expect(s.originals).toEqual({ 'SENT-02': '2026-01-01' });
});
test('形の壊れた記録は、ファイルから読み込まない(一部だけ消えるのを防ぐ)', () => {
  const file = JSON.parse(serialize(full));
  expect(intact(JSON.stringify(file))).toBe(true);
  for (const patch of [{ configs: 'x' }, { lessons: 5 }, { quizzes: null }, { originals: [1] }]) expect(intact(JSON.stringify({ ...file, ...patch })), JSON.stringify(patch)).toBe(false);
});
