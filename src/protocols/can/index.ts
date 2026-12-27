import { limits } from '../../core/requirements';
import type { Config, Measured, Protocol, Reception, Run, Segment, Signal, Table, Transmission } from '../../core/types';
import { hex, num, Pen, trace } from '../../core/wave';
import { attempt, type Attempt, type Timing } from './bus';
import { buildCan, type Built, type FrameSpec, type WireBit } from './frame';
import { DETECT, Node } from './node';
import { canRx, fieldName, receiveCan, type CanFrame } from './receive';

export const VOLTS = { recessive: [2.5, 2.5], dominant: [3.5, 1.5] } as const;

const KIND: Record<string, Segment['kind']> = {
  sof: 'sync', id: 'id', srr: 'ctrl', ide: 'ctrl', idx: 'id', rtr: 'ctrl', r1: 'ctrl', r0: 'ctrl', dlc: 'ctrl', rrs: 'ctrl', fdf: 'ctrl', res: 'ctrl', brs: 'ctrl', esi: 'ctrl', sc: 'check', crc: 'check', crcdel: 'end', ack: 'ack', ackdel: 'end', eof: 'end',
  flag: 'error', passive: 'error', wait: 'error', delimiter: 'idle', intermission: 'idle', suspend: 'idle', off: 'error', idle: 'idle',
};
export const MEANING: Record<string, string> = {
  sof: 'Start of Frame。リセッシブからドミナントへの変化で、全ノードがビットの始まりを合わせます。',
  id: 'メッセージの種類を表す番号です。小さいほど優先されます。',
  srr: '拡張IDのときに、標準IDのRTRの位置に置く1です。',
  ide: '0なら標準ID(11bit)、1なら拡張ID(29bit)です。',
  idx: '拡張IDの、残りの18bitです。',
  rtr: '0ならデータフレーム、1ならデータを要求するリモートフレームです。',
  r1: '予約のビットで、0を送ります。', r0: '予約のビットで、0を送ります。CAN FDでは、ここがFDFになります。',
  dlc: 'データのbyte数です。',
  crc: 'SOFからデータまでを使って計算した、誤り検出の値(15bit)です。',
  crcdel: 'CRCの終わりを示す1です。',
  ack: '送信側は1を出して待ちます。正しく受信したノードが0を出して「届いた」と知らせます。',
  ackdel: 'ACKの終わりを示す1です。', eof: 'End of Frame。1が7bit続きます。ここではスタッフビットを入れません。',
  flag: '誤りを見つけたノードが、ドミナントを6bit続けて出します。スタッフの規則をわざと破って、全員に知らせます。',
  passive: 'エラーパッシブのノードが出すフラグです。リセッシブなので、ほかのノードの通信を壊しません。',
  wait: 'ほかのノードのエラーフラグが、まだ続いています。フラグが重なると、ドミナントは最大12bitになります。',
  delimiter: 'エラーフラグの後の、リセッシブ8bitです。', intermission: '次のフレームまでの、リセッシブ3bitです。',
  suspend: 'エラーパッシブの送信側は、ほかのノードに順番を譲るため、さらに8bit待ちます。',
  off: '誤りが多すぎて、線から切り離されました。リセッシブ11bitの並びを128回見たら復帰します。', idle: 'だれも送っていない時間です。',
};
export const DATA_MEANING = (n: number) => `データの${n}byte目です。上の位のビット(MSB)から送ります。`;

/** [ ]は動的、{ }は固定のスタッフビット */
export const bitText = (wire: WireBit[]) => wire.map((b) => (b.fixed ? `{${b.bit}}` : b.stuff ? `[${b.bit}]` : b.bit)).join('');
type Describe = (field: string, built: Built, spec: FrameSpec) => { value: string; how?: string[] } | null;

/** 記録したビットを、同じ区間ごとにまとめる */
function segmentsOf(n: number, x: Attempt, offset: number, built: Built, spec: FrameSpec, value: Describe, meaning: Record<string, string>): Segment[] {
  const out: Segment[] = [];
  for (let i = 0; i < x.bits.length; ) {
    const label = x.bits[i].label;
    let k = i;
    while (k < x.bits.length && x.bits[k].label === label) k++;
    const own = built.wire.filter((w) => w.field === label);
    const known = value(label, built, spec);
    const dynamic = own.filter((w) => w.stuff && !w.fixed).length;
    const fixed = own.filter((w) => w.fixed).length;
    const cut = own.length > 0 && k - i < own.length;
    out.push({
      id: `${n}-${out.length}`, name: fieldName(label), kind: label.startsWith('data') ? 'data' : KIND[label] ?? 'idle', start: offset + x.bits[i].start, end: offset + x.bits[k - 1].end,
      value: own.length ? known?.value ?? `${own[0].bit}` : `${k - i}bit`,
      meaning: label.startsWith('data') ? DATA_MEANING(Number(label.slice(4)) + 1) : meaning[label] ?? '',
      how: [
        ...(own.length ? [`送ったビット: ${bitText(own)}`] : []),
        ...(dynamic ? [`[ ]はスタッフビット。同じ値が5bit続いた後に、${dynamic}個入れています`] : []),
        ...(fixed ? [`{ }は固定スタッフビット。4bitごとに、直前のビットの反対を入れます`] : []),
        ...(cut ? [`途中でエラーになり、${k - i}bitで打ち切られました`] : []),
        ...(known?.how ?? []),
      ],
    });
    i = k;
  }
  return out;
}

export function describe(field: string, built: Built, f: FrameSpec): { value: string; how?: string[] } | null {
  if (field === 'id') return f.ext ? { value: `上位11bit ${hex(f.id >>> 18, 3)}`, how: [`ID全体は ${hex(f.id, 8)}`] } : { value: hex(f.id, 3) };
  if (field === 'idx') return { value: `下位18bit ${hex(f.id & 0x3ffff, 5)}`, how: [`ID全体は ${hex(f.id, 8)}`] };
  if (field === 'dlc') return { value: `${f.data.length}` };
  if (field.startsWith('data')) return { value: hex(f.data[Number(field.slice(4))]) };
  if (field === 'crc') return { value: hex(built.crc, 4), how: [`スタッフビットを除いた、SOFからデータまでの${built.covered.length}bitを使います`, '初期値0。1bitごとに左へ動かし、あふれた1と入力が違えば 0x4599 をXORします', `計算した値は ${hex(built.crc, 4)}`] };
  return null;
}

const nodeColumns = (a: Attempt) => [
  { label: 'A(送信側)TEC', text: `${a.a.tec}` }, { label: 'A REC', text: `${a.a.rec}` }, { label: 'Aの状態', text: a.a.status },
  { label: 'B TEC', text: `${a.b.tec}` }, { label: 'B REC', text: `${a.b.rec}` }, { label: 'Bの状態', text: a.b.status },
  { label: 'Aで起きたこと', text: a.a.events.join('、') || '—' }, { label: 'Bで起きたこと', text: a.b.events.join('、') || '—' },
];
export function contestTable(a: Attempt): Table | undefined {
  if (a.first !== 'both' || !a.contest.length) return undefined;
  const loser = a.contest[a.contest.length - 1].lost;
  return {
    title: '2台同時送信の順番争い(Arbitration)',
    note: loser ? `ノード${loser}は、1を送ったのに線が0だったので、送信をやめて受信に回りました。ノード${loser === 'A' ? 'B' : 'A'}のフレームは、壊れずに続きます。` : '争っている間に勝敗がつきませんでした。',
    head: ['区間', 'Aが送った値', 'Bが送った値', '線の値', '結果'],
    mark: loser ? [a.contest.length - 1] : [],
    rows: a.contest.map((c) => [`${fieldName(c.field)}${c.stuff ? '(スタッフ)' : ''}`, `${c.a}`, `${c.b}`, `${c.bus}`, c.lost ? `${c.lost}が負け` : '続ける']),
  };
}

/** 異常を起こす場所。データ(なければCRC)の中の、リセッシブを優先する */
export function flipPosition(wire: WireBit[]): number {
  const find = (ok: (b: WireBit) => boolean) => wire.findIndex(ok);
  const inData = find((b) => b.field.startsWith('data') && b.bit === 1 && !b.stuff);
  return inData >= 0 ? inData : find((b) => b.field === 'crc' && b.bit === 1 && !b.stuff);
}
/** スタッフの規則を破ったフレーム。順番争いの後のスタッフビットを反転する。無ければ、0を7bit続ける */
export function breakStuff(wire: WireBit[]): WireBit[] {
  const out = wire.map((b) => ({ ...b }));
  const after = out.findIndex((b) => b.field === 'r0' || b.field === 'fdf');
  const s = out.findIndex((b, i) => i > after && b.stuff && !b.fixed);
  const from = out[after].field === 'fdf' ? after + 1 : out.findIndex((b) => b.field === 'crc');
  if (s >= 0) out[s].bit = (1 - out[s].bit) as 0 | 1;
  else for (let i = 0; i < 7; i++) out[from + i].bit = 0;
  return out;
}

/** 方式ごとに違うところ */
export interface Kit {
  /** CAN FDを読めるノードか */
  fd: boolean;
  timing: (c: Config) => Timing;
  /** ノードが送るフレーム。passive は、送る時点でエラーパッシブか */
  spec: (c: Config, who: 'A' | 'B', data: number[], passive: boolean) => FrameSpec;
  /** フレームの組み立てで起こす異常 */
  wrong: (fault: string | null) => { crc?: number; count?: number };
  /** できたフレームを書き換える異常 */
  alter: (fault: string | null, wire: WireBit[]) => WireBit[];
  describe: Describe;
  meaning: Record<string, string>;
  tables?: (c: Config, spec: FrameSpec, built: Built) => Table[];
}

/** 2台のノードを動かして、線の電圧を作る */
export function simulate(c: Config, run: Run, kit: Kit): Transmission {
  const a = new Node('A', Number(c.tec), Number(c.rec), kit.fd);
  const b = new Node('B', 0, 0, kit.fd);
  const everyone: ('A' | 'B')[] = c.arb ? ['A', 'B'] : ['A'];
  const base = c.data as number[];
  const scale = 1 / (1 + Number(c.baudError) / 100);
  const t = kit.timing(c);
  const timing = { ...t, nominal: t.nominal * scale, data: t.data * scale };
  const unit = timing.nominal;
  const h = new Pen();
  const l = new Pen();
  const level = (bus: 0 | 1, us: number) => {
    const [vh, vl] = bus ? VOLTS.recessive : VOLTS.dominant;
    h.hold(vh, us);
    l.hold(vl, us);
  };
  level(1, unit * 5);
  let sent = 0;
  let waiting = everyone;
  const frames: Transmission['frames'] = [];
  for (let n = 0; n < run.count; n++) {
    const faulty = !!run.fault && n >= run.from && n < run.from + run.length;
    const fault = faulty ? run.fault : null;
    const data = [...base];
    if (c.count && data.length) data[data.length - 1] = (data[data.length - 1] + sent) & 255;
    const specs = { A: kit.spec(c, 'A', data, a.passive), B: kit.spec(c, 'B', [0xb0, 0x0b], b.passive) };
    // 異常は、このとき送り切るはずのほうに入れる
    const who = waiting.includes('B') && (!waiting.includes('A') || wins(specs.B, specs.A)) ? 'B' : 'A';
    const spec = specs[who];
    const built = buildCan(spec, kit.wrong(fault));
    built.wire = fault === 'stuff' ? breakStuff(built.wire) : kit.alter(fault, built.wire);
    // 返事をする相手がいない異常では、もう1台を線から外す
    const absent = fault === 'ack' ? (who === 'A' ? 'B' : 'A') : undefined;
    const wire = (x: 'A' | 'B') => (!waiting.includes(x) || absent === x ? null : x === who ? built.wire : buildCan(specs[x]).wire);
    const got = attempt(a, b, { a: wire('A'), b: wire('B') }, timing, { absent, flip: fault === 'bit' ? { node: who, at: flipPosition(built.wire) } : undefined });
    if (got.winner) {
      waiting = waiting.filter((w) => w !== got.winner);
      if (!waiting.length) {
        waiting = everyone;
        sent++;
      }
      // 見やすいように、成功した後は少し空ける
      got.bits.push({ start: got.end, end: got.end + unit * 8, label: 'idle', stuff: null });
      got.end += unit * 8;
    }
    const offset = h.time;
    let bus: 0 | 1 = 1;
    let from = 0;
    for (const [time, value] of [...got.levels, [got.end, 1] as [number, 0 | 1]]) {
      if (time > from) level(bus, time - from);
      from = time;
      bus = value;
    }
    const contest = contestTable(got);
    frames.push({
      start: offset, end: offset + got.end, label: `${n + 1}`, faulty,
      segments: segmentsOf(n, got, offset, built, spec, kit.describe, kit.meaning),
      stuff: got.bits.flatMap((q) => (q.stuff ? [[offset + q.start, offset + q.end, q.stuff] as [number, number, string]] : [])),
      nodes: nodeColumns(got),
      tables: [...(contest ? [contest] : []), ...(kit.tables?.(c, spec, built) ?? [])],
    });
  }
  level(1, unit * 12);
  return { signal: { traces: [{ name: 'CANH', points: h.points }, { name: 'CANL', points: l.points }], end: h.time }, frames };
}

const CAN_KIT: Kit = {
  fd: false,
  timing: (c) => ({ nominal: 1000 / Number(c.baud), data: 1000 / Number(c.baud), sample: 0.8, sampleData: 0.8 }),
  spec: (c, who, data) => (who === 'A' ? { id: Number(c.id), ext: !!c.ext, data } : { id: Number(c.idB), ext: !!c.extB, data }),
  wrong: (fault) => (fault === 'crc' ? { crc: 1 } : {}),
  alter: breakForm,
  describe,
  meaning: MEANING,
};
export function breakForm(fault: string | null, wire: WireBit[]): WireBit[] {
  return fault === 'form' ? wire.map((w) => (w.field === 'crcdel' ? { ...w, bit: 0 } : w)) : wire;
}

/** 線の上で先に0を出すほうが勝つ */
export function wins(x: FrameSpec, y: FrameSpec): boolean {
  const key = (f: FrameSpec) => (f.ext ? (f.id >>> 18) * 2 ** 21 + 2 ** 20 + 2 ** 19 + (f.id & 0x3ffff) * 2 : f.id * 2 ** 21);
  return key(x) < key(y);
}

export const rxSettings = (c: Config): Config => ({ rxBaud: c.rxSame ? c.baud : c.rxBaud, rxSample: c.rxSample });

const at = (value: number | null, text: string, start: number, end: number, accepted?: boolean): Measured => ({ value, text, start, end, accepted });

/** 電圧の測定。CANとCAN FDで共通 */
export function measureVolts(signal: Signal, f: CanFrame, prefix: string, ids: { h: string; l: string; dom: string; rec: string; rxDom: string; rxRec: string }): Record<string, Measured[]> {
  const read = (name: string, t: number) => {
    let v = 0;
    for (const [s, x] of trace(signal, name).points) {
      if (s > t) break;
      v = x;
    }
    return v;
  };
  const first = (bit: 0 | 1) => f.parser.log.findIndex((b) => b.bit === bit);
  const out: Record<string, Measured[]> = {};
  const d = first(0);
  const r = first(1);
  const mid = (i: number) => (f.times[i] + f.times[i + 1]) / 2;
  if (d >= 0) {
    const [h, l] = [read('CANH', mid(d)), read('CANL', mid(d))];
    const w: [number, number] = [f.times[d], f.times[d + 1]];
    out[prefix + ids.dom] = [at(h - l, `${num(h)} − ${num(l)} = ${num(h - l)}V`, ...w)];
    out[prefix + ids.h] = [at(h, `CANH ${num(h)}V`, ...w)];
    out[prefix + ids.l] = [at(l, `CANL ${num(l)}V`, ...w)];
    out[prefix + ids.rxDom] = [at(h - l, `差 ${num(h - l)}V → ドミナント`, ...w, true)];
  }
  if (r >= 0) {
    const v = read('CANH', mid(r)) - read('CANL', mid(r));
    const w: [number, number] = [f.times[r], f.times[r + 1]];
    out[prefix + ids.rec] = [at(v, `差 ${num(v)}V`, ...w)];
    out[prefix + ids.rxRec] = [at(v, `差 ${num(v)}V → リセッシブ`, ...w, true)];
  }
  return out;
}
/** エラーフラグ、間隔、ノードの中の値など、CANとCAN FDで共通の測定 */
export function measureErrors(reception: Reception, index: number, f: CanFrame, nominal: number, id: { form: string; gap: string; flag: string; delimiter: string; ackRx: string; formRx: string }): Record<string, Measured[]> {
  const p = f.parser;
  const out: Record<string, Measured[]> = {};
  const n = p.log.length;
  const last: [number, number] = [f.times[Math.max(0, n - 1)], f.times[n]];
  const span = (field: string): [number, number] | null => {
    const i = p.log.findIndex((b) => b.field === field);
    return i < 0 ? null : [f.times[i], f.times[i + p.log.filter((b) => b.field === field).length]];
  };
  const next = reception.frames[index + 1];
  if (p.ack !== null) {
    out[id.ackRx] = [at(p.ack, p.ack ? 'リセッシブ → 応答なしと判定' : 'ドミナント → 応答あり', ...span('ack')!, p.ack === 0)];
    const formAt = p.error?.code === 'form' ? p.error.field : null;
    // CRC不一致とACKなしの後は、エラーフラグで形が崩れる。送信側の誤りには数えない
    const own = formAt && !(p.crcOk && p.ack === 0) ? null : formAt ? 1 : 0;
    out[id.form] = [at(own, own === null ? 'エラーフラグで上書きされ、測れません' : own ? `${fieldName(formAt!)}がドミナント` : '固定の区間はすべてリセッシブ', ...(span('crcdel') ?? last))];
    out[id.formRx] = [at(formAt ? 1 : 0, formAt ? `${fieldName(formAt)}がドミナント → 異常と判定` : '異常なし → 受け入れ', ...last, !formAt)];
  } else if (p.error?.code === 'form') {
    out[id.form] = [at(1, `${fieldName(p.error.field)}がドミナント`, ...last)];
    out[id.formRx] = [at(1, `${fieldName(p.error.field)}がドミナント → 異常と判定`, ...last, false)];
  }
  if (f.flag) {
    // フラグの始まりは波形だけでは決まらない。誤りが見つかるまでの0は、フレームの0かもしれない
    const bits = Math.round((f.flag.end - f.flag.start) / nominal);
    let before = 0;
    while (before < n && f.times[n - 1 - before] >= f.flag.start - nominal * 0.5 && p.log[n - 1 - before].bit === 0) before++;
    const most = limits(id.flag).max;
    out[id.flag] = [at(bits > most ? Math.max(bits - before, most) : bits, `ドミナント ${bits}bit${bits > most ? `(うち${before}bitまでは、フレームの0かもしれません)` : ''}`, f.flag.start, f.flag.end)];
    const quiet = f.flag.quiet / nominal;
    // デリミタの後の空き時間とは、波形では区別できない。長さは「以上」とだけ伝える
    const least = limits(id.delimiter).min;
    out[id.delimiter] = [at(quiet, quiet >= least ? `リセッシブ ${least}bit以上` : `リセッシブ ${num(quiet, 1)}bit`, f.flag.end, f.flag.end + 8 * nominal)];
  }
  if (f.ok && next) {
    const gap = (next.start - f.end) / nominal;
    out[id.gap] = [at(gap, `${num(gap, 1)}bit`, f.end, next.start)];
  } else out[id.gap] = [at(null, next ? 'エラーの後なので、エラーデリミタで確かめます' : '次のフレームがありません(連続送信で確かめられます)', ...last)];
  return out;
}

/** CAN FDで、送信側がエラーアクティブだと分かっているか */
export const activeSender = (f: CanFrame) => f.parser.fd && !f.parser.esi && f.parser.log.some((b) => b.field === 'esi' && !b.stuff);

/**
 * 送信側がスタッフの規則を守ったか。6bit続いた値は、規則違反のほかに、だれかのエラーフラグのこともある。
 * エラーフラグなら、受信側は6bit目で気付いて7〜12bit目に自分のフラグを重ねるので、ドミナントは12bitで終わる。
 * 13bit以上なら、はじめの6bitの間にだれもフラグを出していないので、送信側の違反と言える。
 */
export function measureStuff(f: CanFrame, nominal: number): Measured {
  const p = f.parser;
  const n = p.log.length;
  if (p.error?.code !== 'stuff') return at(0, `スタッフビット ${p.log.filter((b) => b.stuff && !b.fixed).length}個、違反なし`, f.start, f.times[n]);
  const where: [number, number] = [f.times[Math.max(0, n - 6)], f.times[n]];
  // ESIが0なら送信側のエラーフラグはドミナントなので、リセッシブの6bitはフラグではない
  if (p.log[n - 1].bit === 1 && activeSender(f)) return at(1, '1が6bit続きました。ESIが0なので、エラーフラグではありません', ...where);
  const dominant = p.log[n - 1].bit === 0 && f.flag ? Math.round((f.flag.end - f.times[Math.max(0, n - 6)]) / nominal) : 0;
  if (dominant > 12) return at(1, `0が${dominant}bit続きました。エラーフラグだけなら12bitまでです`, ...where);
  return at(null, '6bit続いた値が、規則違反か、エラーフラグか、波形だけでは分かりません', ...where);
}

function measure(signal: Signal, reception: Reception, index: number, settings: Config): Record<string, Measured[]> {
  const f = (reception as Reception<CanFrame>).frames[index];
  if (!f) return {};
  const rx = canRx(settings);
  const nominal = 1e6 / rx.baud;
  const p = f.parser;
  const n = p.log.length;
  const whole: [number, number] = [f.start, f.times[n]];
  const lastBit: [number, number] = [f.times[n - 1], f.times[n]];
  const inside = 'ノードの中の値なので、波形では測れません(連続送信の一覧で確かめられます)';
  const out: Record<string, Measured[]> = {
    ...measureVolts(signal, f, 'CAN-', { dom: '02', h: '03', l: '04', rec: '05', rxDom: '13', rxRec: '14' }),
    ...measureErrors(reception, index, f, nominal, { form: 'CAN-08', gap: 'CAN-09', flag: 'CAN-10', delimiter: 'CAN-11', ackRx: 'CAN-17', formRx: 'CAN-19' }),
  };
  if (f.bitUs) out['CAN-01'] = [at(1000 / f.bitUs, `${num(1000 / f.bitUs, 1)}kbit/s`, ...whole)];
  const stuff = p.error?.code === 'stuff';
  out['CAN-06'] = [measureStuff(f, nominal)];
  out['CAN-15'] = [at(stuff ? 1 : 0, stuff ? '6bit目 → 異常と判定' : '違反なし → 受け入れ', ...(stuff ? lastBit : whole), !stuff)];
  if (p.crc) {
    const i = p.log.findIndex((b) => b.field === 'crc');
    const w: [number, number] = [f.times[i], f.times[i + p.log.filter((b) => b.field === 'crc').length]];
    const text = `受信 ${hex(p.crc.got, 4)} / 計算 ${hex(p.crc.expected, 4)}`;
    out['CAN-07'] = [at(p.crc.got - p.crc.expected, text, ...w)];
    out['CAN-16'] = [at(p.crc.got - p.crc.expected, `${text} → ${p.crcOk ? '受け入れ' : '使わない'}`, ...w, p.crcOk)];
  }
  if (p.dlc !== null) {
    const i = p.log.findIndex((b) => b.field === 'dlc');
    out['CAN-12'] = [at(p.dlc, `DLC ${p.dlc}`, f.times[i], f.times[i + 4])];
  }
  for (const id of ['18', '20', '21', '22', '23']) out[`CAN-${id}`] = [at(null, inside, ...whole)];
  return out;
}

export const BAUDS = [125, 250, 500, 1000].map((v) => ({ value: v, label: v === 1000 ? '1Mbit/s' : `${v}kbit/s` }));
const DEFAULTS: Config = {
  id: 0x123, ext: false, data: [0x11, 0x22, 0x33], baud: 500, baudError: 0, count: false, arb: false, idB: 0x120, extB: false, tec: 0, rec: 0,
  rxSame: true, rxBaud: 500, rxSample: 80,
};

export const FAULTS: Protocol['faults'] = [
  { id: 'bit', label: 'ビット誤り', what: 'データの1bitを、外からの乱れで反転させました(データに1のビットが無いときは、CRCの1bitです)。', why: '送信側のAは、送った値と線の値を比べています。違ったので、すぐにエラーフラグを出しました。受信側のBは、その6bitのドミナントをスタッフエラーとして見つけます。', fix: '見つけた理由は、ノードごとに違います。「ノードの中の状態」でAとBを比べます。' },
  { id: 'stuff', label: 'スタッフエラー', what: '送信側が、入れるはずのスタッフビットを反転しました。', why: '同じ値が6bit続きました。受信側は、5bit続いたら次は必ず変わると期待しています。', fix: '波形の「S」の印の前後で、同じ値がいくつ続いているかを数えます。' },
  { id: 'crc', label: 'CRC不一致', what: 'CRCの値を1bit変えて送りました。', why: '受信側が計算した値と合いません。受信側はACKを返さないので、送信側はACKなしとして先に気付きます。', fix: 'ACKがないときは、CRCも合っているかを見ます。' },
  { id: 'form', label: 'フォームエラー', what: 'CRCデリミタを、0(ドミナント)で送りました。', why: '必ず1になるはずの場所が0でした。', fix: '固定の区間(CRCデリミタ、ACKデリミタ、EOF)を順に見ます。' },
  { id: 'ack', label: 'ACKなし', what: '受信側のノードを、線から外しました。', why: 'ACKスロットで、だれもドミナントを出しませんでした。', fix: '相手の電源、断線、ビットレートの違いを疑います。「異常を続ける」で、TECが128で止まることも確かめられます。' },
];
export const canCheck = (c: Config) => {
  if (!c.ext && Number(c.id) > 0x7ff) return '標準IDは、0〜7FFです。大きいIDを使うときは「拡張ID」を選びます。';
  if (c.arb && !c.extB && Number(c.idB) > 0x7ff) return 'ノードBの標準IDは、0〜7FFです。';
  if (c.arb && !!c.ext === !!c.extB && Number(c.id) === Number(c.idB)) return '同じIDを2台が同時に送ると、順番争いで決着がつきません。違うIDにしてください。';
  return null;
};
export const COMMON_FIELDS: Protocol['fields'] = [
  { key: 'arb', label: 'ノードBも同時に送る', type: 'check', side: 'tx' },
  { key: 'idB', label: 'ノードBのID', type: 'hex', min: 0, max: 0x1fffffff, side: 'tx', show: (c) => !!c.arb },
  { key: 'extB', label: 'ノードBは拡張ID', type: 'check', side: 'tx', show: (c) => !!c.arb },
  { key: 'baudError', label: '送信側の速さのずれ', type: 'number', min: -5, max: 5, step: 0.1, unit: '%', side: 'tx', more: true },
  { key: 'tec', label: 'ノードAのTECの初期値', type: 'number', min: 0, max: 255, step: 1, side: 'tx', more: true, help: '128以上でエラーパッシブ' },
  { key: 'rec', label: 'ノードAのRECの初期値', type: 'number', min: 0, max: 135, step: 1, side: 'tx', more: true },
  { key: 'count', label: '連続送信で、最後のデータを1ずつ増やす', type: 'check', side: 'tx', more: true },
];

export const can: Protocol = {
  id: 'can',
  name: 'CAN',
  lead: '2本の線の電圧の差で0と1を送る方式です。どのノードからも送れて、同時に送ったときはIDの小さいほうが優先されます。',
  unit: { name: 'bit', us: (c) => 1000 / Number(c.baud) },
  defaults: DEFAULTS,
  counts: [6, 18, 40],
  fields: [
    { key: 'id', label: 'ID(16進数)', type: 'hex', min: 0, max: 0x1fffffff, side: 'tx' },
    { key: 'ext', label: '拡張ID(29bit)', type: 'check', side: 'tx' },
    { key: 'data', label: 'データ(16進数)', type: 'bytes', min: 0, max: 8, side: 'tx', help: '0〜8byte。空白で区切ります' },
    { key: 'baud', label: '速さ', type: 'select', options: BAUDS, side: 'tx' },
    ...COMMON_FIELDS,
    { key: 'rxSame', label: '送信側の速さに合わせる', type: 'check', side: 'rx' },
    { key: 'rxBaud', label: '速さ', type: 'select', options: BAUDS, side: 'rx', show: (c) => !c.rxSame },
    { key: 'rxSample', label: 'サンプル点', type: 'number', min: 50, max: 90, step: 1, unit: '%', side: 'rx', help: 'ビットの始まりから、読むまでの位置' },
  ],
  samples: [
    { id: 'basic', title: '3byteのデータを送る', tryThis: '「S」の印がスタッフビットです。データを 00 00 に変えると、増えます。', config: {} },
    { id: 'ext', title: '拡張ID(29bit)', tryThis: 'IDEが1になり、IDの残り18bitが続きます。', config: { ext: true, id: 0x18daf110, data: [2, 0x3e, 0] } },
    { id: 'stuff', title: 'スタッフビットの多いデータ', tryThis: '同じ値が続くデータでは、5bitごとに反対の値が入ります。', config: { id: 0, data: [0, 0, 0xff, 0xff] } },
    { id: 'arb', title: '2台が同時に送る', tryThis: '波形の下の表で、1bitずつの争いを見てください。連続送信にすると、負けたほうが次に送り直します。', config: { arb: true, id: 0x123, idB: 0x120 } },
    { id: 'passive', title: 'エラーパッシブの手前', tryThis: '「ACKなし」を押すと、TECが128になります。「異常を続ける」で、次からのフラグがリセッシブに変わります。', config: { tec: 120 }, sequence: true },
  ],
  faults: FAULTS,
  check: canCheck,
  transmit: (c, run) => simulate(c, run, CAN_KIT),
  rxSettings,
  receive: (signal, rx) => receiveCan(signal, canRx(rx)),
  measure,
};
export { DETECT };
