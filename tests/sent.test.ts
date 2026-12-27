import { describe, expect, test } from 'vitest';
import { judge, REQUIREMENTS, requirement } from '../src/core/requirements';
import type { Config, Run } from '../src/core/types';
import { SINGLE } from '../src/core/types';
import { crc4, crc6 } from '../src/protocols/sent/crc';
import { sent } from '../src/protocols/sent';
import { receiveSent, sentRx, type SentFrame } from '../src/protocols/sent/receive';
import { encodeSlow } from '../src/protocols/sent/slow';
import { random } from './random';

const run = (patch: Partial<Config>, r: Partial<Run> = {}) => {
  const c = { ...sent.defaults, ...patch } as Config;
  const tx = sent.transmit(c, { ...SINGLE, ...r });
  const rx = sent.rxSettings(c);
  const got = receiveSent(tx.signal, sentRx(rx));
  return { c, tx, rx, got, first: got.frames[0] as SentFrame, codes: [...got.frames.flatMap((f) => f.issues), ...got.loose].map((x) => x.code) };
};
const verdict = (id: string, r: ReturnType<typeof run>, frame = 0) => judge(requirement(id), sent.measure(r.tx.signal, r.got, frame, r.rx)[id], false).verdict;
/** ビット単位の計算。表引きと独立に確かめる */
const crc4Bits = (data: number[], tail: boolean) => {
  let r = 5;
  for (const d of tail ? [...data, 0] : data)
    for (let i = 3; i >= 0; i--) {
      const top = r >> 3;
      r = ((r << 1) & 15) | ((d >> i) & 1);
      if (top) r ^= 0b1101;
    }
  return r;
};

describe('計算例', () => {
  test.each([[[0, 0, 0, 0, 0, 0], 5, 157], [[1, 2, 3, 4, 5, 6], 2, 175], [[15, 15, 15, 15, 15, 15], 10, 252]])('[SENT-09] データ %j のCRCは %i、全長 %i tick', (data, crc, ticks) => {
    expect(crc4(data)).toBe(crc);
    const r = run({ data });
    expect((r.first.end - r.first.start) / 3).toBeCloseTo(ticks, 6);
    expect(r.first.nibbles).toEqual([0, ...data, crc]);
    expect(verdict('SENT-09', r)).toBe('適合');
  });
  test('[SENT-09] Allegro AN296177 の計算例(Table 18、28)と一致する', () => {
    const f = (s: string) => crc4(s.split('_').map((x) => parseInt(x, 2)));
    expect(f('0101_0011_1110_0101_0011_1110')).toBe(0b1111);
    expect(f('0111_0100_1000_0111_0100_1000')).toBe(0b0011);
    expect(f('1001_0001_1101_1001_0001_1101')).toBe(0b0110);
    expect(f('0101_1101_0101')).toBe(0b1011);
    expect(f('0101_1101_0101_1001_0000_1010')).toBe(0b1000);
  });
  test('[SENT-18] CRC6が、Allegro AN296177 の計算例(Table 20、29)と一致する', () => {
    const f = (s: string) => crc6(s.replace(/_/g, '').split('').map(Number));
    expect(f('000000_000000_000000_000000')).toBe(0b100110);
    expect(f('010100_111110_010100_111110')).toBe(0b000010);
    expect(f('011110_001111_011110_001111')).toBe(0b111011);
    expect(f('110100_010110_011010_000101_100111_111001')).toBe(0b101110);
  });
  test.each([
    ['short', 10, 211, 'c04044040044' + '4000'],
    ['enhanced16', 13, 56754, 'c888cc4c8c484c80c0'],
    ['enhanced12', 158, 3986, '888ccc44c4480c8840'],
  ] as const)('[SENT-16][SENT-17][SENT-18] %s のステータスの並びが、公開論文の実機照合済みの例と一致する', (mode, id, data, expected) => {
    expect(encodeSlow(mode, id, data).map(([b3, b2]) => (b3 * 8 + b2 * 4).toString(16)).join('')).toBe(expected);
  });
  test('6ニブルのフレーム長は154〜270 tick(MLX90377のデータシートと一致)', () => {
    let min = Infinity;
    let max = 0;
    for (let v = 0; v < 1 << 24; v += 1) {
      let crc = 5;
      let sum = 0;
      for (let s = 20; s >= 0; s -= 4) {
        const d = (v >> s) & 15;
        crc = d ^ TABLE[crc];
        sum += d;
      }
      sum += TABLE[crc];
      if (sum < min) min = sum;
      if (sum > max) max = sum;
    }
    expect([56 + 96 + min, 56 + 96 + 15 + max]).toEqual([154, 270]);
  });
});
const TABLE = Array.from({ length: 16 }, (_, x) => {
  let r = x;
  for (let i = 0; i < 4; i++) r = r & 8 ? ((r << 1) & 15) ^ 0b1101 : (r << 1) & 15;
  return r;
});

test('[SENT-09] 表引きとビット単位の計算が、全部の3ニブルで一致する(推奨、旧方式)', () => {
  for (let v = 0; v < 4096; v++) {
    const d = [v >> 8, (v >> 4) & 15, v & 15];
    expect(crc4(d)).toBe(crc4Bits(d, true));
    expect(crc4(d, 'legacy')).toBe(crc4Bits(d, false));
  }
});

test('往復: ランダムな1500件を、波形だけから復号できる', () => {
  const r = random(20261227);
  for (let n = 0; n < 1500; n++) {
    const data = Array.from({ length: 1 + r(6) }, () => r(16));
    const pauseMode = ['none', 'fixed', 'frame'][r(3)];
    const x = run({ data, tickUs: 3 + r(870) / 10, tickError: r(401) / 10 - 20, status: r(4), crcMode: r(2) ? 'legacy' : 'recommended', pauseMode, pauseTicks: 12 + r(757) }, { count: 2 });
    expect(x.codes, JSON.stringify(x.c)).toEqual([]);
    expect(x.got.frames).toHaveLength(2);
    for (const f of x.got.frames as SentFrame[]) expect(f.nibbles.slice(1, -1)).toEqual(data);
  }
});

describe('境界値', () => {
  test.each([[-25.1, false], [-25, true], [-24.9, true], [24.9, true], [25, true], [25.1, false]])('[SENT-11] 同期のずれ %f%% の受け入れは %s', (tickError, ok) => {
    const r = run({ tickError });
    expect(r.got.frames.length > 0 && r.first.ok).toBe(ok);
    if (!ok) expect(r.codes).toContain('sync-range');
    else expect(verdict('SENT-11', r)).toBe('適合');
  });
  test.each([[-20.1, '不適合'], [-20, '適合'], [-19.9, '適合'], [19.9, '適合'], [20, '適合'], [20.1, '不適合']])('[SENT-02] 送信側のずれ %f%% は %s', (tickError, v) => {
    expect(verdict('SENT-02', run({ tickError }))).toBe(v);
  });
  test.each([[1.5, true], [1.5625, true], [1.5626, false], [-1.5625, true], [-1.5626, false]])('[SENT-12] 連続する同期の差 %f%% の受け入れは %s', (step, ok) => {
    // 同期パルスの長さだけが違うフレームを、2つつなぐ
    const a = sent.transmit(sent.defaults, SINGLE).signal.traces[0].points;
    const scale = 1 + step / 100;
    const cutAt = a[a.length - 2][0];
    const body = a.filter((p) => p[0] < cutAt);
    const from = body[1][0];
    const second = a.slice(1).map(([t, v]) => [cutAt + (t - from) * scale, v] as [number, number]);
    const points = [...body, ...second];
    const got = receiveSent({ traces: [{ name: '信号', points }], end: points[points.length - 1][0] + 30 }, sentRx(sent.rxSettings(sent.defaults)));
    expect(got.frames).toHaveLength(2);
    expect(got.frames[1].ok).toBe(ok);
    if (!ok) expect(got.frames[1].issues[0].code).toBe('sync-step');
  });
  test('[SENT-12] 少しずつ遅くなるtick(1回の差は1%)は、全体で1/64を超えても受け入れる', () => {
    // 正常な6フレームを、フレームごとに1%ずつ引き伸ばしてつなぐ
    const tx = sent.transmit(sent.defaults, { ...SINGLE, count: 6 });
    const frames = tx.frames;
    const starts = [frames[0].start];
    frames.forEach((f, i) => starts.push(starts[i] + (f.end - f.start) * (1 + i / 100)));
    const move = (t: number) => {
      const i = Math.max(0, frames.findIndex((f) => t < f.end) < 0 ? 5 : frames.findIndex((f) => t < f.end));
      return starts[i] + (t - frames[i].start) * (1 + i / 100);
    };
    const points = tx.signal.traces[0].points.map(([t, v]) => [move(t), v] as [number, number]);
    const got = receiveSent({ traces: [{ name: '信号', points }], end: move(tx.signal.end) }, sentRx(sent.rxSettings(sent.defaults)));
    expect(got.frames.map((f) => f.ok)).toEqual(Array(6).fill(true));
  });
  const custom = (ticks: number[]) => {
    const points: [number, number][] = [[0, 5]];
    let t = 30;
    for (const n of [...ticks, 12]) {
      points.push([t, 0], [t + 15, 5]);
      t += n * 3;
    }
    return receiveSent({ traces: [{ name: '信号', points }], end: t }, { tickUs: 3, nibbles: 1, crcMode: 'recommended', pause: false });
  };
  test.each([[11.4, false], [11.6, true], [12, true], [27, true], [27.4, true], [27.6, false]])('[SENT-13] ニブル %f tick の受け入れは %s', (n, ok) => {
    const d = Math.round(n) - 12;
    const got = custom([56, 12, n, 12 + (d >= 0 && d < 16 ? crc4([d]) : 0), 56]);
    expect(got.frames[0].ok).toBe(ok);
    if (!ok) expect(got.frames[0].issues[0].code).toBe('nibble-range');
  });
  test.each([[12, '適合'], [768, '適合'], [11, '不適合'], [769, '不適合']])('[SENT-10] ポーズ %i tick は %s', (pauseTicks, v) => {
    expect(verdict('SENT-10', run({ pauseMode: 'fixed', pauseTicks }))).toBe(v);
  });
  test.each([[3, '適合'], [90, '適合'], [2.9, '不適合'], [90.1, '不適合']])('[SENT-01] 1 tick %f us は %s', (tickUs, v) => {
    expect(verdict('SENT-01', run({ tickUs }))).toBe(v);
  });
});

describe('異常', () => {
  const expected: Record<string, string> = {
    crc: 'crc', 'sync-range': 'sync-range', 'sync-step': 'sync-step', 'nibble-range': 'nibble-range', 'nibble-missing': 'nibble-count', 'nibble-extra': 'nibble-count', open: 'open', short: 'short', noise: 'nibble-range',
  };
  for (const [pauseMode, pauseTicks] of [['none', 77], ['fixed', 77], ['fixed', 56], ['fixed', 20]] as const)
    test.each(Object.entries(expected))(`[SENT-14][SENT-15] %s は %s として見つかり、その後の受信が復帰する(ポーズ: ${pauseMode} ${pauseTicks})`, (fault, code) => {
      const r = run({ pauseMode, pauseTicks }, { count: 8, fault, from: 3 });
      expect(r.codes).toContain(code);
      // 異常の前は正常、異常の後も復帰する
      expect(r.got.frames.slice(0, 3).every((f) => f.ok)).toBe(true);
      expect(r.got.frames.slice(-3).every((f) => f.ok)).toBe(true);
      expect(r.got.frames.filter((f) => f.ok).length).toBeGreaterThanOrEqual(6);
      for (const f of r.got.frames.filter((x) => x.ok) as SentFrame[]) expect(f.nibbles.slice(1, -1)).toEqual([1, 2, 3, 4, 5, 6]);
    });
  test('ニブルの数が違うフレームに、CRCの不適合を付けない', () => {
    for (const fault of ['nibble-extra', 'nibble-missing'])
      for (const pauseMode of ['none', 'fixed']) {
        const r = run({ pauseMode }, { count: 8, fault, from: 3 });
        const i = r.got.frames.findIndex((f) => !f.ok);
        expect(verdict('SENT-09', r, i), `${fault} ${pauseMode}`).toBe('判定不可');
        expect(verdict('SENT-15', r, i), `${fault} ${pauseMode}`).toBe('適合');
      }
  });
  test('[SENT-02][SENT-11] tickのずれ+22%は、受信できるが送信側の要件に合わない', () => {
    const r = run({}, { fault: 'tick-over' });
    expect(r.first.ok).toBe(true);
    expect(verdict('SENT-02', r)).toBe('不適合');
    expect(verdict('SENT-11', r)).toBe('適合');
  });
  test('[SENT-03] 未確認の要件は、適合と表示しない', () => {
    expect(verdict('SENT-03', run({ pauseMode: 'fixed' }))).toBe('判定不可');
  });
  test('[SENT-05][SENT-06][SENT-07][SENT-08] 正常なフレームは適合し、30 tickのニブルは不適合になる', () => {
    const ok = run({});
    for (const id of ['SENT-05', 'SENT-06', 'SENT-07', 'SENT-08']) expect(verdict(id, ok), id).toBe('適合');
    expect(verdict('SENT-06', run({}, { fault: 'nibble-range' }))).toBe('不適合');
    // ノイズのLowは1 tickしかない
    expect(verdict('SENT-08', run({}, { fault: 'noise' }))).toBe('不適合');
  });
  test('[SENT-04] 同期の56 tickは、独立に測れないので判定不可とする', () => {
    expect(verdict('SENT-04', run({}))).toBe('判定不可');
  });
  test('送受信のCRC方式が違うと、CRC不一致になる', () => {
    const r = run({ crcMode: 'legacy', rxSame: false, rxCrc: 'recommended' });
    expect(r.codes).toEqual(['crc']);
  });
  test('ポーズが同期と同じ56 tickでも、途中から受信を始めて見分けられる', () => {
    for (const pauseTicks of [50, 56, 60]) {
      const { tx, rx } = run({ pauseMode: 'fixed', pauseTicks }, { count: 5 });
      // 1フレーム目のポーズから受信を始める
      const cut = tx.frames[0].segments.at(-1)!.start;
      const points = tx.signal.traces[0].points.filter((p) => p[0] >= cut);
      const got = receiveSent({ traces: [{ name: '信号', points: [[cut - 40, 5], ...points] }], end: tx.signal.end }, sentRx(rx));
      expect(got.frames).toHaveLength(4);
      expect(got.frames.every((f) => f.ok)).toBe(true);
      expect(got.loose).toEqual([]);
    }
  });
});

describe('フレーム全体の長さをそろえる設定', () => {
  test('[SENT-10] ポーズが768 tickを超える組み合わせは、入力の誤りとして知らせる', () => {
    // データ[9]は、CRCまでが 56 + 12 + 21 + (12 + CRC) tick
    const body = 56 + 12 + 21 + 12 + crc4([9]);
    const c = (frameTicks: number, more = {}) => ({ ...sent.defaults, pauseMode: 'frame', data: [9], frameTicks, ...more }) as Config;
    expect(sent.check(c(body + 768))).toBeNull();
    expect(sent.check(c(body + 769))).toContain('768');
    expect(sent.check(c(body + 769, { pauseMode: 'fixed' }))).toBeNull();
    expect(verdict('SENT-10', run(c(body + 768)))).toBe('適合');
  });
  test('[SENT-10] 入力検査を通った設定では、連続送信でもポーズが範囲に入り、断線と間違えない', () => {
    const r = random(12);
    let used = 0;
    for (let n = 0; n < 400; n++) {
      const c = {
        ...sent.defaults, pauseMode: 'frame', data: Array.from({ length: 1 + r(6) }, () => r(16)), frameTicks: 282 + r(641), count: r(2) === 1, status: r(4),
        slow: ['none', 'short', 'enhanced12'][r(3)], slowId: r(16), slowData: r(256), tickError: [-20, 0, 20][r(3)],
      } as Config;
      if (sent.check(c)) continue;
      used++;
      const x = run(c, { count: 18 });
      expect(x.codes, JSON.stringify(c)).toEqual([]);
      for (let i = 0; i < 18; i++) expect(verdict('SENT-10', x, i), JSON.stringify(c)).toBe('適合');
    }
    expect(used).toBeGreaterThan(100);
  });
});

test('「tickのずれ +22%」は、1フレームなら受信でき、連続送信の1フレームだけなら直前との差で異常になる。説明にも両方を書く', () => {
  expect(run({}, { fault: 'tick-over' }).codes).toEqual([]);
  expect(run({}, { fault: 'tick-over', from: 3, count: 6 }).codes).toEqual(['sync-step']);
  expect(sent.faults.find((f) => f.id === 'tick-over')!.why).toMatch(/連続送信.*1\/64/);
});

describe('Slow Channel', () => {
  test.each([['short', 16, 10, 211], ['enhanced12', 18, 158, 3986], ['enhanced16', 18, 13, 56754]] as const)('[SENT-19] %s は %i フレームで完了する', (slow, need, slowId, slowData) => {
    const almost = run({ slow, slowId, slowData }, { count: need - 1 });
    expect(almost.got.messages).toHaveLength(0);
    const done = run({ slow, slowId, slowData }, { count: need * 2 });
    expect(done.got.messages).toHaveLength(2);
    expect(done.got.messages[0]).toMatchObject({ ok: true, text: expect.stringContaining(`ID ${slowId}、データ ${slowData}`) });
    for (const id of slow === 'short' ? ['SENT-16', 'SENT-19'] : ['SENT-17', 'SENT-18', 'SENT-19']) expect(verdict(id, done, need - 1), id).toBe('適合');
  });
  test('[SENT-19] 途中に異常なフレームがあると、そのメッセージは完了しない。次のメッセージは受信できる', () => {
    for (const slow of ['short', 'enhanced12', 'enhanced16']) {
      const need = slow === 'short' ? 16 : 18;
      const r = run({ slow, slowId: 5, slowData: 100 }, { count: need * 3, fault: 'crc', from: 9 });
      expect(r.got.messages.map((m) => m.ok)).toEqual([true, true]);
    }
  });
  test('往復: ランダムな300件のメッセージを組み立てられる', () => {
    const r = random(7);
    for (let n = 0; n < 300; n++) {
      const slow = (['short', 'enhanced12', 'enhanced16'] as const)[n % 3];
      const slowId = r(slow === 'enhanced12' ? 256 : 16);
      const slowData = r(slow === 'short' ? 256 : slow === 'enhanced12' ? 4096 : 65536);
      const x = run({ slow, slowId, slowData, data: [r(16)], status: r(4) }, { count: 36 });
      expect(x.got.messages.length).toBeGreaterThanOrEqual(2);
      for (const m of x.got.messages) expect(m).toMatchObject({ ok: true, text: expect.stringContaining(`ID ${slowId}、データ ${slowData}、`) });
    }
  });
});

test('要件の一覧: 確認済みのものには出典があり、公開資料で確認は2件以上ある', () => {
  for (const r of Object.values(REQUIREMENTS).flat()) {
    if (r.status === 'public') expect(new Set(r.sources.map((s) => s.title)).size, r.id).toBeGreaterThanOrEqual(2);
    if (r.status === 'single') expect(r.sources, r.id).toHaveLength(1);
    if (r.status === 'none') expect(r.sources, r.id).toHaveLength(0);
  }
});

test.each([[1.5, 3.5, true], [1.6, 3.5, false], [1.5, 3.4, false]])('[SENT-20] Low %f V、High %f V の信号を読めるかは %s', (low, high, ok) => {
  const { tx, rx } = run({});
  const points = tx.signal.traces[0].points.map(([t, v]) => [t, v ? high : low] as [number, number]);
  // はじめだけ5Vにして、Highから始める
  points[0] = [0, 5];
  const got = receiveSent({ traces: [{ name: '信号', points }], end: tx.signal.end }, sentRx(rx));
  expect(got.frames.length === 1 && got.frames[0].ok).toBe(ok);
});
