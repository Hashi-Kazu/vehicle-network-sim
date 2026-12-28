import { expect, test } from 'vitest';
import { bitUs, evenParity, lineVolts, lostBits, sure, WAVE_SAMPLE } from '../src/core/basics';
import { levels } from '../src/core/wave';
import { BASICS } from '../src/data';

const answer = (part: string) => {
  const hit = BASICS.flatMap((l) => l.questions).filter((q) => q.question.includes(part));
  expect(hit, part).toHaveLength(1);
  return hit[0].answer;
};

test('問題には正解がちょうど1つあり、番号と見出しは重ならない', () => {
  expect(new Set(BASICS.map((l) => l.id)).size).toBe(BASICS.length);
  for (const l of BASICS) {
    expect(l.questions.length).toBeGreaterThanOrEqual(2);
    expect(new Set(l.parts.map((p) => p.title)).size).toBe(l.parts.length);
    for (const q of l.questions) {
      expect(new Set(q.choices).size).toBe(q.choices.length);
      expect(q.choices).toContain(q.answer);
    }
  }
});

test('計算問題の正解を、別に計算して確かめる', () => {
  const falls = levels(WAVE_SAMPLE.traces[0].points, WAVE_SAMPLE.end, 1, 4).filter((l) => !l.high).map((l) => l.start);
  expect(falls[1] - falls[0]).toBe(300); // 本文の説明
  expect(answer('3回目の立ち下がり')).toBe(`${falls[2] - falls[1]}us`);
  expect(answer('2.5ms')).toBe(`${2.5 * 1000}us`);
  expect(answer('0x2C')).toBe(String(Number('0x2C')));
  expect(Number(answer('1010 0101'))).toBe(0b10100101);
  expect(Number(answer('LSBから'))).toBe(parseInt([...'10100100'].reverse().join(''), 2));
  expect(answer('250kbit/s')).toBe(`${bitUs(250000)}us`);
  expect(answer('95us')).toBe('−5%');
  expect(answer('0111')).toBe(String(evenParity([0, 1, 1, 1])));
  const limit = BASICS.flatMap((l) => l.questions).find((q) => q.question.includes('上限は50us'))!;
  expect(limit.choices.filter((c) => sure(parseFloat(c), 50, 0.5) === 'pass')).toEqual([limit.answer]);
});

test('部品の計算', () => {
  expect(bitUs(500000)).toBe(2);
  expect(bitUs(19200)).toBeCloseTo(52.083, 3);
  expect(Math.abs(lostBits(5))).toBeLessThan(0.5);
  expect(lostBits(-5.5)).toBeLessThan(-0.5);
  expect(evenParity([1, 0, 1, 1])).toBe(1);
  expect([lineVolts(false, 'ok'), lineVolts(true, 'ok'), lineVolts(true, 'open'), lineVolts(false, 'gnd'), lineVolts(true, 'power')]).toEqual([5, 0, 5, 0, 5]);
  expect([98.9, 99, 99.1, 101, 101.1].map((v) => sure(v, 100, 1))).toEqual(['pass', 'pass', 'unsure', 'unsure', 'fail']);
});
