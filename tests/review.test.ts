// 第三者検査(docs/review.md)で足した、方式をまたぐテスト
import { expect, test } from 'vitest';
import { requirement } from '../src/core/requirements';
import { crc4 } from '../src/protocols/sent/crc';
import { buildCan } from '../src/protocols/can/frame';
import { Parser } from '../src/protocols/can/parser';
import { checksum, pid } from '../src/protocols/lin/calc';

// 期待値は、検査の依頼に書かれた値。検査側の別の計算でも確かめた
test.each([[[7, 15, 0, 8, 10, 3], 15, 210], [[8, 0, 0, 0, 0, 1], 6, 167], [[10, 5, 12], 0, 143]])('[SENT-09] データ %j のCRCは %i、全長 %i tick', (data, crc, ticks) => {
  expect(crc4(data)).toBe(crc);
  expect(56 + 12 + data.reduce((a, v) => a + 12 + v, 0) + 12 + crc).toBe(ticks);
});
test('[LIN-05][LIN-08] 検査の計算例', () => {
  expect([0x10, 0x23, 0x3b].map(pid)).toEqual([0x50, 0xa3, 0xfb]);
  expect(checksum([0x12, 0x34, 0xff, 0x80], 0x10, 'classic')).toBe(0x39);
  expect(checksum([0x12, 0x34, 0xff, 0x80], 0x23, 'enhanced')).toBe(0x95);
});
test.each([[0x123, [0x11, 0x22], 0x04b7, 2, 62], [0, [], 0, 6, 50], [0x555, [0xff, 0], 0x40bd, 4, 64]])('[CAN-06][CAN-07] ID %i データ %j の検査の計算例', (id, data, crc, stuff, bits) => {
  const b = buildCan({ id, ext: false, data });
  expect([b.crc, b.wire.filter((w) => w.stuff).length, b.wire.length]).toEqual([crc, stuff, bits]);
});
test('[CAN-08][CAN-17] ACKデリミタとEOFの1〜6bit目がドミナントなら、フォームエラーにする', () => {
  const wire = buildCan({ id: 0x155, ext: false, data: [1] }).wire;
  const eof = wire.findIndex((b) => b.field === 'eof');
  for (let at = eof - 1; at < eof + 7; at++) {
    const p = new Parser();
    for (const [i, b] of wire.entries()) if (p.push(b.field === 'ack' || i === at ? 0 : b.bit) !== 'more') break;
    // 受信側は、EOFの最後の1bitを見ない
    if (at === eof + 6) expect(p.error).toBeNull();
    else expect(p.error, `${at - eof}`).toEqual({ code: 'form', field: at < eof ? 'ackdel' : 'eof' });
  }
});
test('出典: Low時間の下限を書いた資料は1つだけなので、「公開資料で確認」にしない', () => {
  const r = requirement('SENT-08');
  expect(r.status).toBe('single');
  expect(r.sources.map((s) => s.title).join()).toContain('AN4856');
});
