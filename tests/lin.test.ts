import { describe, expect, test } from 'vitest';
import { judge, requirement } from '../src/core/requirements';
import { SINGLE, type Config, type Run } from '../src/core/types';
import { lin } from '../src/protocols/lin';
import { checksum, pid } from '../src/protocols/lin/calc';
import { linRx, receiveLin, type LinFrame } from '../src/protocols/lin/receive';
import { random } from './random';

const run = (patch: Partial<Config> = {}, r: Partial<Run> = {}) => {
  const c = { ...lin.defaults, ...patch } as Config;
  const tx = lin.transmit(c, { ...SINGLE, ...r });
  const rx = lin.rxSettings(c);
  const got = receiveLin(tx.signal, linRx(rx));
  return { c, tx, rx, got, first: got.frames[0] as LinFrame | undefined, codes: [...got.frames.flatMap((f) => f.issues), ...got.loose].map((x) => x.code) };
};
const verdict = (id: string, r: ReturnType<typeof run>, frame = 0) => {
  const f = r.tx.frames[frame];
  const at = r.got.frames.findIndex((x) => x.start >= f.start - 1e-6 && x.start < f.end);
  return judge(requirement(id), lin.measure(r.tx.signal, r.got, at, r.rx, [f.start, f.end])[id], false).verdict;
};
/** 0と1の並びから波形を作る。送信側のコードを使わない */
const wave = (bits: string, bitUs = 50, low = 1, high = 12) => {
  const points: [number, number][] = [[0, high]];
  let t = bitUs * 4;
  for (const b of bits.replace(/ /g, '')) {
    points.push([t, b === '1' ? high : low]);
    t += bitUs;
  }
  points.push([t, high]);
  return { traces: [{ name: 'LIN', points }], end: t + bitUs * 100 };
};
const D = '0000000000000';

describe('計算例', () => {
  test.each([[0x00, 0x80], [0x01, 0xc1], [0x3c, 0x3c], [0x3d, 0x7d]])('[LIN-05] ID %i のPIDは %i', (id, want) => expect(pid(id)).toBe(want));
  test('[LIN-08] 4A 55 93 E5 のチェックサムは、Classicで0xE6、ID 0x01のEnhancedで0x25', () => {
    expect(checksum([0x4a, 0x55, 0x93, 0xe5], 1, 'classic')).toBe(0xe6);
    expect(checksum([0x4a, 0x55, 0x93, 0xe5], 1, 'enhanced')).toBe(0x25);
  });
  test('[LIN-09] 0x3Cと0x3Dは、Enhancedを選んでもClassicで計算する。0x3E、0x3Fはそのまま', () => {
    for (const id of [0x3c, 0x3d]) expect(checksum([1, 2], id, 'enhanced')).toBe(checksum([1, 2], id, 'classic'));
    for (const id of [0x3b, 0x3e, 0x3f]) expect(checksum([1, 2], id, 'enhanced')).not.toBe(checksum([1, 2], id, 'classic'));
  });
});

test('[LIN-05] パリティを、1の数から求める別の計算と比べる(全64通り)', () => {
  const odd = (v: number) => v.toString(2).replace(/0/g, '').length % 2;
  for (let id = 0; id < 64; id++) expect(pid(id)).toBe(id + 64 * odd(id & 0b010111) + 128 * (1 - odd(id & 0b111010)));
});
test('[LIN-08] チェックサムを、合計を255で割った余りから求める別の計算と比べる', () => {
  const r = random(3);
  for (let n = 0; n < 2000; n++) {
    const data = Array.from({ length: 1 + r(8) }, () => r(256));
    const id = r(64);
    for (const model of ['classic', 'enhanced'] as const) {
      const total = data.reduce((a, b) => a + b, model === 'enhanced' && id !== 0x3c && id !== 0x3d ? pid(id) : 0);
      expect(checksum(data, id, model)).toBe(255 - (total === 0 ? 0 : ((total - 1) % 255) + 1));
    }
  }
});

test('[LIN-07] 手で並べたビット列を、LSBファーストで読む', () => {
  // Break 13bit、デリミタ、Sync 0x55、PID 0xC1(ID 0x01)、データ 0x4A、チェックサム(Classic) 0xB5
  const got = receiveLin(wave(`${D} 1 0101010101 0100000111 0010100101 0101011011`), { baud: 20000, length: 1, model: 'classic' });
  expect(got.frames).toHaveLength(1);
  expect(got.frames[0].issues).toEqual([]);
  expect(got.frames[0].id!.value).toBe(0xc1);
  expect(got.frames[0].bytes.map((b) => b.value)).toEqual([0x4a, 0xb5]);
});

test('往復: ランダムな1500件を、波形だけから復号できる', () => {
  const r = random(11);
  for (let n = 0; n < 1500; n++) {
    const data = Array.from({ length: 1 + r(8) }, () => r(256));
    const id = r(64);
    const x = run({ id, data, model: r(2) ? 'classic' : 'enhanced', baud: [1000, 9600, 19200, 20000][r(4)], baudError: r(27) - 13, slaveError: r(5) - 2, breakBits: 13 + r(6), delimiter: 1 + r(4), space: r(5) }, { count: 2 });
    expect(x.codes, JSON.stringify(x.c)).toEqual([]);
    expect(x.got.frames).toHaveLength(2);
    for (const f of x.got.frames as LinFrame[]) {
      expect(f.id!.value & 63).toBe(id);
      expect(f.bytes.slice(0, -1).map((b) => b.value)).toEqual(data);
    }
  }
});

describe('境界値', () => {
  test.each([[-14.1, false], [-14, true], [-13.9, true], [13.9, true], [14, true], [14.1, false]])('[LIN-18] 速さのずれ %f%% の受け入れは %s', (baudError, ok) => {
    const r = run({ baudError, breakBits: 14 });
    expect(r.first!.ok).toBe(ok);
    if (!ok) expect(r.codes).toEqual(['baud']);
    expect(verdict('LIN-18', r)).toBe('適合');
  });
  test.each([[10.9, false], [11, true], [11.1, true]])('[LIN-17] Break %f bit の検出は %s', (breakBits, ok) => {
    const r = run({ breakBits });
    expect(!!r.first?.ok).toBe(ok);
    if (!ok) expect(r.codes).toEqual(['no-break']);
    expect(verdict('LIN-17', r)).toBe('適合');
  });
  test.each([[12.9, '不適合'], [13, '適合'], [13.1, '適合'], [10, '不適合']])('[LIN-02] 送信側のBreak %f bit は %s', (breakBits, v) => {
    expect(verdict('LIN-02', run({ breakBits }))).toBe(v);
  });
  test.each([[0.9, '不適合'], [1, '適合'], [1.1, '適合']])('[LIN-03] デリミタ %f bit は %s', (delimiter, v) => {
    expect(verdict('LIN-03', run({ delimiter }))).toBe(v);
  });
  test.each([[20000, 0, '適合'], [20000, 0.1, '不適合'], [1000, 0, '適合'], [1000, -0.1, '不適合']])('[LIN-01] %i bit/s でずれ %f%% は %s', (baud, baudError, v) => {
    expect(verdict('LIN-01', run({ baud, baudError }))).toBe(v);
  });
  test.each([[13.5, '適合'], [13.6, '適合'], [26.6, '適合'], [26.7, '不適合']])('[LIN-10] Break %f bit のヘッダーの長さは %s', (breakBits, v) => {
    expect(verdict('LIN-10', run({ breakBits }))).toBe(v);
  });
  test.each([[19.9, true, '適合'], [20, true, '適合'], [20.1, false, null]])('[LIN-11] 応答までの空き %f bit(4byte、余裕は20bit)の受け入れは %s', (space, ok, v) => {
    const r = run({ space });
    expect(r.first!.ok).toBe(ok);
    if (v) expect(verdict('LIN-11', r)).toBe(v);
    else expect(r.codes).toEqual(['incomplete']);
  });
  test.each([[1, 4.8, 7.2, true], [2, 4.9, 12, false], [3, 1, 7.1, false]])('[LIN-15][LIN-16] 例%i: ドミナント %f V、リセッシブ %f V を読めるかは %s', (_, low, high, ok) => {
    const bits = `${D} 1 0101010101 0100000111 0010100101 0101011011`;
    const s = wave(bits, 50, low, high);
    s.traces[0].points[0] = [0, 12];
    const got = receiveLin(s, { baud: 20000, length: 1, model: 'classic' });
    expect(got.frames.length === 1 && got.frames[0].ok).toBe(ok);
  });
  test('[LIN-12][LIN-13] 送信レベルは、電源電圧の20%と80%を境に判定する', () => {
    const bits = `${D} 1 0101010101 0100000111 0010100101 0101011011`;
    const rx = { rxBaud: 20000, rxLength: 1, rxModel: 'classic' };
    for (const [low, high, a, b] of [[2.4, 9.6, '適合', '適合'], [2.5, 9.5, '不適合', '不適合']] as const) {
      const s = wave(bits, 50, low, high);
      const m = lin.measure(s, lin.receive(s, rx), 0, rx);
      expect(judge(requirement('LIN-12'), m['LIN-12'], false).verdict).toBe(a);
      expect(judge(requirement('LIN-13'), m['LIN-13'], false).verdict).toBe(b);
    }
  });
  test('[LIN-06] データ1byteと8byteを受信できる', () => {
    for (const n of [1, 8]) expect(verdict('LIN-06', run({ data: Array(n).fill(0) }))).toBe('適合');
  });
  test('[LIN-24] 応答の速さのずれは、ビットの真ん中で読むと約5%まで許せる', () => {
    // 10bit目の真ん中は始まりから9.5bit。0.5bitずれるのは 0.5 / 9 = 5.6%遅いとき、0.5 / 9.5 = 5.3% 速いとき
    expect(run({ slaveError: 5 }).first!.ok).toBe(true);
    expect(run({ slaveError: -5 }).first!.ok).toBe(true);
    expect(run({ slaveError: 8 }).first!.ok).toBe(false);
    expect(run({ slaveError: -8 }).first!.ok).toBe(false);
    expect(verdict('LIN-24', run())).toBe('適合');
  });
});

describe('異常', () => {
  const expected: Record<string, string[]> = {
    'no-response': ['no-response'], checksum: ['checksum'], flip: ['checksum'], parity: ['parity'], baud: ['baud'], framing: ['framing'], incomplete: ['incomplete'], 'short-break': ['no-break'], short: ['no-response', 'short'],
  };
  for (const baud of [2400, 19200])
    test.each(Object.entries(expected))(`[LIN-19][LIN-20][LIN-21][LIN-22][LIN-23][LIN-26] %s を %j として見つけ、次のフレームから復帰する(${baud}bit/s)`, (fault, want) => {
      const r = run({ baud }, { fault, from: 3, count: 6 });
      expect(r.codes).toEqual(want);
      expect(r.got.frames.filter((f) => f.ok)).toHaveLength(5);
    });
  test('応答の速さのずれは、化けかストップビットの誤りとして見つかり、次から復帰する', () => {
    const r = run({}, { fault: 'drift', from: 3, count: 6 });
    expect(r.codes.length).toBeGreaterThan(0);
    for (const c of r.codes) expect(['framing', 'checksum', 'incomplete', 'extra']).toContain(c);
    expect(r.got.frames.filter((f) => f.ok)).toHaveLength(5);
  });
  test('準拠チェック: 異常に対応する送信側の要件だけが不適合になり、受信側は適合のまま', () => {
    const all = (r: ReturnType<typeof run>) => lin.measure(r.tx.signal, r.got, r.got.frames.length ? 0 : -1, r.rx, [r.tx.frames[0].start, r.tx.frames[0].end]);
    const bad = (fault: string) => Object.entries(all(run({}, { fault }))).filter(([id, m]) => judge(requirement(id), m, false).verdict === '不適合').map(([id]) => id);
    expect(bad('checksum')).toEqual(['LIN-08']);
    expect(bad('flip')).toEqual(['LIN-08']);
    expect(bad('parity')).toEqual(['LIN-05']);
    expect(bad('framing')).toEqual(['LIN-07']);
    expect(bad('short-break')).toEqual(['LIN-02']);
    expect(bad('no-response')).toEqual([]);
    expect(bad('baud')).toEqual(['LIN-14']);
  });
  test('[LIN-02][LIN-17] 20%速いと、13bitのBreakが受信側には10.8bitに見えて無視される。送信側のBreakは適合のまま', () => {
    const r = run({ baudError: 20 }, { count: 2 });
    expect(r.codes).toEqual(['no-break', 'no-break']);
    expect(verdict('LIN-02', r)).toBe('適合');
    expect(verdict('LIN-17', r)).toBe('適合');
    expect(verdict('LIN-01', r)).toBe('不適合');
    expect(verdict('LIN-14', r)).toBe('不適合');
  });
  test('[LIN-04][LIN-19] 0x55でないSyncは使わない', () => {
    // 間隔は等しいまま、最後のストップの場所を0にする。もう1つは、交互に並ばない形
    for (const sync of ['0101010100', '0001110001']) {
      const got = receiveLin(wave(`${D} 1 ${sync} 1 0100000111 0010100101 0101011011`), { baud: 20000, length: 1, model: 'classic' });
      expect(got.frames[0].issues[0].code).toBe('sync');
    }
  });
  test.each([[-0.6, '不適合'], [-0.5, '適合'], [0, '適合'], [0.5, '適合'], [0.6, '不適合'], [-10, '不適合']])('[LIN-14] マスターのずれ %f%% は、受信できても %s', (baudError, v) => {
    const r = run({ baudError });
    expect(verdict('LIN-14', r)).toBe(v);
    expect(verdict('LIN-18', r)).toBe('適合');
  });
  test('[LIN-25][LIN-26] 未確認の要件は、適合と表示しない', () => {
    for (const id of ['LIN-25', 'LIN-26']) expect(verdict(id, run())).toBe('判定不可');
  });
  test('チェックサムが合っていても、その後にbyteが続けば「多い」とする', () => {
    // 1byteを、スタート(0)、LSBファーストの8bit、ストップ(1)に並べる。0x01 のClassicのチェックサムは 0xFE
    const byte = (v: number) => `0${[...v.toString(2).padStart(8, '0')].reverse().join('')}1`;
    const got = receiveLin(wave([D, '1', ...[0x55, 0x50, 0x01, 0xfe, 0x01].map(byte)].join(' ')), { baud: 20000, length: 1, model: 'classic' });
    expect(got.frames[0].bytes.map((b) => b.value)).toEqual([1, 0xfe]);
    expect(got.frames[0].issues.map((x) => x.code)).toEqual(['extra']);
  });
  test('データ数の設定が違うと、足りない、または多いと分かる', () => {
    expect(run({ rxSame: false, rxLength: 5 }).codes).toEqual(['incomplete']);
    expect(run({ rxSame: false, rxLength: 3, data: [1, 2, 3, 4], rxModel: 'enhanced' }).codes).toContain('checksum');
  });
});
