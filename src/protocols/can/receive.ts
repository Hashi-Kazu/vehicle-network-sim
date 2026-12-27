import { limits } from '../../core/requirements';
import type { Config, Issue, Reception, RxFrame, Signal } from '../../core/types';
import { difference, hex, levels, num, trace } from '../../core/wave';
import { FD_LENGTHS, stuffCode, type Bit } from './frame';
import { Parser } from './parser';

export interface CanRx {
  baud: number;
  /** ビットの始まりから読むまでの割合(0〜1) */
  sample: number;
  /** CAN FDを読むとき: データ区間の速さと、読む位置 */
  fd?: { baud: number; sample: number };
}
export const canRx = (c: Config): CanRx => ({ baud: Number(c.rxBaud) * 1000, sample: Number(c.rxSample) / 100 });

export interface CanFrame extends RxFrame {
  parser: Parser;
  /** パーサーが読んだビットの、始まりの時刻。最後の要素は終わり */
  times: number[];
  /** ドミナントの始まりの間隔から測った、1bitの長さ */
  bitUs: number | null;
  /** CAN FDのデータ区間の、1bitの長さ */
  dataUs: number | null;
  /** エラーフラグとみられるドミナント。と、その後のリセッシブ */
  flag: { start: number; end: number; quiet: number } | null;
  code: string | null;
}

export const FIELD: Record<string, string> = {
  sof: 'SOF', id: 'ID', srr: 'SRR', ide: 'IDE', idx: '拡張ID', rtr: 'RTR', r1: 'r1', r0: 'r0', rrs: 'RRS', fdf: 'FDF', res: 'res', brs: 'BRS', esi: 'ESI', fsb: '固定スタッフビット', dlc: 'DLC', sc: 'Stuff Count', crc: 'CRC', crcdel: 'CRCデリミタ', ack: 'ACK', ackdel: 'ACKデリミタ', eof: 'EOF',
  flag: 'エラーフラグ', passive: 'パッシブエラーフラグ', wait: 'エラーフラグ(相手)', delimiter: 'エラーデリミタ', intermission: '間隔', suspend: '送信休止', off: 'バスオフ', idle: '空き',
};
export const fieldName = (f: string) => (f.startsWith('data') ? `データ${Number(f.slice(4)) + 1}` : (FIELD[f] ?? f));

/** CANHとCANLの差を、しきい値でドミナントとリセッシブに分ける。high がドミナント */
export const canLine = (signal: Signal) =>
  levels(difference(trace(signal, 'CANH'), trace(signal, 'CANL')), signal.end, limits('CAN-14').max, limits('CAN-13').min);

/** 時刻の順に線を読んでいく */
export class Reader {
  private i = 0;
  constructor(private readonly line: ReturnType<typeof canLine>) {}
  at(t: number): Bit {
    while (this.i > 0 && this.line[this.i].start > t) this.i--;
    while (this.i + 1 < this.line.length && this.line[this.i + 1].start <= t) this.i++;
    return this.line[this.i]?.high ? 0 : 1;
  }
  /** from より後、to までにある、ドミナントの始まり */
  edge(from: number, to: number): number | null {
    this.at(from);
    for (let k = this.i; k < this.line.length && this.line[k].start <= to; k++) if (this.line[k].high && this.line[k].start > from) return this.line[k].start;
    return null;
  }
}

export const digits = (p: Parser) => (p.fd ? (p.data.length > 16 ? 6 : 5) : 4);

export function explain(p: Parser): { code: string; what: string; why: string } | null {
  // 先に起きたことを原因とする。CRCとACKの後に続くエラーフラグは、結果にすぎない
  if (p.crc && !p.scOk && (p.ack !== null || p.error?.code === 'form')) return { code: 'crc', what: 'Stuff Countが合いません(CRCエラー)', why: `受信した値は${p.sc!.got.toString(2).padStart(4, '0')}、数えたスタッフビットは${p.sc!.count}個なので${stuffCode(p.sc!.count).toString(2).padStart(4, '0')}のはずです` };
  if (p.crc && !p.crcOk && (p.ack !== null || p.error?.code === 'form')) return { code: 'crc', what: 'CRCが一致しません', why: `受信した値 ${hex(p.crc.got, digits(p))}、計算した値 ${hex(p.crc.expected, digits(p))}` };
  if (p.ack === 1) return { code: 'ack', what: 'ACKがありません', why: 'ACKスロットがリセッシブのままです。受信できたと答えたノードがいません' };
  if (!p.error) return null;
  const field = fieldName(p.error.field);
  if (p.error.code === 'stuff') {
    const v = p.log[p.log.length - 1].bit;
    return { code: 'stuff', what: 'スタッフエラーです', why: `${field}の区間で、${v}が6bit続きました${v ? '' : '。スタッフの誤りか、どこかのノードが出したエラーフラグです'}` };
  }
  if (p.error.field === 'fsb') return { code: 'form', what: 'フォームエラーです', why: '固定スタッフビットが、直前のビットと同じ値でした' };
  if (p.error.field === 'res') return { code: 'form', what: 'フォームエラーです', why: 'resは0(ドミナント)のはずですが、1(リセッシブ)でした' };
  return { code: 'form', what: 'フォームエラーです', why: `${field}は1(リセッシブ)のはずですが、0(ドミナント)でした` };
}

export function receiveCan(signal: Signal, rx: CanRx): Reception<CanFrame> {
  const line = canLine(signal);
  const reader = new Reader(line);
  const bit = 1e6 / rx.baud;
  const fast = rx.fd ? 1e6 / rx.fd.baud : bit;
  // 速さが変わるのはサンプル点なので、BRSとCRCデリミタは前半と後半で長さが違う
  const lead = (p: Parser) => (p.fast ? fast * rx.fd!.sample : bit * rx.sample);
  const rest = (p: Parser) => (p.fast ? fast * (1 - rx.fd!.sample) : bit * (1 - rx.sample));
  const frames: CanFrame[] = [];
  let from = -1;
  for (;;) {
    const sof = reader.edge(from, signal.end);
    if (sof === null) break;
    const parser = new Parser(!!rx.fd);
    const times: number[] = [];
    let start = sof;
    let result: 'more' | 'done' | 'error' = 'more';
    while (result === 'more' && start + lead(parser) < signal.end) {
      const at = start + lead(parser);
      times.push(start);
      result = parser.push(reader.at(at));
      // リセッシブからドミナントへの変化が見えたら、そこを次のビットの始まりとする
      const next = at + rest(parser);
      const edge = reader.edge(at, next + lead(parser));
      start = edge ?? next;
    }
    times.push(start);
    if (result === 'more') break;
    const why = explain(parser);
    let end = start;
    let flag: CanFrame['flag'] = null;
    if (result === 'error' || why) {
      // 線が静かになる(リセッシブが11bit続く)まで待つ
      let quiet = 0;
      let low = sof;
      while (quiet < 11 && start < signal.end) {
        const at = start + bit * rx.sample;
        if (reader.at(at)) quiet++;
        else {
          quiet = 0;
          low = at;
        }
        const next = start + bit;
        start = reader.edge(at, next + bit * rx.sample) ?? next;
      }
      const d = line.find((l) => l.high && l.start <= low && l.end > low);
      if (d && d.end - d.start >= bit * 5.5) flag = { start: d.start, end: d.end, quiet: (line.find((l) => l.start >= d.end && l.high)?.start ?? signal.end) - d.end };
      end = start;
    }
    const issues: Issue[] = why ? [{ ...why, at: times[Math.max(0, times.length - 2)] }] : [];
    // 1bitの長さは、ドミナントの始まりの間隔から測る。速さの違う区間は分ける
    const between = (lo: number, hi: number) => {
      const found: number[] = [];
      for (let i = lo; i <= hi; i++) if (line.some((l) => l.high && Math.abs(l.start - times[i]) < 1e-6)) found.push(i);
      const [x, y] = [found[0], found[found.length - 1]];
      return found.length > 1 && y - x >= 5 ? (times[y] - times[x]) / (y - x) : null;
    };
    const read = parser.log.length - 1;
    const brs = parser.brs ? parser.log.findIndex((b) => b.field === 'brs' && !b.stuff) : read;
    const del = parser.log.findIndex((b) => b.field === 'crcdel');
    const bitUs = between(0, brs);
    const dataUs = parser.brs ? between(brs + 1, del < 0 ? read : del) : null;
    const data = parser.data.map((d) => hex(d).slice(2)).join(' ');
    const id = parser.id === null ? null : hex(parser.id, parser.ext ? 8 : 3);
    const ok = issues.length === 0;
    frames.push({
      start: sof, end, ok, issues, parser, times, bitUs, dataUs, flag, code: issues[0]?.code ?? null,
      summary: id ? `ID ${id}${data ? `、データ ${parser.data.length > 8 ? `${data.slice(0, 23)} …(${parser.data.length}byte)` : data}` : '、データなし'}` : 'IDを読めません',
      values: [
        ...(id ? [{ label: 'ID', text: `${id}(${parser.ext ? '拡張' : '標準'})` }] : []),
        ...(rx.fd ? [{ label: '形式', text: parser.fd ? 'CAN FD' : 'CAN' }] : []),
        ...(parser.fd ? [{ label: 'BRS / ESI', text: `${parser.brs ? 1 : 0} / ${parser.esi ? 1 : 0}` }] : []),
        ...(parser.dlc !== null ? [{ label: 'DLC', text: parser.dlc > 8 ? `${parser.dlc}(${parser.fd ? FD_LENGTHS[parser.dlc] : 8}byte)` : `${parser.dlc}` }, { label: 'データ', text: data || 'なし' }] : []),
        ...(parser.crc ? [{ label: 'CRC', text: `受信 ${hex(parser.crc.got, digits(parser))} / 計算 ${hex(parser.crc.expected, digits(parser))}` }] : []),
        ...(parser.sc ? [{ label: 'Stuff Count', text: `受信 ${parser.sc.got.toString(2).padStart(4, '0')} / 数えた数 ${parser.sc.count}個` }] : []),
        ...(parser.ack !== null ? [{ label: 'ACK', text: parser.ack ? 'なし' : 'あり' }] : []),
        ...(bitUs ? [{ label: '速さ', text: `${num(1000 / bitUs, 1)}kbit/s` }] : []),
        ...(dataUs ? [{ label: 'データ区間の速さ', text: `${num(1000 / dataUs, 1)}kbit/s` }] : []),
      ],
      trend: [{ label: 'スタッフビット', text: `${parser.log.filter((b) => b.stuff && !b.fixed).length}個` }],
    });
    // 終わりのすぐ後のドミナントを、次のフレームの始まりとする
    from = end - bit * 0.4;
  }
  return { frames, loose: [], messages: [] };
}
