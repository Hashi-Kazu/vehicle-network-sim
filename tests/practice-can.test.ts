import { describe, expect, test } from 'vitest';
import data from '../src/data/practice-can.json';
import { EMPTY, parse, serialize } from '../src/core/save';
import { final, kills, run, type Row, type Stimulus } from '../src/practice/bench';
import { CAN_BENCH as B, CAN_SPEC } from '../src/practice/can';
import { practiceOf, startOf } from '../src/practice/record';
import { can } from '../src/protocols/can';

type BugId = keyof typeof data.bugs;
const r = (kind: string, count = 1, value = 9000): Row => ({ kind, count, value });
const ok = (count = 1, value = 6000) => r('ok', count, value);
const none = (count: number) => r('none', count);
const S = (...rows: Row[]): Stimulus => ({ rows, tick: 0 });
const out = (s: Stimulus, bugs: string[] = []) => { const { temp, state } = final(B, s, bugs); return [Number(temp.toFixed(3)), state]; };

describe('仕様どおりのメーターECU(期待値は、画面の仕様の文章から手で求めた)', () => {
  test.each([
    ['C2 60km/h', S(ok()), 60, 'ok'],
    ['C2 いちばん小さい刻み', S(ok(1, 1)), 0.01, 'ok'],
    ['C2 上限のすぐ内側', S(ok(), ok(1, 29999)), 299.99, 'ok'],
    ['C2 上限ちょうど', S(ok(), ok(1, 30000)), 300, 'ok'],
    ['C2 上限のすぐ外は使わない', S(ok(), ok(1, 30001)), 60, 'ok'],
    ['C3 ID違い', S(ok(), r('id')), 60, 'ok'],
    ['C3 拡張ID', S(ok(), r('ext')), 60, 'ok'],
    ['C3 短い', S(ok(), r('short')), 60, 'ok'],
    ['C3 CRC不一致', S(ok(), r('crc')), 60, 'ok'],
    ['C4 カウンターが止まる', S(ok(), r('stopped')), 60, 'ok'],
    ['C4 止まった後に進めば使う', S(ok(), r('stopped', 2), ok(1, 7000)), 70, 'ok'],
    ['C4 1周期抜けても使う', S(ok(), none(1), ok(1, 7000)), 70, 'ok'],
    ['C4 壊れたフレームの後も使う', S(ok(), r('crc'), ok(1, 7000)), 70, 'ok'],
    ['C4 15の次の0', S(ok(10), ok(6), ok(1, 7000)), 70, 'ok'],
    ['C5 約400ms', S(ok(), none(3)), 60, 'ok'],
    ['C5 約500ms', S(ok(), none(4)), 0, 'fault'],
    ['C5 4周期ぶりの受信は間に合う', S(ok(), none(3), ok(1, 7000)), 70, 'ok'],
    ['C5 5周期ぶりの受信では途絶のまま', S(ok(), none(4), ok(1, 7000)), 0, 'fault'],
    ['C5 IDの違うメッセージが届き続ける', S(ok(), r('id', 4)), 0, 'fault'],
    ['C5 カウンターが止まったまま届き続ける', S(ok(), r('stopped', 4)), 0, 'fault'],
    ['C5 範囲の外の値が届き続ける', S(ok(), ok(4, 30001)), 0, 'fault'],
    ['C6 2周期', S(ok(), none(4), ok(2)), 0, 'fault'],
    ['C6 3周期', S(ok(), none(4), ok(2), ok(1, 7000)), 70, 'ok'],
    ['C6 使えないメッセージで数え直す', S(ok(), none(4), ok(2), r('id'), ok(2)), 0, 'fault'],
    ['C6 1周期抜けても数え直す', S(ok(), none(4), ok(2), none(1), ok(2)), 0, 'fault'],
    ['C6 数え直してから3周期', S(ok(), none(4), ok(2), none(1), ok(3)), 60, 'ok'],
    ['C7 はじめから400ms届かない', S(none(4)), 0, 'ok'],
    ['C7 はじめから500ms届かない', S(none(5)), 0, 'fault'],
  ] as const)('%s', (_, s, temp, state) => expect(out(s)).toEqual([temp, state]));

  test('どの値も、波形から正しく読む。カウンターが何周しても受け取る', () => {
    for (let v = 0; v <= 30000; v += 611) expect(run(B, S(ok(1, v), ok(1, 30000 - v)), []).map((l) => Math.round(l.temp * 100))).toEqual([v, 30000 - v]);
    expect(run(B, S(...Array.from({ length: 6 }, (_, i) => ok(10, 1000 + i))), []).map((l) => Math.round(l.temp * 100))).toEqual(Array.from({ length: 60 }, (_, i) => 1000 + Math.floor(i / 10)));
  });
  test('送る信号は、選んだとおりの波形になっている', () => {
    const read = (kind: string) => can.receive(B.send(S(ok(), r(kind)))[1].signal, can.rxSettings(can.defaults)).frames[0];
    expect(read('ok').summary).toBe('ID 0x120、データ 23 28 01');
    expect(read('stopped').summary).toBe('ID 0x120、データ 23 28 00');
    expect(read('id').summary).toContain('ID 0x121');
    expect(read('ext').summary).toContain('ID 0x00000120');
    expect(read('short').summary).toBe('ID 0x120、データ 23 28');
    expect(read('crc').issues.map((x) => x.code)).toEqual(['crc']);
    expect(read('none')).toBeUndefined();
  });
});

describe('不具合', () => {
  /** 画面の「見つけ方」に書いた手順 */
  const HOW: Record<BugId, Stimulus> = {
    'max-early': S(ok(1, 30000)), 'max-late': S(ok(), ok(1, 30001)), 'id-wide': S(ok(), r('id')), 'id-format': S(ok(), r('ext')), 'short-used': S(ok(), r('short')),
    'stopped-used': S(ok(), r('stopped')), 'skip-reject': S(ok(), none(1), ok(1, 9000)), 'wrap-reject': S(ok(10), ok(6), ok(1, 9000)),
    'timeout-early': S(ok(), none(3)), 'timeout-late': S(ok(), none(4)), 'timer-any': S(ok(), r('stopped', 4)),
    'recover-early': S(ok(), none(4), ok(2)), 'recover-late': S(ok(), none(4), ok(3)),
  };
  test.each(Object.keys(HOW) as BugId[])('%s は、教材の見つけ方で見つかる', (id) => {
    expect(kills(B, HOW[id])).toContain(id);
    expect(data.specs.map((s) => s.id)).toContain(data.bugs[id].spec);
  });
  test('教材の不具合は、すべてECUにある', () => expect(Object.keys(HOW).sort()).toEqual(Object.keys(data.bugs).sort()));
  test('見本のテストだけでは、どれも見つからない', () => expect(kills(B, B.first)).toEqual([]));
  test('同じ値では、使ってしまう不具合に気付けない', () => {
    for (const [kind, id] of [['id', 'id-wide'], ['ext', 'id-format'], ['short', 'short-used'], ['stopped', 'stopped-used']]) expect(kills(B, S(ok(), r(kind, 1, 6000)))).not.toContain(id);
  });
  test('カウンターの変わり目は、16回では見つからず、17回で見つかる', () => {
    expect(kills(B, S(ok(10), ok(5), ok(1, 7000)))).not.toContain('wrap-reject');
    expect(kills(B, S(ok(10), ok(6), ok(1, 7000)))).toContain('wrap-reject');
  });
  test('どの版の不具合も、ほかの不具合に隠れずに見つかる。見本は、どの版でも合格する', () => {
    for (const b of B.builds) {
      for (const id of b.bugs as BugId[]) expect(out(HOW[id], b.bugs), `${b.name} ${id}`).not.toEqual(out(HOW[id]));
      expect(out(B.first, b.bugs)).toEqual([B.first.temp, B.first.state]);
    }
    expect(B.builds.some((b) => !b.bugs.length)).toBe(true);
  });
  test('仕様の文章の数字が、ECUの数字と合う', () => {
    const text = (id: string) => data.specs.find((s) => s.id === id)!.text;
    expect(text('C2')).toContain(`0〜${CAN_SPEC.max}`);
    expect(text('C5')).toContain(`${CAN_SPEC.timeout}msを超えたら`);
    expect(text('C6')).toContain(`${CAN_SPEC.recover}周期続けて`);
  });
});

test('記録は、SENTと別に保存される', () => {
  const practiceCan = { ...startOf(B), results: { a: { 1: { verdict: 'pass' as const, spec: '', summary: '' } } } };
  expect(parse(serialize({ ...EMPTY, practiceCan }))).toEqual({ ...EMPTY, practiceCan });
  // SENTの種類は、CANでは読まない
  expect(practiceOf({ cases: [{ ...B.first, rows: [r('nibble-range')] }] }, B)?.cases).toEqual([]);
});
