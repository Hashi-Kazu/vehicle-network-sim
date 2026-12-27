import { crc15, fromBits, type Bit, type WireBit } from './frame';

export type ErrorCode = 'stuff' | 'form' | 'crc';
class Violation extends Error {
  constructor(readonly code: ErrorCode, readonly field: string) {
    super(code);
  }
}

/** 線のビットを1つずつ受け取り、フレームを読む。ノードの受信部と、波形を読む受信側の両方で使う */
export class Parser {
  /** 次に来るビットの区間 */
  phase = 'sof';
  readonly log: WireBit[] = [];
  error: { code: ErrorCode; field: string } | null = null;
  id: number | null = null;
  ext = false;
  remote = false;
  dlc: number | null = null;
  data: number[] = [];
  crc: { got: number; expected: number } | null = null;
  /** ACKスロットの値 */
  ack: Bit | null = null;
  done = false;

  private readonly covered: Bit[] = [];
  private same = 0;
  private last: Bit | null = null;
  private readonly steps: Generator<void, void, Bit>;

  constructor() {
    this.steps = this.run();
    this.steps.next();
  }
  get crcOk() {
    return !!this.crc && this.crc.got === this.crc.expected;
  }
  push(bit: Bit): 'more' | 'done' | 'error' {
    const { done } = this.steps.next(bit);
    if (!done) return 'more';
    this.done = true;
    return this.error ? 'error' : 'done';
  }

  private *raw(field: string, stuff = false): Generator<void, Bit, Bit> {
    this.phase = field;
    const bit = yield;
    this.log.push(stuff ? { bit, field, stuff } : { bit, field });
    return bit;
  }
  /** 同じ値が5つ続いていたら、次の1bitはスタッフビット */
  private *destuff(): Generator<void, void, Bit> {
    if (this.same < 5) return;
    const field = this.log[this.log.length - 1].field;
    const s = yield* this.raw(field, true);
    if (s === this.last) throw new Violation('stuff', field);
    this.last = s;
    this.same = 1;
  }
  private *bit(field: string): Generator<void, Bit, Bit> {
    yield* this.destuff();
    const b = yield* this.raw(field);
    this.same = b === this.last ? this.same + 1 : 1;
    this.last = b;
    this.covered.push(b);
    return b;
  }
  private *bits(field: string, n: number): Generator<void, Bit[], Bit> {
    const out: Bit[] = [];
    for (let i = 0; i < n; i++) out.push(yield* this.bit(field));
    return out;
  }
  private *fixed(field: string, value: Bit = 1): Generator<void, void, Bit> {
    if ((yield* this.raw(field)) !== value) throw new Violation('form', field);
  }

  private *run(): Generator<void, void, Bit> {
    try {
      yield* this.frame();
    } catch (e) {
      if (!(e instanceof Violation)) throw e;
      this.error = { code: e.code, field: e.field };
    }
  }
  private *frame(): Generator<void, void, Bit> {
    yield* this.bit('sof');
    const base = fromBits(yield* this.bits('id', 11));
    // IDの次の1bitは、標準ならRTR、拡張ならSRR。次のIDEで分かる
    const next = yield* this.bit('rtr');
    const ide = yield* this.bit('ide');
    this.ext = ide === 1;
    if (this.ext) {
      for (const b of this.log) if (b.field === 'rtr') b.field = 'srr';
      this.id = base * 2 ** 18 + fromBits(yield* this.bits('idx', 18));
      this.remote = (yield* this.bit('rtr')) === 1;
      yield* this.bit('r1');
    } else {
      this.id = base;
      this.remote = next === 1;
    }
    yield* this.bit('r0');
    this.dlc = fromBits(yield* this.bits('dlc', 4));
    const bytes = this.remote ? 0 : Math.min(8, this.dlc);
    for (let i = 0; i < bytes; i++) this.data.push(fromBits(yield* this.bits(`data${i}`, 8)));
    const expected = crc15(this.covered);
    this.crc = { got: fromBits(yield* this.bits('crc', 15)), expected };
    yield* this.destuff();
    yield* this.fixed('crcdel');
    this.ack = yield* this.raw('ack');
    yield* this.fixed('ackdel');
    // CRCの誤りは、ACKデリミタの後で知らせる
    if (!this.crcOk) throw new Violation('crc', 'crc');
    // 受信側は、EOFの最後の1bitを見ない
    for (let i = 0; i < 6; i++) yield* this.fixed('eof');
    yield* this.raw('eof');
  }
}
