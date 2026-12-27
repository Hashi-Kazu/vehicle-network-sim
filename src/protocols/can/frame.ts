export type Bit = 0 | 1;

/** CRCを1bitずつ計算する。poly は最上位の項を除いた値 */
export function crcBits(bits: Iterable<number>, width: number, poly: number, init = 0): number {
  const top = 2 ** (width - 1);
  const mask = 2 ** width - 1;
  let r = init;
  for (const b of bits) {
    const next = b ^ (r & top ? 1 : 0);
    r = (r << 1) & mask;
    if (next) r ^= poly;
  }
  return r;
}
export const crc15 = (bits: Iterable<number>) => crcBits(bits, 15, 0x4599);

export const toBits = (v: number, n: number): Bit[] => Array.from({ length: n }, (_, i) => ((v >>> (n - 1 - i)) & 1) as Bit);
export const fromBits = (bits: number[]) => bits.reduce((a, b) => a * 2 + b, 0);

/** 線に出る1bit */
export interface WireBit {
  bit: Bit;
  field: string;
  /** 送信側が入れたスタッフビット */
  stuff?: boolean;
}
export interface FrameSpec {
  id: number;
  ext: boolean;
  data: number[];
}

export interface Built {
  wire: WireBit[];
  crc: number;
  /** CRCの計算に使ったビット */
  covered: Bit[];
}

/** 標準・拡張のデータフレーム。crcXor はCRCをわざと誤らせるときに使う */
export function buildCan(f: FrameSpec, crcXor = 0): Built {
  const plain: WireBit[] = [];
  const add = (field: string, ...bits: Bit[]) => bits.forEach((bit) => plain.push({ bit, field }));
  add('sof', 0);
  if (f.ext) {
    add('id', ...toBits(f.id >>> 18, 11));
    add('srr', 1);
    add('ide', 1);
    add('idx', ...toBits(f.id & 0x3ffff, 18));
    add('rtr', 0);
    add('r1', 0);
    add('r0', 0);
  } else {
    add('id', ...toBits(f.id, 11));
    add('rtr', 0);
    add('ide', 0);
    add('r0', 0);
  }
  add('dlc', ...toBits(f.data.length, 4));
  f.data.forEach((d, i) => add(`data${i}`, ...toBits(d, 8)));
  const covered = plain.map((b) => b.bit);
  const crc = crc15(covered);
  add('crc', ...toBits(crc ^ crcXor, 15));

  const wire: WireBit[] = [];
  let same = 0;
  let last: Bit | null = null;
  for (const b of plain) {
    wire.push(b);
    same = b.bit === last ? same + 1 : 1;
    last = b.bit;
    if (same === 5) {
      last = (1 - b.bit) as Bit;
      wire.push({ bit: last, field: b.field, stuff: true });
      same = 1;
    }
  }
  const fixed = (field: string, n: number) => {
    for (let i = 0; i < n; i++) wire.push({ bit: 1, field });
  };
  fixed('crcdel', 1);
  fixed('ack', 1);
  fixed('ackdel', 1);
  fixed('eof', 7);
  return { wire, crc, covered };
}
/** ID区間。ここでだけ、リセッシブを送ってドミナントを見ても、エラーではなく順番争いの負けになる */
export const ARBITRATION = ['id', 'srr', 'ide', 'idx', 'rtr'];
