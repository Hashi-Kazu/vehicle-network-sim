import { describe, expect, test } from 'vitest';
import data from '../src/data/practice-sent.json';
import { parse, serialize, EMPTY } from '../src/core/save';
import * as bench from '../src/practice/bench';
import type { Row, Stimulus } from '../src/practice/bench';
import { editCase, nextId, practiceOf as readPractice, removeCase, startOf, type Practice } from '../src/practice/record';
import { SENT_BENCH as B, SPEC } from '../src/practice/sent';

type BugId = keyof typeof data.bugs;
const BUG_IDS = Object.keys(data.bugs) as BugId[];
const { builds: BUILDS, kinds: KINDS, first: FIRST, send } = B;
const START = startOf(B);
const final = (s: Stimulus, bugs: string[]) => bench.final(B, s, bugs);
const run = (s: Stimulus, bugs: string[]) => bench.run(B, s, bugs);
const kills = (s: Stimulus) => bench.kills(B, s);
const practiceOf = (x: unknown) => readPractice(x, B);

const ok = (count: number, value = 650): Row => ({ kind: 'ok', count, value });
const ng = (count: number, value = 1000, kind: Row['kind'] = 'crc'): Row => ({ kind, count, value });
const S = (rows: Row[], tick = 0): Stimulus => ({ rows, tick });
const out = (s: Stimulus, bugs: string[] = []) => { const { temp, state } = final(s, bugs); return [Number(temp.toFixed(2)), state]; };

describe('仕様どおりのECU(期待値は、画面の仕様の文章から手で求めた)', () => {
  test.each([
    ['S2 25.0℃', S([ok(1)]), 25, 'ok'],
    ['S2 最小', S([ok(1, 0)]), -40, 'ok'],
    ['S2 上限のすぐ内側', S([ok(1), ok(1, 1899)]), 149.9, 'ok'],
    ['S2 上限ちょうど', S([ok(1), ok(1, 1900)]), 150, 'ok'],
    ['S2 上限のすぐ外は使わない', S([ok(1), ok(1, 1901)]), 25, 'ok'],
    ['S2 上限の外が3回続くと故障', S([ok(1), ok(3, 1901)]), 90, 'fault'],
    ['S4 異常2回', S([ok(1), ng(2)]), 25, 'ok'],
    ['S4 異常3回', S([ok(1), ng(3)]), 90, 'fault'],
    ['S4 続いていない異常', S([ok(1), ng(2), ok(1), ng(2)]), 25, 'ok'],
    ['S4 違う種類の異常でも続けて数える', S([ok(1), ng(1), ng(1, 1000, 'nibble-range'), ng(1, 1000, 'nibble-missing')]), 90, 'fault'],
    ['S5 正常4回', S([ok(1), ng(3), ok(4, 700)]), 90, 'fault'],
    ['S5 正常5回', S([ok(1), ng(3), ok(4, 700), ok(1, 800)]), 40, 'ok'],
    ['S5 途中の異常で数え直す', S([ng(3), ok(4), ng(1), ok(4)]), 90, 'fault'],
    ['S5 復帰の後は、また3回で故障', S([ng(3), ok(5), ng(2)]), 25, 'ok'],
    ['S6 +25%', S([ok(2)], 25), 25, 'ok'],
    ['S6 -25%', S([ok(2)], -25), 25, 'ok'],
    ['S6 +25.5%', S([ok(2)], 25.5), 90, 'ok'],
    ['S6 -25.5%', S([ok(2)], -25.5), 90, 'ok'],
    ['S6 範囲の外が3回', S([ok(3)], 30), 90, 'fault'],
    ['S7 はじめから異常', S([ng(2)]), 90, 'ok'],
  ] as const)('%s', (_, s, temp, state) => expect(out(s)).toEqual([temp, state]));

  test.each(KINDS.filter(([k]) => k !== 'ok').map(([k]) => k))('S3 %s: 値を使わず、次の正常なフレームから戻る', (kind) => {
    expect(run(S([ok(1), ng(1, 1000, kind), ok(1, 700)]), []).map((l) => l.temp)).toEqual([25, 25, 30]);
  });

  test('どの値、どのずれでも、フレームを読み違えない', () => {
    for (const tick of [-25, -20, 0, 12.5, 25]) {
      for (let v = 0; v <= 1900; v += 37) {
        const logs = run(S([ok(1, v), ng(1, (v * 7) % 1900), ng(1, v, 'nibble-range'), ok(1, v), ng(1, v, 'nibble-missing'), ok(1, 1900 - v)], tick), []);
        expect(logs.map((l) => Number(l.temp.toFixed(1))), `${v} ${tick}`).toEqual([v, v, v, v, v, 1900 - v].map((x) => Number((x / 10 - 40).toFixed(1))));
      }
    }
  });
  test('1フレームは300 tick(900us)', () => {
    for (const f of send(S([ok(2, 0), ok(2, 1900), ng(1)]))) expect(f.end - f.start).toBeCloseTo(900, 6);
  });
});

describe('不具合', () => {
  /** 画面の「見つけ方」に書いた手順 */
  const HOW: Record<BugId, Stimulus> = {
    'convert-minus': S([ok(1, 100)]), 'max-early': S([ok(1, 1900)]), 'max-late': S([ok(1), ok(1, 1901)]), 'use-bad': S([ok(1), ng(1)]),
    'confirm-early': S([ok(1), ng(2)]), 'confirm-late': S([ok(1), ng(3)]), 'keep-count': S([ng(2), ok(1), ng(2)]),
    'recover-early': S([ng(3), ok(4)]), 'recover-late': S([ng(3), ok(5)]), 'sync-narrow': S([ok(1)], 25), 'sync-wide': S([ok(1)], 25.5),
  };
  test.each(BUG_IDS)('%s は、教材の見つけ方で見つかる', (id) => {
    expect(kills(HOW[id])).toContain(id);
    expect(data.specs.map((s) => s.id)).toContain(data.bugs[id].spec);
  });
  test('マイナス側のずれでも見つかる', () => {
    expect(kills(S([ok(1)], -25))).toContain('sync-narrow');
    expect(kills(S([ok(1)], -25.5))).toContain('sync-wide');
  });
  test('通常の値を1回送るだけでは、どれも見つからない', () => expect(kills(FIRST)).toEqual([]));
  test('同じ値のCRC不一致では、値を使ってしまう不具合に気付けない', () => {
    expect(kills(S([ok(1, 650), ng(1, 650)]))).not.toContain('use-bad');
  });
  test('どの版の不具合も、ほかの不具合に隠れずに、教材の見つけ方で見つかる', () => {
    for (const b of BUILDS) for (const id of b.bugs as BugId[]) expect(out(HOW[id], b.bugs), `${b.name} ${id}`).not.toEqual(out(HOW[id]));
    expect(BUILDS.some((b) => !b.bugs.length)).toBe(true);
  });
  test('仕様の文章の数字が、ECUの数字と合う', () => {
    const text = (id: string) => data.specs.find((s) => s.id === id)!.text;
    expect(text('S2')).toContain(`0〜${SPEC.max}`);
    expect(text('S4')).toContain(`${SPEC.confirm}回続いたら`);
    expect(text('S5')).toContain(`${SPEC.recover}回続いたら`);
    expect(text('S6')).toContain(`±${SPEC.sync}%以内`);
  });
});

describe('記録', () => {
  const p: Practice = { build: 'b', cases: [FIRST, { ...FIRST, id: 2, temp: null }], results: { b: { 1: { verdict: 'fail', spec: 'S2', summary: '違う' } } } };
  test('書き出して読み込むと、同じ記録に戻る', () => expect(parse(serialize({ ...EMPTY, practice: p }))).toEqual({ ...EMPTY, practice: p }));
  test('テスト体験の無い以前の記録も、そのまま読める', () => {
    const old = '{"app":"vehicle-network-sim","version":1,"configs":{},"lessons":["sent-1"],"quizzes":["q"],"originals":{"SENT-01":"2026-12-27"}}';
    expect(parse(old)).toEqual({ configs: {}, lessons: ['sent-1'], quizzes: ['q'], originals: { 'SENT-01': '2026-12-27' } });
  });
  test('壊れた項目だけを捨てる', () => {
    const bad = { build: 'zz', cases: [FIRST, null, FIRST, { ...FIRST, id: 3, rows: [{ kind: 'x', count: 1, value: 1 }] }, { ...FIRST, id: 4, tick: 99 }, { ...FIRST, id: 5, rows: [ok(11)] }], results: { a: { 1: { verdict: 'maybe' }, 9: { verdict: 'pass' } } } };
    expect(practiceOf(bad)).toEqual({ build: 'a', cases: [FIRST], results: { a: { 1: { verdict: null, spec: '', summary: '' } } } });
    for (const x of [undefined, null, 1, 'x', [], {}]) expect(practiceOf(x)).toBeNull();
  });
  test('中身を変えると結果は消え、名前だけなら残る', () => {
    expect(editCase(p, { ...FIRST, title: '別名' }).results.b[1]).toBeDefined();
    expect(editCase(p, { ...FIRST, temp: 26 }).results.b[1]).toBeUndefined();
    expect(removeCase(p, 1)).toEqual({ build: 'b', cases: [p.cases[1]], results: { b: {} } });
    expect(nextId(p)).toBe(3);
    expect(practiceOf(START)).toEqual(START);
  });
});
