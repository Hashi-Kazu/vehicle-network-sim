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
  /** 決まった場所に必ず入れる、CAN FDの固定スタッフビット */
  fixed?: boolean;
}
export interface FrameSpec {
  id: number;
  ext: boolean;
  data: number[];
  /** CAN FDのフレーム */
  fd?: boolean;
  brs?: boolean;
  esi?: boolean;
}

export interface Built {
  wire: WireBit[];
  crc: number;
  /** CRCの計算に使ったビット */
  covered: Bit[];
  /** CAN FDのStuff Count */
  sc?: { count: number; code: number };
}

/** DLCとデータの長さ。9以上は、CAN FDだけで意味が違う */
export const FD_LENGTHS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 12, 16, 20, 24, 32, 48, 64];
/** Stuff Countの4bit。スタッフビットの数をグレイコードにして、最後に偶数パリティを付ける */
export const stuffCode = (count: number) => {
  const n = count % 8;
  const gray = n ^ (n >> 1);
  return gray * 2 + ((gray ^ (gray >> 1) ^ (gray >> 2)) & 1);
};
/** ISO版のCRC。初期値は最上位だけが1 */
export const fdCrc = (bytes: number) => (bytes <= 16 ? { width: 17, poly: 0x3685b & 0x1ffff, init: 0x10000 } : { width: 21, poly: 0x302899 & 0x1fffff, init: 0x100000 });

/** 同じ値が5bit続いたら、反対の値を入れる。CAN FDでは、最後のビットの後には入れない */
function stuffing(plain: WireBit[], tail: boolean): WireBit[] {
  const wire: WireBit[] = [];
  let same = 0;
  let last: Bit | null = null;
  plain.forEach((b, i) => {
    wire.push(b);
    same = b.bit === last ? same + 1 : 1;
    last = b.bit;
    if (same === 5 && (tail || i < plain.length - 1)) {
      last = (1 - b.bit) as Bit;
      wire.push({ bit: last, field: b.field, stuff: true });
      same = 1;
    }
  });
  return wire;
}

/** データフレームを、線に出る順に並べる。wrong は、わざと誤らせるときに使う */
export function buildCan(f: FrameSpec, wrong: { crc?: number; count?: number } = {}): Built {
  const plain: WireBit[] = [];
  const add = (field: string, ...bits: Bit[]) => bits.forEach((bit) => plain.push({ bit, field }));
  add('sof', 0);
  if (f.ext) {
    add('id', ...toBits(f.id >>> 18, 11));
    add('srr', 1);
    add('ide', 1);
    add('idx', ...toBits(f.id & 0x3ffff, 18));
    add(f.fd ? 'rrs' : 'rtr', 0);
    if (!f.fd) add('r1', 0);
  } else {
    add('id', ...toBits(f.id, 11));
    add(f.fd ? 'rrs' : 'rtr', 0);
    add('ide', 0);
  }
  if (f.fd) {
    add('fdf', 1);
    add('res', 0);
    add('brs', f.brs ? 1 : 0);
    add('esi', f.esi ? 1 : 0);
  } else add('r0', 0);
  add('dlc', ...toBits(f.fd ? FD_LENGTHS.indexOf(f.data.length) : f.data.length, 4));
  f.data.forEach((d, i) => add(`data${i}`, ...toBits(d, 8)));

  let wire: WireBit[];
  let crc: number;
  let covered: Bit[];
  let sc: Built['sc'];
  if (f.fd) {
    wire = stuffing(plain, false);
    const count = wire.filter((b) => b.stuff).length + (wrong.count ?? 0);
    sc = { count, code: stuffCode(count) };
    const code = toBits(sc.code, 4);
    // CRC15と違い、スタッフビットも計算に入れる
    covered = [...wire.map((b) => b.bit), ...code];
    const { width, poly, init } = fdCrc(f.data.length);
    crc = crcBits(covered, width, poly, init);
    const value = toBits(crc ^ (wrong.crc ?? 0), width);
    [...code.map((bit) => ({ bit, field: 'sc' })), ...value.map((bit) => ({ bit, field: 'crc' }))].forEach((b, i) => {
      if (i % 4 === 0) wire.push({ bit: (1 - wire[wire.length - 1].bit) as Bit, field: b.field, stuff: true, fixed: true });
      wire.push(b);
    });
  } else {
    covered = plain.map((b) => b.bit);
    crc = crc15(covered);
    add('crc', ...toBits(crc ^ (wrong.crc ?? 0), 15));
    wire = stuffing(plain, true);
  }
  const fixed = (field: string, n: number) => {
    for (let i = 0; i < n; i++) wire.push({ bit: 1, field });
  };
  fixed('crcdel', 1);
  fixed('ack', 1);
  fixed('ackdel', 1);
  fixed('eof', 7);
  return { wire, crc, covered, sc };
}
/** ID区間。ここでだけ、リセッシブを送ってドミナントを見ても、エラーではなく順番争いの負けになる */
export const ARBITRATION = ['id', 'srr', 'ide', 'idx', 'rtr', 'rrs'];
