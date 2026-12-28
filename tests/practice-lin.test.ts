import { describe, expect, test } from 'vitest';
import data from '../src/data/practice-lin.json';
import { EMPTY, parse, serialize } from '../src/core/save';
import { final, kills, run, type Row, type Stimulus } from '../src/practice/bench';
import { LIN_BENCH as B, LIN_SPEC } from '../src/practice/lin';
import { practiceOf, startOf } from '../src/practice/record';
import { lin } from '../src/protocols/lin';

type BugId = keyof typeof data.bugs;
const r = (kind: string, count = 1, value = 40): Row => ({ kind, count, value });
const ok = (count = 1, value = 100) => r('ok', count, value);
const ng = (count: number) => r('checksum', count);
const S = (...rows: Row[]): Stimulus => ({ rows, tick: 0 });
const at = (tick: number, ...rows: Row[]): Stimulus => ({ rows, tick });
const out = (s: Stimulus, bugs: string[] = []) => { const { temp, state } = final(B, s, bugs); return [temp, state]; };
const BAD = ['none', 'short', 'checksum', 'classic', 'framing'];

describe('仕様どおりのボディECU(期待値は、画面の仕様の文章から手で求めた)', () => {
  test.each([
    ['L2 50%', S(ok()), 50, 'ok'],
    ['L2 全閉', S(ok(1, 0)), 0, 'ok'],
    ['L2 いちばん小さい刻み', S(ok(1, 1)), 0.5, 'ok'],
    ['L2 上限のすぐ内側', S(ok(), ok(1, 199)), 99.5, 'ok'],
    ['L2 上限ちょうど', S(ok(), ok(1, 200)), 100, 'ok'],
    ['L2 上限のすぐ外は使わない', S(ok(), ok(1, 201)), 50, 'ok'],
    ['L2 254も使わない', S(ok(), ok(1, 254)), 50, 'ok'],
    ['L2 範囲の外が4回', S(ok(), ok(4, 201)), 100, 'fault'],
    ['L3 255は前の位置のまま', S(ok(), ok(1, 255)), 50, 'ok'],
    ['L3 255が続いても正常', S(ok(), ok(10, 255)), 50, 'ok'],
    ['L3 255で回数を0に戻す', S(ok(), ng(3), ok(1, 255), ng(3)), 50, 'ok'],
    ['L5 3回', S(ok(), ng(3)), 50, 'ok'],
    ['L5 4回', S(ok(), ng(4)), 100, 'fault'],
    ['L5 続いていない', S(ng(3), ok(), ng(3)), 50, 'ok'],
    ['L5 種類が違っても続けて数える', S(ok(), ...BAD.slice(0, 4).map((k) => r(k))), 100, 'fault'],
    ['L6 1回', S(ng(4), ok()), 100, 'fault'],
    ['L6 2回', S(ng(4), ok(), ok(1, 60)), 30, 'ok'],
    ['L6 続いていない', S(ng(4), ok(), ng(1), ok()), 100, 'fault'],
    ['L6 復帰の後は、また4回で異常', S(ng(4), ok(2), ng(3)), 50, 'ok'],
    ['L6 2回目が255なら、位置は100%のまま', S(ng(4), ok(), ok(1, 255)), 100, 'ok'],
    ['L7 +2%', at(2, ok()), 50, 'ok'],
    ['L7 -2%', at(-2, ok()), 50, 'ok'],
    ['L8 はじめから応答なし', S(r('none', 3)), 100, 'ok'],
  ] as const)('%s', (_, s, temp, state) => expect(out(s)).toEqual([temp, state]));

  test.each(BAD)('L4 %s: 値を使わず、4回続くと通信異常になる', (kind) => {
    expect(run(B, S(ok(), r(kind, 4)), []).map((l) => [l.temp, l.state])).toEqual([[50, 'ok'], [50, 'ok'], [50, 'ok'], [50, 'ok'], [100, 'fault']]);
  });
  test('どの値も、どの速さのずれでも、波形から正しく読む', () => {
    for (const tick of [-2, -0.5, 0, 1, 2]) for (let v = 0; v <= 200; v++) expect(out(at(tick, ok(1, v))), `${v} ${tick}`).toEqual([v / 2, 'ok']);
  });
  test('送る信号は、選んだとおりの波形になっている', () => {
    const codes = ['ok', ...BAD].map((k) => (lin.receive(B.send(S(r(k)))[0].signal, { rxBaud: 19200, rxLength: 2, rxModel: 'enhanced' }).frames[0].issues[0]?.code ?? 'ok'));
    expect(codes).toEqual(['ok', 'no-response', 'incomplete', 'checksum', 'checksum', 'framing']);
    // Classicで読めば、正しい応答
    expect(lin.receive(B.send(S(r('classic')))[0].signal, { rxBaud: 19200, rxLength: 2, rxModel: 'classic' }).frames[0].summary).toBe('ID 0x23、データ 28 00');
    expect(lin.receive(B.send(S(r('classic')))[0].signal, { rxBaud: 19200, rxLength: 2, rxModel: 'classic' }).frames[0].ok).toBe(true);
  });
});

describe('不具合', () => {
  /** 画面の「見つけ方」に書いた手順 */
  const HOW: Record<BugId, Stimulus> = {
    'max-early': S(ok(), ok(1, 200)), 'max-late': S(ok(), ok(1, 201)), 'novalue-used': S(ok(), ok(1, 255)), 'novalue-failed': S(ok(), ok(4, 255)),
    'sum-ignored': S(ok(), r('checksum')), 'classic-used': S(ok(), r('classic')), 'short-used': S(ok(), r('short')),
    'confirm-early': S(ok(), ng(3)), 'confirm-late': S(ok(), ng(4)), 'none-ignored': S(ok(), r('none', 4)), 'keep-count': S(ng(3), ok(), ng(3)),
    'recover-early': S(ng(4), ok()), 'recover-late': S(ng(4), ok(2)), 'speed-narrow': at(2, ok()),
  };
  test.each(Object.keys(HOW) as BugId[])('%s は、教材の見つけ方で見つかる', (id) => {
    expect(kills(B, HOW[id])).toContain(id);
    expect(data.specs.map((s) => s.id)).toContain(data.bugs[id].spec);
  });
  test('教材の不具合は、すべてECUにある', () => expect(Object.keys(HOW).sort()).toEqual(Object.keys(data.bugs).sort()));
  test('マイナス側の速さのずれでも見つかる', () => expect(kills(B, at(-2, ok()))).toContain('speed-narrow'));
  test('見本のテストだけでは、どれも見つからない', () => expect(kills(B, B.first)).toEqual([]));
  test('はじめの値と同じ期待結果では、上限の不具合に気付けない', () => expect(kills(B, S(ok(1, 200)))).not.toContain('max-early'));
  test('チェックサム不一致のテストでは、Classicを認める不具合に気付けない', () => expect(kills(B, S(ok(), r('checksum')))).not.toContain('classic-used'));
  test('どの版の不具合も、ほかの不具合に隠れずに見つかる。見本は、どの版でも合格する', () => {
    for (const b of B.builds) {
      for (const id of b.bugs as BugId[]) expect(out(HOW[id], b.bugs), `${b.name} ${id}`).not.toEqual(out(HOW[id]));
      expect(out(B.first, b.bugs)).toEqual([B.first.temp, B.first.state]);
    }
    expect(B.builds.some((b) => !b.bugs.length)).toBe(true);
  });
  test('仕様の文章の数字が、ECUの数字と合う', () => {
    const text = (id: string) => data.specs.find((s) => s.id === id)!.text;
    expect(text('L2')).toContain(`0〜${LIN_SPEC.max}`);
    expect(text('L5')).toContain(`${LIN_SPEC.confirm}回続いたら`);
    expect(text('L6')).toContain(`${LIN_SPEC.recover}回続いたら`);
    expect(text('L7')).toContain(`±${B.drift!.limit}%以内`);
  });
});

test('記録は、ほかの方式と別に保存される。ずれは±2%まで', () => {
  const practiceLin = { ...startOf(B), cases: [B.first, { ...B.first, id: 2, tick: -2 }] };
  expect(parse(serialize({ ...EMPTY, practiceLin }))).toEqual({ ...EMPTY, practiceLin });
  expect(practiceOf({ cases: [{ ...B.first, tick: 2.5 }] }, B)?.cases).toEqual([]);
});
