import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { judge, requirement } from '../src/core/requirements';
import { SINGLE, type Config, type Run } from '../src/core/types';
import { buildCan, crcBits, FD_LENGTHS, fdCrc, fromBits, stuffCode, toBits, type Bit } from '../src/protocols/can/frame';
import { bitText, can } from '../src/protocols/can';
import { Parser } from '../src/protocols/can/parser';
import type { CanFrame } from '../src/protocols/can/receive';
import { canfd, compare, duration } from '../src/protocols/canfd';
import { random } from './random';

const run = (patch: Partial<Config> = {}, r: Partial<Run> = {}) => {
  const c = { ...canfd.defaults, ...patch } as Config;
  const tx = canfd.transmit(c, { ...SINGLE, ...r });
  const rx = canfd.rxSettings(c);
  const got = canfd.receive(tx.signal, rx);
  return { c, tx, rx, got, frames: got.frames as CanFrame[], first: got.frames[0] as CanFrame, codes: got.frames.flatMap((f) => f.issues).map((x) => x.code) };
};
const verdict = (id: string, r: ReturnType<typeof run>, frame = 0) => judge(requirement(id), canfd.measure(r.tx.signal, r.got, frame, r.rx)[id], false).verdict;
const node = (r: ReturnType<typeof run>, frame: number, label: string) => r.tx.frames[frame].nodes!.find((n) => n.label === label)!.text;
const text = (bits: { bit: number }[]) => bits.map((b) => b.bit).join('');
const bytes = (r: (n: number) => number, n: number) => Array.from({ length: n }, () => (r(3) ? r(256) : [0, 0xff][r(2)]));
const parse = (bits: Bit[]) => {
  const p = new Parser(true);
  for (const b of bits) if (p.push(b) !== 'more') break;
  return p;
};
/** 8bitずつ表を引く計算。ビット単位の計算と比べるため、別に書いた */
function crcTable(data: number[], width: number, poly: number, init: number) {
  const mask = 2 ** width - 1;
  const table = Array.from({ length: 256 }, (_, i) => {
    let r = i * 2 ** (width - 8);
    for (let k = 0; k < 8; k++) r = r >= 2 ** (width - 1) ? ((r * 2) & mask) ^ poly : r * 2;
    return r;
  });
  return data.reduce((r, b) => ((r << 8) & mask) ^ table[((r >>> (width - 8)) ^ b) & 255], init);
}

describe('計算例', () => {
  test('多項式だけの確認: "123456789" を初期値0で計算する', () => {
    const bits = [...'123456789'].flatMap((c) => toBits(c.charCodeAt(0), 8));
    expect(crcBits(bits, 17, 0x1685b, 0)).toBe(0x04f03);
    expect(crcBits(bits, 21, 0x102899, 0)).toBe(0x0ed841);
  });
  test('[FD-10] ビット単位と表引きの計算が一致する(CRC17、CRC21、ISO版の初期値)', () => {
    const r = random(3);
    for (let n = 0; n < 1000; n++) {
      const data = bytes(r, 1 + r(70));
      const { width, poly, init } = fdCrc(r(2) ? 16 : 20);
      expect(crcBits(data.flatMap((b) => toBits(b, 8)), width, poly, init)).toBe(crcTable(data, width, poly, init));
    }
  });
  test('[FD-08][FD-09][FD-10] 手計算 1: ID 0x001、データなし', () => {
    const b = buildCan({ id: 1, ext: false, data: [], fd: true, brs: true });
    expect(b.sc).toEqual({ count: 2, code: 0b0110 });
    expect(b.crc).toBe(0x0c3ff);
    expect(bitText(b.wire.slice(0, 24))).toBe('00000[1]00000[1]010010100000');
    expect(bitText(b.wire.filter((w) => w.field === 'sc' || w.field === 'crc'))).toBe('{1}0110{1}0110{1}0001{0}1111{0}1111{0}1');
  });
  test('[FD-10] 手計算 2: ID 0x123、データ 00 00 00', () => {
    const b = buildCan({ id: 0x123, ext: false, data: [0, 0, 0], fd: true, brs: true });
    expect([b.sc!.count, b.sc!.code, b.crc]).toEqual([4, 0b1100, 0x1d3c2]);
  });
  test('[FD-08] Stuff Countは、隣と1bitだけ違うグレイコードと偶数パリティ', () => {
    expect(Array.from({ length: 9 }, (_, n) => stuffCode(n))).toEqual([0b0000, 0b0011, 0b0110, 0b0101, 0b1100, 0b1111, 0b1010, 0b1001, 0b0000]);
  });
  const external = JSON.parse(readFileSync('tests/fixtures/canfd-molinaro.json', 'utf8')) as { id: number; ext: boolean; brs: boolean; esi: boolean; data: number[]; crc: number; stuffCount: number; bits: string }[];
  test('[FD-07][FD-08][FD-09][FD-10][FD-13] 外部の実装の64フレームと、線の上のビット列が一致する', () => {
    expect(external).toHaveLength(64);
    expect(new Set(external.map((f) => f.data.length)).size).toBeGreaterThan(10);
    for (const f of external) {
      const b = buildCan({ ...f, fd: true });
      expect(b.crc).toBe(f.crc);
      expect(b.sc!.code).toBe(stuffCode(f.stuffCount));
      // 送信側が出すACKスロットは1。外部の記録がどちらでも、ほかのビットは同じ
      const ack = b.wire.findIndex((w) => w.field === 'ack');
      const mine = text(b.wire);
      expect(mine.slice(0, ack)).toBe(f.bits.slice(0, ack));
      expect(mine.slice(ack + 1)).toBe(f.bits.slice(ack + 1, mine.length));
      expect(f.bits.slice(mine.length)).toMatch(/^1*$/);
    }
  });
  test('外部の実装 canhack(8byte以下)とも、CRCが一致する。データの最後で5bit続くフレームは、既知の違い', () => {
    const list = JSON.parse(readFileSync('tests/fixtures/can-canhack.json', 'utf8')).fd as { id: number; ext: boolean; brs: boolean; esi: boolean; data: number[]; bits: string; crc: number }[];
    let same = 0;
    for (const f of list) {
      const b = buildCan({ ...f, fd: true });
      const before = text(b.wire.slice(0, b.wire.findIndex((w) => w.field === 'sc')));
      if (/(.)\1{4}$/.test(before)) continue;
      expect(b.crc).toBe(f.crc);
      const ack = b.wire.findIndex((w) => w.field === 'ack');
      expect(text(b.wire).slice(0, ack)).toBe(f.bits.slice(0, ack));
      same++;
    }
    expect(same).toBeGreaterThan(30);
  });
});

test('往復: ランダムな1200件を、波形だけから復号できる', () => {
  const r = random(41);
  for (let n = 0; n < 1200; n++) {
    const ext = r(2) === 1;
    const id = ext ? r(2 ** 29) : r(2048);
    const data = bytes(r, FD_LENGTHS[r(16)]);
    const baud = [125, 250, 500, 1000][r(4)];
    const dataBaud = [1000, 2000, 5000, 8000][r(4)];
    // 時計のずれは、次に合わせ直すまで(最大で約6bit)たまる。データ区間の1bitの2割までにする。それ以上は実物でも読めない
    const drift = Math.min(0.2, (100 * 0.2 * baud) / (6 * dataBaud));
    const x = run({ id, ext, data, brs: r(4) > 0, baud, dataBaud, sample: 70 + r(16), sampleData: 65 + r(16), baudError: ((r(5) - 2) / 2) * drift, tec: r(2) * 130 });
    expect(x.codes, JSON.stringify(x.c)).toEqual([]);
    expect(x.frames).toHaveLength(1);
    const p = x.first.parser;
    expect([p.fd, p.id, p.ext, p.brs, p.esi, p.data]).toEqual([true, id, ext, x.c.brs, x.c.tec === 130, data]);
  }
});

describe('速さの切り替え', () => {
  test('[FD-15] BRSとCRCデリミタは、サンプル点の前後で速さが違う(手計算: 1.7us、0.8us)', () => {
    const { tx } = run();
    const len = (name: string) => {
      const s = tx.frames[0].segments.find((x) => x.name === name)!;
      return s.end - s.start;
    };
    expect(len('BRS')).toBeCloseTo(2 * 0.8 + 0.5 * 0.2, 6);
    expect(len('ESI')).toBeCloseTo(0.5, 6);
    expect(len('CRCデリミタ')).toBeCloseTo(0.5 * 0.8 + 2 * 0.2, 6);
    expect(len('ACK')).toBeCloseTo(2, 6);
    expect(len('EOF')).toBeCloseTo(14, 6);
  });
  test('[FD-01][FD-02] 波形から、2つの速さを別々に測る', () => {
    const { first } = run({ data: Array(16).fill(0x55), dataBaud: 5000 });
    expect(1000 / first.bitUs!).toBeCloseTo(500, 6);
    expect(1000 / first.dataUs!).toBeCloseTo(5000, 6);
  });
  test('計算した時間と、波形の長さが一致する', () => {
    const r = run({ data: Array(64).fill(7) });
    const wire = buildCan({ id: 0x123, ext: false, data: Array(64).fill(7), fd: true, brs: true }).wire;
    const eof = r.tx.frames[0].segments.find((s) => s.name === 'EOF')!;
    expect(eof.end - r.tx.frames[0].start).toBeCloseTo(duration(wire, { nominal: 2, sample: 0.8, data: 0.5, sampleData: 0.8 }), 6);
  });
  test('受信側のデータ区間の速さが違うと読めず、合わせると読める', () => {
    expect(run({ rxSame: false, rxData: 5000 }).got.frames.every((f) => f.ok)).toBe(false);
    expect(run({ rxSame: false }).codes).toEqual([]);
  });
  test('CANとの比較: 64byteは、CANで8フレーム、CAN FDで1フレーム', () => {
    const t = compare(canfd.defaults, { id: 0x123, ext: false, data: Array(64).fill(0x5a) });
    expect(t.rows[0]).toEqual(['フレームの数', '8', '1']);
    // 0x5aではスタッフビットがデータに入らない。CAN: 44 + 64 + スタッフ + 3 を8回、500kbit/s
    expect(Number(t.rows[2][1].replace('us', ''))).toBeGreaterThan(8 * (44 + 64 + 3) * 2 - 1);
    expect(Number(t.rows[2][2].replace('us', ''))).toBeLessThan(400);
  });
  test('同じ線でCANのフレームも読める', () => {
    const r = run({ fd: false, data: [1, 2, 3] });
    expect([r.codes, r.first.parser.fd, r.first.parser.data]).toEqual([[], false, [1, 2, 3]]);
  });
});

test('順番争い: ランダムな300組で、IDの小さいほうが勝ち、負けたほうは次に送る', () => {
  const r = random(9);
  for (let n = 0; n < 300; n++) {
    const [id, idB] = [r(2048), r(2048)];
    if (id === idB) continue;
    const x = run({ arb: true, id, idB }, { count: 2 });
    expect(x.codes).toEqual([]);
    expect(x.frames.map((f) => f.parser.id)).toEqual([Math.min(id, idB), Math.max(id, idB)]);
  }
});

describe('異常', () => {
  const FAULTS = [['bit', ''], ['stuff', 'stuff'], ['count', 'crc'], ['fixed', 'form'], ['crc', 'crc'], ['form', 'form'], ['ack', 'ack']];
  test.each(FAULTS)('[FD-21][FD-22][FD-23][FD-24][FD-25] %s を %s として見つけ、次のフレームから復帰する', (fault, code) => {
    const r0 = random(55);
    for (let n = 0; n < 60; n++) {
      const data = Array.from({ length: FD_LENGTHS[1 + r0(15)] }, () => 1 + r0(255));
      const r = run({ id: r0(2048), data, brs: r0(3) > 0, dataBaud: [1000, 2000, 5000, 8000][r0(4)], tec: r0(2) * 100 }, { fault, from: 3, count: 7 });
      expect(r.frames.map((f) => f.ok), `${fault} ${JSON.stringify(r.c)}`).toEqual([true, true, true, false, true, true, true]);
      if (code) expect(r.codes, JSON.stringify(r.c)).toEqual([code]);
    }
  });
  // Bosch CAN 2.0 6.2: CRCの誤りのフラグはACKデリミタの後。Aが先にACKなしのフラグを出すので、BはACKデリミタの形の誤りも見る
  test('ノードごとの見つけ方', () => {
    expect([node(run({}, { fault: 'fixed' }), 0, 'Bで起きたこと'), node(run({}, { fault: 'count' }), 0, 'Bで起きたこと'), node(run({}, { fault: 'count' }), 0, 'Aで起きたこと')]).toEqual(['フォームエラー', 'CRC不一致、フォームエラー', 'ACKなし']);
  });
  test('[FD-17][FD-18] エラーフラグは元の速さで6〜12bit、エラーデリミタは8bit以上', () => {
    const r0 = random(6);
    for (const [fault] of FAULTS) {
      for (let n = 0; n < 30; n++) {
        const r = run({ data: Array.from({ length: FD_LENGTHS[1 + r0(15)] }, () => r0(256)), dataBaud: [1000, 2000, 5000][r0(3)] }, { fault, count: 2 });
        expect([verdict('FD-17', r), verdict('FD-18', r)], `${fault} ${JSON.stringify(r.c)}`).toEqual(['適合', '適合']);
      }
    }
  });
  test('準拠チェック: 異常を起こした側の要件だけが不適合になる', () => {
    const bad = (fault: string, patch: Partial<Config> = {}) => {
      const r = run(patch, { fault });
      return Object.entries(canfd.measure(r.tx.signal, r.got, 0, r.rx)).filter(([id, m]) => judge(requirement(id), m, false).verdict === '不適合').map(([id]) => id);
    };
    expect(bad('crc')).toEqual(['FD-10']);
    expect(bad('count')).toEqual(['FD-08']);
    expect(bad('fixed')).toEqual(['FD-09']);
    expect(bad('form')).toEqual(['FD-11']);
    expect(bad('ack')).toEqual([]);
    expect(bad('bit')).toEqual([]);
    expect(bad('stuff', { brs: false, data: Array(8).fill(0) })).toEqual(['FD-07']);
  });
  test('[FD-14] TECが128以上のノードは、ESIを1にする', () => {
    expect([127, 128].map((tec) => run({ tec }).first.parser.esi)).toEqual([false, true]);
  });
  test('[FD-26] ビット誤りが32回続くとバスオフになり、復帰する。ACKなしだけならTECは128で止まる', () => {
    const r = run({}, { fault: 'bit', from: 0, length: 32, count: 34 });
    expect(node(r, 30, 'A(送信側)TEC')).toBe('248');
    expect(node(r, 31, 'Aで起きたこと')).toContain('バスオフから復帰');
    expect(r.frames.slice(-2).every((f) => f.ok)).toBe(true);
    const x = run({}, { fault: 'ack', from: 0, length: 40, count: 40 });
    expect(node(x, 39, 'A(送信側)TEC')).toBe('128');
  });
});

test('[FD-09][FD-22] ビット誤りを、送信側の固定スタッフビットの違反と言わない', () => {
  const r0 = random(91);
  for (let n = 0; n < 300; n++) {
    const r = run({ id: r0(2048), data: bytes(r0, FD_LENGTHS[r0(16)]), brs: r0(3) > 0, dataBaud: [1000, 2000, 5000][r0(3)], tec: r0(2) * 130 }, { fault: 'bit', count: 2 });
    const bad = Object.entries(canfd.measure(r.tx.signal, r.got, 0, r.rx)).filter(([id, v]) => judge(requirement(id), v, false).verdict === '不適合').map(([id]) => id);
    expect(bad, JSON.stringify(r.c)).toEqual([]);
  }
});

test('画面に出すスタッフビットの数は、Stuff Countで数えた数と同じ(固定スタッフビットを含めない)', () => {
  const r = run();
  const count = r.first.parser.sc!.count;
  expect(count).toBe(2);
  expect(r.first.trend[0].text).toBe(`${count}個`);
  expect(canfd.measure(r.tx.signal, r.got, 0, r.rx)['FD-07'][0].text).toBe(`スタッフビット ${count}個、違反なし`);
});

describe('境界値', () => {
  test.each([[16, 17, 6], [20, 21, 7]])('[FD-09][FD-10] データ%ibyteはCRC%i、固定スタッフビット%i個', (n, width, fixed) => {
    const wire = buildCan({ id: 5, ext: false, data: Array(n).fill(9), fd: true }).wire;
    expect(wire.filter((b) => b.field === 'crc' && !b.fixed)).toHaveLength(width);
    expect(wire.filter((b) => b.fixed)).toHaveLength(fixed);
    expect(verdict('FD-10', run({ data: Array(n).fill(9) }))).toBe('適合');
  });
  test('[FD-13] DLC 0〜15のすべてで、データの長さが合う', () => {
    FD_LENGTHS.forEach((n, dlc) => {
      const r = run({ data: Array(n).fill(0xa5) });
      expect([r.first.parser.dlc, r.first.parser.data.length, verdict('FD-13', r)]).toEqual([dlc, n, '適合']);
    });
  });
  test.each([9, 10, 15, 17, 63, 65])('[FD-13] 決まりにない長さ %ibyteは、送れないと知らせる', (n) => {
    expect(canfd.check({ ...canfd.defaults, data: Array(n).fill(0) })).toContain('送れる長さ');
  });
  test('[FD-07] データの最後で5bit続いても、動的スタッフビットは入れない。固定スタッフビットが反対の値になる', () => {
    const wire = buildCan({ id: 0x555, ext: false, data: [0xe0], fd: true }).wire;
    const sc = wire.findIndex((b) => b.field === 'sc');
    expect(text(wire.slice(sc - 6, sc + 1))).toBe('1000001');
    expect([wire[sc - 1].stuff, wire[sc].fixed]).toEqual([undefined, true]);
    expect(run({ id: 0x555, data: [0xe0] }).codes).toEqual([]);
  });
  test('[FD-08] 動的スタッフビットが7、8、9個でも、余りで正しく送る', () => {
    // 0が続くデータの長さを変えて、7、8、9個ちょうどのフレームを探す
    const codes = new Map<number, number>();
    for (const n of FD_LENGTHS.slice(0, 10))
      for (const id of [0x555, 0x155, 0x001]) {
        const r = run({ id, data: Array(n).fill(0) });
        expect(r.codes).toEqual([]);
        codes.set(r.first.parser.sc!.count, r.first.parser.sc!.got);
      }
    // 余り7、0、1のグレイコード(100、000、001)と偶数パリティ
    expect([7, 8, 9].map((x) => codes.get(x))).toEqual([0b1001, 0b0000, 0b0011]);
  });
  test('[FD-12] resが1なら、フォームエラーにする', () => {
    const wire = buildCan({ id: 0x155, ext: false, data: [1], fd: true }).wire.map((b) => b.bit);
    const res = buildCan({ id: 0x155, ext: false, data: [1], fd: true }).wire.findIndex((b) => b.field === 'res');
    expect(parse(wire).error?.code).not.toBe('form');
    wire[res] = 1;
    expect(parse(wire).error).toEqual({ code: 'form', field: 'res' });
    expect(verdict('FD-12', run())).toBe('適合');
  });
  test('[FD-09][FD-22] 固定スタッフビットは、どの1個が違ってもフォームエラーになる', () => {
    const wire = buildCan({ id: 0x155, ext: false, data: Array(20).fill(0x3c), fd: true }).wire;
    const at = wire.map((b, i) => (b.fixed ? i : -1)).filter((i) => i >= 0);
    expect(at).toHaveLength(7);
    for (const i of at) {
      const bits = wire.map((b) => b.bit);
      bits[i] = (1 - bits[i]) as Bit;
      expect(parse(bits).error).toEqual({ code: 'form', field: 'fsb' });
    }
  });
  test('[FD-23] Stuff CountとCRCの、どの1bitが違っても受け入れない', () => {
    const wire = buildCan({ id: 0x155, ext: false, data: [0x3c, 0], fd: true }).wire;
    wire.forEach((b, i) => {
      if ((b.field !== 'sc' && b.field !== 'crc') || b.fixed) return;
      const bits = wire.map((x) => x.bit);
      bits[i] = (1 - bits[i]) as Bit;
      const p = parse(bits);
      expect(p.crcOk && !p.error).toBe(false);
    });
  });
  test('ISO版とBosch版: 初期値0で計算したCRCは受け入れない', () => {
    const b = buildCan({ id: 0x155, ext: false, data: [1], fd: true });
    const old = crcBits(b.covered, 17, 0x1685b, 0);
    expect(old).not.toBe(b.crc);
    const crcOf = (value: number) => {
      const built = buildCan({ id: 0x155, ext: false, data: [1], fd: true }, { crc: b.crc ^ value });
      return parse(built.wire.map((w) => w.bit)).error;
    };
    expect(crcOf(b.crc)).toBeNull();
    expect(crcOf(old)).toEqual({ code: 'crc', field: 'crc' });
  });
  test('[FD-03][FD-04][FD-05][FD-06][FD-19][FD-20][FD-11][FD-16] 正常なフレームは適合する', () => {
    const r = run({}, { count: 2 });
    for (const id of ['01', '03', '04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '16', '19', '20', '21', '22', '23', '24', '25']) expect(verdict(`FD-${id}`, r), id).toBe('適合');
  });
  test('CANのフレームを送る設定では、CAN FDにしかない異常を選べない。選べる異常は、必ず起きる', () => {
    const c = { ...canfd.defaults, fd: false, data: [0x11, 0x22] } as Config;
    const list = (x: Config) => canfd.faults.filter((f) => !f.show || f.show(x)).map((f) => f.id);
    expect(list(canfd.defaults)).toEqual(['bit', 'stuff', 'count', 'fixed', 'crc', 'form', 'ack']);
    expect(list(c)).toEqual(['bit', 'stuff', 'crc', 'form', 'ack']);
    for (const fault of list(c)) expect(run(c, { fault }).codes, fault).not.toEqual([]);
  });
  test('ビット誤りの説明は、データに1が無いときの場所(CRC)にも合っている', () => {
    for (const data of [[], [0, 0]]) {
      const [bad, good] = [run({ data }, { fault: 'bit' }), run({ data })];
      const [a, b] = [bad.tx.signal.traces[0].points, good.tx.signal.traces[0].points];
      const at = a.findIndex((p, i) => String(p) !== String(b[i]));
      const t = Math.min(a[at][0], b[at][0]);
      expect(good.tx.frames[0].segments.find((s) => t >= s.start - 1e-6 && t < s.end)!.name).toBe('CRC');
    }
    for (const p of [can, canfd]) expect(p.faults.find((f) => f.id === 'bit')!.what).toContain('CRC');
  });
  test('設定の誤り: CANの8byte超え、データ区間が遅い', () => {
    expect(canfd.check({ ...canfd.defaults, fd: false })).toContain('8byteまで');
    expect(canfd.check({ ...canfd.defaults, baud: 1000, dataBaud: 500 })).toContain('以上');
    expect(canfd.check({ ...canfd.defaults, baud: 500, dataBaud: 500 })).toBeNull();
  });
});
