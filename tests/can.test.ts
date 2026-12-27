import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { judge, requirement } from '../src/core/requirements';
import { SINGLE, type Config, type Run, type Signal } from '../src/core/types';
import { can, wins } from '../src/protocols/can';
import { attempt } from '../src/protocols/can/bus';
import { buildCan, crc15, toBits, type Bit } from '../src/protocols/can/frame';
import { Node } from '../src/protocols/can/node';
import { canRx, receiveCan, type CanFrame } from '../src/protocols/can/receive';
import { random } from './random';

const run = (patch: Partial<Config> = {}, r: Partial<Run> = {}) => {
  const c = { ...can.defaults, ...patch } as Config;
  const tx = can.transmit(c, { ...SINGLE, ...r });
  const rx = can.rxSettings(c);
  const got = receiveCan(tx.signal, canRx(rx));
  return { c, tx, rx, got, first: got.frames[0] as CanFrame, codes: got.frames.flatMap((f) => f.issues).map((x) => x.code) };
};
const verdict = (id: string, r: ReturnType<typeof run>, frame = 0) => judge(requirement(id), can.measure(r.tx.signal, r.got, frame, r.rx)[id], false).verdict;
const node = (r: ReturnType<typeof run>, frame: number, label: string) => r.tx.frames[frame].nodes!.find((n) => n.label === label)!.text;
const text = (wire: { bit: number }[]) => wire.map((b) => b.bit).join('');

/** 表引きのCRC-15。8bitずつ処理する、別の計算方法 */
const TABLE = Array.from({ length: 256 }, (_, i) => {
  let r = i << 7;
  for (let k = 0; k < 8; k++) r = r & 0x4000 ? ((r << 1) ^ 0x4599) & 0x7fff : (r << 1) & 0x7fff;
  return r;
});
const crcTable = (bytes: number[]) => bytes.reduce((r, b) => ((r << 8) ^ TABLE[((r >> 7) ^ b) & 0xff]) & 0x7fff, 0);

describe('計算例', () => {
  test('[CAN-07] "123456789" のCRC-15は 0x059E。ID 0x001でデータなしは 0x2213(手計算)', () => {
    expect(crc15([...'123456789'].flatMap((c) => toBits(c.charCodeAt(0), 8)))).toBe(0x059e);
    expect(buildCan({ id: 1, ext: false, data: [] }).crc).toBe(0x2213);
  });
  test('[CAN-07] ビット単位と表引きの計算が一致する', () => {
    const r = random(5);
    for (let n = 0; n < 1000; n++) {
      const bytes = Array.from({ length: 1 + r(12) }, () => r(256));
      expect(crc15(bytes.flatMap((b) => toBits(b, 8)))).toBe(crcTable(bytes));
    }
  });
  const external = JSON.parse(readFileSync('tests/fixtures/can-canhack.json', 'utf8')).can as { id: number; ext: boolean; data: number[]; bits: string; crc: number }[];
  test('[CAN-06][CAN-07] 外部の実装 canhack の40フレームと、線の上のビット列が一致する', () => {
    expect(external).toHaveLength(40);
    for (const f of external) {
      const built = buildCan(f);
      expect(built.crc).toBe(f.crc);
      // canhack の記録は、受信側がACKを返した後の線の値。送信側が出すACKスロットは1
      const onBus = built.wire.map((b) => (b.field === 'ack' ? { bit: 0 } : b));
      expect(text(onBus)).toBe(f.bits.slice(0, built.wire.length));
      // 違いがあるとすれば、最後の間隔(リセッシブ)だけ
      expect(f.bits.slice(built.wire.length)).toMatch(/^1*$/);
    }
  });
  test('[CAN-06] ID 0x001 は、IDの終わりまでに2個のスタッフビットが入る(手計算)', () => {
    expect(text(buildCan({ id: 1, ext: false, data: [] }).wire).slice(0, 14)).toBe('00000100000101');
  });
});

test('往復: ランダムな1200件を、波形だけから復号できる', () => {
  const r = random(21);
  for (let n = 0; n < 1200; n++) {
    const ext = r(2) === 1;
    const id = ext ? r(2 ** 29) : r(2048);
    const data = Array.from({ length: r(9) }, () => (r(3) ? r(256) : [0, 0xff][r(2)]));
    const x = run({ id, ext, data, baud: [125, 250, 500, 1000][r(4)], baudError: (r(9) - 4) / 10, rxSample: 60 + r(26) }, { count: 2 });
    expect(x.codes, JSON.stringify(x.c)).toEqual([]);
    expect(x.got.frames).toHaveLength(2);
    for (const f of x.got.frames as CanFrame[]) expect([f.parser.id, f.parser.ext, f.parser.data]).toEqual([id, ext, data]);
  }
});

describe('順番争い', () => {
  test('ランダムな500組で、IDの小さいほうが勝ち、フレームは壊れない。負けたほうは次に送る', () => {
    const r = random(8);
    for (let n = 0; n < 500; n++) {
      const [id, idB] = [r(2048), r(2048)];
      if (id === idB) continue;
      const x = run({ arb: true, id, idB, data: [1, 2] }, { count: 2 });
      expect(x.codes).toEqual([]);
      expect((x.got.frames as CanFrame[]).map((f) => f.parser.id)).toEqual([Math.min(id, idB), Math.max(id, idB)]);
      expect(x.tx.frames[0].tables![0].rows.at(-1)!.at(-1)).toBe(id < idB ? 'Bが負け' : 'Aが負け');
    }
  });
  test('上位11bitが同じなら、標準IDが拡張IDに勝つ', () => {
    const x = run({ arb: true, id: 0x123 * 2 ** 18, ext: true, idB: 0x123 }, { count: 2 });
    expect(x.codes).toEqual([]);
    expect((x.got.frames as CanFrame[]).map((f) => f.parser.ext)).toEqual([false, true]);
    expect(wins({ id: 0x123, ext: false, data: [] }, { id: 0x123 * 2 ** 18, ext: true, data: [] })).toBe(true);
  });
  test('争いの表は、ビットごとの値と線の値(0が勝つ)を示す', () => {
    const rows = run({ arb: true }).tx.frames[0].tables![0].rows;
    for (const [, a, b, bus] of rows) expect(bus).toBe(a === '1' && b === '1' ? '1' : '0');
  });
});

describe('異常', () => {
  test.each([['bit', 'stuff'], ['stuff', 'stuff'], ['crc', 'crc'], ['form', 'form'], ['ack', 'ack']])('[CAN-15][CAN-16][CAN-17][CAN-19] %s を %s として見つけ、次のフレームから復帰する', (fault, code) => {
    const r0 = random(77);
    for (let n = 0; n < 60; n++) {
      const data = Array.from({ length: 1 + r0(8) }, () => 1 + r0(255));
      const r = run({ id: r0(2048), data }, { fault, from: 3, count: 7 });
      if (fault === 'bit') expect(r.codes).toHaveLength(1);
      else expect(r.codes, JSON.stringify(r.c)).toEqual([code]);
      expect(r.got.frames).toHaveLength(7);
      expect(r.got.frames.map((f) => f.ok)).toEqual([true, true, true, false, true, true, true]);
    }
  });
  test('ノードごとの見つけ方: ビット誤りは、Aがビット誤り、Bがスタッフエラーとして見つける', () => {
    const r = run({}, { fault: 'bit' });
    expect(node(r, 0, 'Aで起きたこと')).toBe('ビット誤り');
    expect(node(r, 0, 'Bで起きたこと')).toBe('スタッフエラー');
    expect(node(run({}, { fault: 'crc' }), 0, 'Aで起きたこと')).toBe('ACKなし');
    expect(node(run({}, { fault: 'stuff' }), 0, 'Bで起きたこと')).toBe('スタッフエラー');
    expect(node(run({}, { fault: 'form' }), 0, 'Bで起きたこと')).toBe('フォームエラー');
  });
  test('[CAN-10][CAN-11] エラーフラグは6〜12bit、エラーデリミタは8bit以上', () => {
    for (const fault of ['bit', 'stuff', 'crc', 'form', 'ack']) {
      const r = run({}, { fault, count: 2 });
      expect(verdict('CAN-10', r), fault).toBe('適合');
      expect(verdict('CAN-11', r), fault).toBe('適合');
    }
  });
  test('準拠チェック: 異常を起こした側の要件が不適合になり、受信側の判定は適合のまま', () => {
    const bad = (fault: string) => {
      const r = run({}, { fault });
      return Object.entries(can.measure(r.tx.signal, r.got, 0, r.rx)).filter(([id, m]) => judge(requirement(id), m, false).verdict === '不適合').map(([id]) => id);
    };
    expect(bad('crc')).toEqual(['CAN-07']);
    expect(bad('form')).toEqual(['CAN-08']);
    expect(bad('stuff')).toEqual(['CAN-06']);
    expect(bad('ack')).toEqual([]);
    expect(bad('bit')).toEqual([]);
  });
});

test('[CAN-06] 外からの乱れによるビット誤りを、送信側の違反と言わない', () => {
  const r0 = random(31);
  for (let n = 0; n < 300; n++) {
    const ext = r0(2) === 1;
    const r = run({ id: r0(ext ? 2 ** 29 : 2048), ext, data: Array.from({ length: r0(9) }, () => r0(256)), tec: r0(2) * 130 }, { fault: 'bit', count: 2 });
    const m = can.measure(r.tx.signal, r.got, 0, r.rx);
    const bad = Object.entries(m).filter(([id, v]) => judge(requirement(id), v, false).verdict === '不適合').map(([id]) => id);
    expect(bad, JSON.stringify(r.c)).toEqual([]);
  }
});

test('2台同時送信とACKなし: Bが送る番でも、Aを外してBがACKなしに気付く', () => {
  const r = run({ arb: true, id: 0x123, idB: 0x120 }, { fault: 'ack', count: 3 });
  expect(node(r, 0, 'Bで起きたこと')).toBe('ACKなし');
  expect(r.got.frames.map((f) => f.ok)).toEqual([false, true, true]);
  expect((r.got.frames as CanFrame[]).map((f) => f.parser.id)).toEqual([0x120, 0x120, 0x123]);
});

describe('誤りの計数(Bosch CAN 2.0 7章)', () => {
  const tec = (r: ReturnType<typeof run>) => r.tx.frames.map((_, i) => Number(node(r, i, 'A(送信側)TEC')));
  const rec = (r: ReturnType<typeof run>) => r.tx.frames.map((_, i) => Number(node(r, i, 'B REC')));
  test('[CAN-23] 送信の誤りで+8、成功で-1。受信側はエラーで+1、成功で-1', () => {
    const r = run({}, { fault: 'bit', from: 1, count: 12 });
    expect(tec(r)).toEqual([0, 8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0]);
    expect(rec(r)).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('[CAN-23] 先に誤りを見つけた受信側は、自分のフラグの直後にドミナントを見て、さらに+8', () => {
    // スタッフエラーはBが先に見つける。Aのフラグは1bit遅れて終わる
    const r = run({}, { fault: 'stuff', count: 2 });
    expect(rec(r)).toEqual([9, 8]);
    expect(tec(r)).toEqual([8, 7]);
  });
  test('[CAN-20] TEC 128でエラーパッシブになり、127に戻るとアクティブになる', () => {
    const r = run({ tec: 119 }, { fault: 'bit', from: 0, length: 2, count: 12 });
    expect(tec(r).slice(0, 3)).toEqual([127, 135, 134]);
    expect(r.tx.frames.map((_, i) => node(r, i, 'Aの状態'))).toEqual(['エラーアクティブ', ...Array(8).fill('エラーパッシブ'), 'エラーアクティブ', 'エラーアクティブ', 'エラーアクティブ']);
  });
  test('[CAN-20] 128になる誤りではアクティブ、その次からはパッシブエラーフラグを出す', () => {
    const r = run({ tec: 120 }, { fault: 'ack', from: 0, length: 2, count: 2 });
    const names = r.tx.frames.map((f) => f.segments.map((s) => s.name));
    expect(names[0]).toContain('エラーフラグ');
    expect(names[1]).toContain('パッシブエラーフラグ');
    expect(names[1]).toContain('送信休止');
  });
  test('ACKなしが続いても、TECは128で止まり、バスオフにならない', () => {
    const r = run({}, { fault: 'ack', from: 0, length: 40, count: 40 });
    expect(tec(r).slice(0, 17)).toEqual([...Array(16)].map((_, i) => (i + 1) * 8).concat(128));
    expect(tec(r).at(-1)).toBe(128);
    expect(node(r, 39, 'Aの状態')).toBe('エラーパッシブ');
    expect(r.got.frames).toHaveLength(40);
    expect(new Set(r.codes)).toEqual(new Set(['ack']));
  });
  test('[CAN-21][CAN-22] ビット誤りが32回続くとバスオフになり、リセッシブ11bitを128回見て復帰する', () => {
    const r = run({}, { fault: 'bit', from: 0, length: 32, count: 34 });
    expect(tec(r)[30]).toBe(248);
    expect(node(r, 31, 'Aで起きたこと')).toBe('ビット誤り、バスオフになった、バスオフから復帰');
    expect(tec(r).slice(31)).toEqual([0, 0, 0]);
    const off = r.tx.frames[31].segments.find((s) => s.name === 'バスオフ')!;
    expect((off.end - off.start) / 2).toBeGreaterThanOrEqual(128 * 11);
    expect(r.got.frames.slice(-2).every((f) => f.ok)).toBe(true);
  });
  test('[CAN-23] 順番争いの間、1で送ったスタッフビットが0に見えたときは、TECを増やさない(規則3の例外2)', () => {
    const wire = buildCan({ id: 1, ext: false, data: [] }).wire;
    const at = wire.findIndex((b) => b.stuff);
    const n = new Node('A', 40);
    n.begin(wire);
    for (let i = 0; i < at; i++) n.sample(wire[i].bit);
    expect(wire[at].bit).toBe(1);
    n.sample(0);
    expect([n.tec, n.state, n.events]).toEqual([40, 'flag', ['スタッフエラー']]);
  });
  test.each([[255, 'エラーパッシブ'], [256, 'バスオフ']])('[CAN-21] TEC %i の状態は %s', (value, status) => {
    const n = new Node('A', value - 8);
    n.begin(buildCan({ id: 1, ext: false, data: [] }).wire);
    n.sample(1);
    expect([n.tec, n.status]).toEqual([value, status]);
  });
  test('[CAN-22] 復帰は、ちょうど128回目。途中のドミナントは、その並びだけを数え直す', () => {
    const n = new Node('A', 248);
    n.begin(buildCan({ id: 1, ext: false, data: [] }).wire);
    n.sample(1);
    for (let i = 0; i < 128 * 11 - 1; i++) n.sample(1);
    expect(n.status).toBe('バスオフ');
    n.sample(0);
    for (let i = 0; i < 10; i++) n.sample(1);
    expect(n.status).toBe('バスオフ');
    n.sample(1);
    expect([n.status, n.tec]).toEqual(['エラーアクティブ', 0]);
  });
  test.each([[1, 0], [127, 126], [128, 119], [135, 119], [0, 0]])('[CAN-18] REC %i で受信に成功すると %i になる', (before, after) => {
    const a = new Node('A');
    const b = new Node('B', 0, before);
    attempt(a, b, { a: buildCan({ id: 1, ext: false, data: [5] }).wire, b: null }, { nominal: 2, data: 2, sample: 0.8, sampleData: 0.8 });
    expect(b.rec).toBe(after);
  });
});

describe('境界値', () => {
  /** 差動電圧を指定して、手で組んだビット列から波形を作る */
  const wave = (bits: Bit[], dom: number, rec: number, us = 2): Signal => {
    const h: [number, number][] = [[0, 2.5]];
    const l: [number, number][] = [[0, 2.5]];
    bits.forEach((b, i) => {
      const d = b ? rec : dom;
      h.push([20 + i * us, 2.5 + d / 2]);
      l.push([20 + i * us, 2.5 - d / 2]);
    });
    const end = 20 + bits.length * us;
    h.push([end, 2.5]);
    l.push([end, 2.5]);
    return { traces: [{ name: 'CANH', points: h }, { name: 'CANL', points: l }], end: end + 100 };
  };
  const bits = buildCan({ id: 0x2a5, ext: false, data: [0x5a] }).wire.map((b) => (b.field === 'ack' ? 0 : b.bit));
  test.each([[0.9, 0.5, true], [0.89, 0, false], [2, 0.51, false], [0.91, 0.49, true]])('[CAN-13][CAN-14] ドミナント %f V、リセッシブ %f V を読めるかは %s', (dom, rec, ok) => {
    const got = receiveCan(wave(bits, dom, rec), { baud: 500000, sample: 0.8 });
    expect(got.frames.length === 1 && got.frames[0].ok).toBe(ok);
  });
  test.each([[1.5, 0.05, '適合', '適合'], [1.49, 0.06, '不適合', '不適合'], [3, -0.5, '適合', '適合'], [3.01, -0.51, '不適合', '不適合']])('[CAN-02][CAN-05] 出力 %f V / %f V は %s / %s', (dom, rec, a, b) => {
    const s = wave(bits, dom, rec);
    const rx = { rxBaud: 500, rxSample: 80 };
    const m = can.measure(s, can.receive(s, rx), 0, rx);
    expect(judge(requirement('CAN-02'), m['CAN-02'], false).verdict).toBe(a);
    expect(judge(requirement('CAN-05'), m['CAN-05'], false).verdict).toBe(b);
  });
  test('[CAN-03][CAN-04] 代表値のCANH 3.5V、CANL 1.5Vは適合', () => {
    expect([verdict('CAN-03', run()), verdict('CAN-04', run())]).toEqual(['適合', '適合']);
  });
  test('[CAN-06][CAN-15] 同じ値は5bitまで。6bit目でスタッフエラーになる', () => {
    const wire = buildCan({ id: 0, ext: false, data: [] }).wire.map((b) => b.bit);
    expect(wire.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 1]);
    const broken = [...wire];
    broken[5] = 0;
    const got = receiveCan(wave(broken, 2, 0), { baud: 500000, sample: 0.8 });
    expect(got.frames[0].issues[0].code).toBe('stuff');
    expect(got.frames[0].parser.log).toHaveLength(6);
  });
  test.each([[1000, 0, '適合'], [1000, 0.1, '不適合'], [125, 0, '適合']])('[CAN-01] %ikbit/s でずれ %f%% は %s', (baud, baudError, v) => {
    expect(verdict('CAN-01', run({ baud, baudError }))).toBe(v);
  });
  test('[CAN-09] 間隔は3bit以上。2bitなら不適合', () => {
    const one = buildCan({ id: 0x555, ext: false, data: [0xaa] }).wire.map((b) => (b.field === 'ack' ? 0 : b.bit)) as Bit[];
    for (const [n, v] of [[2, '不適合'], [3, '適合'], [4, '適合']] as const) {
      const s = wave([...one, ...(Array(n).fill(1) as Bit[]), ...one], 2, 0);
      const rx = { rxBaud: 500, rxSample: 80 };
      const got = can.receive(s, rx);
      expect(got.frames).toHaveLength(2);
      expect(judge(requirement('CAN-09'), can.measure(s, got, 0, rx)['CAN-09'], false).verdict).toBe(v);
    }
  });
  test('[CAN-12] データ0byteと8byteを受信できる', () => {
    for (const n of [0, 8]) expect(verdict('CAN-12', run({ data: Array(n).fill(0) }))).toBe('適合');
  });
  test('[CAN-08][CAN-17] 正常なフレームでは、固定の区間とACKが適合する', () => {
    for (const id of ['CAN-08', 'CAN-17', 'CAN-06', 'CAN-07']) expect(verdict(id, run()), id).toBe('適合');
  });
  test('受信側の速さの設定が違うと、正しく受信できない', () => {
    expect(run({ rxSame: false, rxBaud: 250 }, { count: 2 }).got.frames.every((f) => f.ok)).toBe(false);
  });
});
