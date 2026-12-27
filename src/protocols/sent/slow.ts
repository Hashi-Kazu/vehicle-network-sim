import { crc4, crc6, type CrcMode } from './crc';

export type SlowMode = 'none' | 'short' | 'enhanced12' | 'enhanced16';
export const SLOW_LENGTH = { none: 0, short: 16, enhanced12: 18, enhanced16: 18 };

const bits = (v: number, n: number) => Array.from({ length: n }, (_, i) => (v >> (n - 1 - i)) & 1);
const value = (b: number[]) => b.reduce((a, x) => a * 2 + x, 0);
/** フレーム7〜18の bit2 と bit3 を、フレームごとに bit2、bit3 の順で並べる */
const interleave = (b2: number[], b3: number[]) => b2.slice(6).flatMap((x, i) => [x, b3[i + 6]]);

/** 1つのメッセージを、フレームごとの [bit3, bit2] に分ける */
export function encodeSlow(mode: SlowMode, id: number, data: number, crcMode: CrcMode = 'recommended'): [number, number][] {
  if (mode === 'none') return [];
  if (mode === 'short') {
    const crc = crc4([id & 15, (data >> 4) & 15, data & 15], crcMode);
    const b2 = [...bits(id, 4), ...bits(data, 8), ...bits(crc, 4)];
    return b2.map((b, i) => [i === 0 ? 1 : 0, b]);
  }
  const wide = mode === 'enhanced16';
  const high = wide ? bits(id, 4) : bits(id >> 4, 4);
  const low = wide ? bits(data >> 12, 4) : bits(id & 15, 4);
  const b3 = [1, 1, 1, 1, 1, 1, 0, wide ? 1 : 0, ...high, 0, ...low, 0];
  const body = bits(data & 0xfff, 12);
  const b2 = [...bits(crc6(interleave([0, 0, 0, 0, 0, 0, ...body], b3)), 6), ...body];
  return b3.map((b, i) => [b, b2[i]]);
}

export interface SlowMessage {
  mode: Exclude<SlowMode, 'none'>;
  id: number;
  data: number;
  crc: number;
  expected: number;
  ok: boolean;
}

/** 受け取ったステータスニブルをためて、メッセージがそろったら取り出す */
export class SlowAssembler {
  private seen: [number, number][] = [];
  constructor(private crcMode: CrcMode) {}

  /** 途中のフレームに異常があったら、集めた分を捨てる */
  reset() {
    this.seen = [];
  }

  push(status: number): SlowMessage | null {
    this.seen.push([(status >> 3) & 1, (status >> 2) & 1]);
    if (this.seen.length > 18) this.seen.shift();
    return this.enhanced() ?? this.short();
  }

  /** いま何フレーム目か。始まりの印を見つけるまでは null */
  progress(): { mode: 'short' | 'enhanced' | 'unknown'; done: number } | null {
    const b3 = this.seen.map((x) => x[0]);
    const mark = b3.lastIndexOf(1);
    if (mark < 0) return null;
    // 1が6個続いたらEnhanced。それより後の1は、IDやデータの一部かもしれない
    const start = b3.findIndex((_, i) => b3.slice(i, i + 7).join('') === '1111110');
    if (start >= 0 && b3.length - start < 18) return { mode: 'enhanced', done: b3.length - start };
    let run = 0;
    for (let i = b3.length - 1; i >= 0 && b3[i]; i--) run++;
    if (run > 0) return { mode: run > 1 ? 'enhanced' : 'unknown', done: run };
    return b3.length - mark < 16 && !b3[mark - 1] ? { mode: 'short', done: b3.length - mark } : null;
  }

  private enhanced(): SlowMessage | null {
    if (this.seen.length < 18) return null;
    const b3 = this.seen.map((x) => x[0]);
    const b2 = this.seen.map((x) => x[1]);
    if (b3.slice(0, 7).join('') !== '1111110' || b3[12] || b3[17]) return null;
    const wide = b3[7] === 1;
    const high = value(b3.slice(8, 12));
    const low = value(b3.slice(13, 17));
    const crc = value(b2.slice(0, 6));
    const expected = crc6(interleave(b2, b3));
    this.reset();
    return {
      mode: wide ? 'enhanced16' : 'enhanced12', id: wide ? high : high * 16 + low,
      data: value(b2.slice(6)) + (wide ? low * 4096 : 0), crc, expected, ok: crc === expected,
    };
  }

  private short(): SlowMessage | null {
    const last = this.seen.slice(-16);
    if (last.length < 16 || !last[0][0] || last.slice(1).some((x) => x[0])) return null;
    // Enhancedの始まりの、最後の1かもしれないとき
    if (this.seen.length > 16 && this.seen[this.seen.length - 17][0]) return null;
    const b2 = last.map((x) => x[1]);
    const id = value(b2.slice(0, 4));
    const data = value(b2.slice(4, 12));
    const crc = value(b2.slice(12));
    const expected = crc4([id, data >> 4, data & 15], this.crcMode);
    this.reset();
    return { mode: 'short', id, data, crc, expected, ok: crc === expected };
  }
}
