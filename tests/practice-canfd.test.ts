import { describe, expect, test } from 'vitest';
import data from '../src/data/practice-canfd.json';
import { EMPTY, parse, serialize } from '../src/core/save';
import { final, kills, run, type Row, type Stimulus } from '../src/practice/bench';
import { CANFD_BENCH as B, CANFD_SPEC } from '../src/practice/canfd';
import { startOf } from '../src/practice/record';
import { canfd } from '../src/protocols/canfd';
import type { CanFrame } from '../src/protocols/can/receive';

type BugId = keyof typeof data.bugs;
const r = (kind: string, count = 1, value = 800): Row => ({ kind, count, value });
const ok = (count = 1, value = 500) => r('ok', count, value);
const none = (count: number) => r('none', count);
const S = (...rows: Row[]): Stimulus => ({ rows, tick: 0 });
const out = (s: Stimulus, bugs: string[] = []) => { const { temp, state } = final(B, s, bugs); return [temp, state]; };
const UNUSED = ['none', 'len20', 'classic', 'sum', 'crc', 'count'];

describe('仕様どおりの運転支援ECU(期待値は、画面の仕様の文章から手で求めた)', () => {
  test.each([
    ['F2 50m', S(ok()), 50, 'ok'],
    ['F2 いちばん小さい刻み', S(ok(1, 1)), 0.1, 'ok'],
    ['F2 0m', S(ok(), ok(1, 0)), 0, 'ok'],
    ['F2 上限のすぐ内側', S(ok(), ok(1, 2499)), 249.9, 'ok'],
    ['F2 上限ちょうど', S(ok(), ok(1, 2500)), 250, 'ok'],
    ['F2 上限のすぐ外は使わない', S(ok(), ok(1, 2501)), 50, 'ok'],
    ['F2 範囲の外が3回', S(ok(), ok(3, 2501)), 0, 'fault'],
    ['F3 32byteは使う', S(ok(), r('len32')), 80, 'ok'],
    ['F4 BRSが0でも使う', S(ok(), r('slow')), 80, 'ok'],
    ['F4 ESIが1でも使う', S(ok(), r('esi')), 80, 'ok'],
    ['F6 2回', S(ok(), none(2)), 50, 'ok'],
    ['F6 3回', S(ok(), none(3)), 0, 'fault'],
    ['F6 続いていない', S(ok(), none(2), ok(), none(2)), 50, 'ok'],
    ['F6 種類が違っても続けて数える', S(ok(), none(1), r('len20'), r('crc')), 0, 'fault'],
    ['F7 1周期', S(none(3), ok()), 0, 'fault'],
    ['F7 2周期', S(none(3), ok(), ok(1, 700)), 70, 'ok'],
    ['F7 続いていない', S(none(3), ok(), r('sum'), ok()), 0, 'fault'],
    ['F7 形の違うメッセージでも復帰する', S(none(3), r('slow'), r('len32')), 80, 'ok'],
    ['F8 はじめから2回届かない', S(none(2)), 0, 'ok'],
  ] as const)('%s', (_, s, temp, state) => expect(out(s)).toEqual([temp, state]));

  test.each(UNUSED)('%s: 使わず、3回続くと受信異常になる', (kind) => {
    expect(run(B, S(ok(), r(kind, 3)), []).map((l) => [l.temp, l.state])).toEqual([[50, 'ok'], [50, 'ok'], [50, 'ok'], [0, 'fault']]);
  });
  test('どの値も、どの形でも、波形から正しく読む', () => {
    for (const kind of ['ok', 'len32', 'slow', 'esi']) for (let v = 0; v <= 2500; v += 61) expect(out(S(r(kind, 1, v))), `${kind} ${v}`).toEqual([v / 10, 'ok']);
  });
  test('送る信号は、選んだとおりの波形になっている', () => {
    const read = (kind: string) => canfd.receive(B.send(S(r(kind)))[0].signal, canfd.rxSettings(canfd.defaults)).frames[0] as CanFrame;
    const shape = (kind: string) => { const { fd, brs, esi, data: d, id } = read(kind).parser; return [id, !!fd, !!brs, !!esi, d.length]; };
    expect(shape('ok')).toEqual([0x240, true, true, false, 24]);
    expect(shape('len20')).toEqual([0x240, true, true, false, 20]);
    expect(shape('len32')).toEqual([0x240, true, true, false, 32]);
    expect(shape('classic')).toEqual([0x240, false, false, false, 8]);
    expect(shape('slow')).toEqual([0x240, true, false, false, 24]);
    expect(shape('esi')).toEqual([0x240, true, true, true, 24]);
    // 800 = 0x0320。確認の値は 0x03 + 0x20 = 0x23
    expect(read('ok').parser.data[23]).toBe(0x23);
    expect(read('sum').parser.data[23]).toBe(0x22);
    for (const kind of ['ok', 'len20', 'len32', 'classic', 'slow', 'esi', 'sum']) expect(read(kind).ok, kind).toBe(true);
    for (const kind of ['crc', 'count']) expect(read(kind).issues[0].code).toBe('crc');
    expect(read('none')).toBeUndefined();
  });
});

describe('不具合', () => {
  /** 画面の「見つけ方」に書いた手順 */
  const HOW: Record<BugId, Stimulus> = {
    'max-early': S(ok(), ok(1, 2500)), 'max-late': S(ok(), ok(1, 2501)), 'long-reject': S(ok(), r('len32')), 'short-used': S(ok(), r('len20')),
    'classic-used': S(ok(), r('classic')), 'slow-reject': S(ok(), r('slow')), 'esi-reject': S(ok(), r('esi')), 'sum-ignored': S(ok(), r('sum')),
    'confirm-early': S(ok(), none(2)), 'confirm-late': S(ok(), none(3)), 'any-keeps': S(ok(), r('len20', 3)), 'recover-early': S(none(3), ok()), 'recover-late': S(none(3), ok(2)),
  };
  test.each(Object.keys(HOW) as BugId[])('%s は、教材の見つけ方で見つかる', (id) => {
    expect(kills(B, HOW[id])).toContain(id);
    expect(data.specs.map((s) => s.id)).toContain(data.bugs[id].spec);
  });
  test('教材の不具合は、すべてECUにある', () => expect(Object.keys(HOW).sort()).toEqual(Object.keys(data.bugs).sort()));
  test('見本のテストだけでは、どれも見つからない', () => expect(kills(B, B.first)).toEqual([]));
  test('直前と同じ値では、使ったかどうかに気付けない', () => {
    for (const kind of ['len20', 'len32', 'classic', 'slow', 'esi', 'sum']) expect(kills(B, S(ok(), r(kind, 1, 500))), kind).toEqual([]);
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
    expect(text('F2')).toContain(`0〜${CANFD_SPEC.max}`);
    expect(text('F6')).toContain(`${CANFD_SPEC.confirm}回続いたら`);
    expect(text('F7')).toContain(`${CANFD_SPEC.recover}周期続けて`);
  });
});

test('記録は、ほかの方式と別に保存される', () => {
  const practiceCanfd = { ...startOf(B), cases: [B.first] };
  expect(parse(serialize({ ...EMPTY, practiceCanfd }))).toEqual({ ...EMPTY, practiceCanfd });
});
