import type { Config, Measured, Protocol, Reception, Signal, Table } from '../../core/types';
import { hex, num } from '../../core/wave';
import type { Timing } from '../can/bus';
import { buildCan, FD_LENGTHS, stuffCode, type Built, type FrameSpec, type WireBit } from '../can/frame';
import { activeSender, BAUDS, breakForm, COMMON_FIELDS, canCheck, describe, MEANING, measureErrors, measureStuff, measureVolts, simulate, type Kit } from '../can';
import { digits, receiveCan, type CanFrame, type CanRx } from '../can/receive';

const bin = (v: number) => v.toString(2).padStart(4, '0');

/** BRSとCRCデリミタは、サンプル点で速さが変わる。1フレームにかかる時間 */
export function duration(wire: WireBit[], t: Timing): number {
  let fast = false;
  let sum = 0;
  for (const b of wire) {
    sum += fast ? t.data * t.sampleData : t.nominal * t.sample;
    if (b.field === 'brs' && !b.stuff) fast = b.bit === 1;
    if (b.field === 'crcdel') fast = false;
    sum += fast ? t.data * (1 - t.sampleData) : t.nominal * (1 - t.sample);
  }
  return sum;
}
const timing = (c: Config): Timing => ({ nominal: 1000 / Number(c.baud), sample: Number(c.sample) / 100, data: 1000 / Number(c.dataBaud), sampleData: Number(c.sampleData) / 100 });

/** 同じデータを、CANとCAN FDで送ったときの比較 */
export function compare(c: Config, spec: FrameSpec): Table {
  const t = timing(c);
  const cost = (frames: FrameSpec[]) => {
    const wires = frames.map((f) => buildCan(f).wire);
    // フレームの間の3bitも数える
    const us = wires.reduce((a, w) => a + duration(w, t) + 3 * t.nominal, 0);
    return { frames: frames.length, bits: wires.reduce((a, w) => a + w.length, 0), us, rate: (spec.data.length * 8 * 1000) / us };
  };
  const chunks = Array.from({ length: Math.max(1, Math.ceil(spec.data.length / 8)) }, (_, i) => spec.data.slice(i * 8, i * 8 + 8));
  const classic = cost(chunks.map((data) => ({ id: spec.id, ext: spec.ext, data })));
  const fd = cost([{ ...spec, fd: true, brs: !!c.brs }]);
  const row = (name: string, f: (x: typeof fd) => string) => [name, f(classic), f(fd)];
  return {
    title: 'CANとの比較',
    note: `データ${spec.data.length}byteを、同じIDで送る場合です。CANは1フレームに8byteまでなので、${classic.frames}フレームに分けます。`,
    head: ['項目', 'CAN', 'CAN FD'],
    rows: [
      row('フレームの数', (x) => `${x.frames}`),
      row('線に出るビット数', (x) => `${x.bits}bit`),
      row('かかる時間', (x) => `${num(x.us, 1)}us`),
      ...(spec.data.length ? [row('データが届く速さ', (x) => `${num(x.rate, 0)}kbit/s`)] : []),
      ['r0の場所のビット', 'r0 = 0', 'FDF = 1'],
      ['速さの切り替え', 'なし', c.brs ? `BRS = 1(${num(Number(c.baud), 0)} → ${num(Number(c.dataBaud), 0)}kbit/s)` : 'BRS = 0(切り替えない)'],
      ['CRC', 'CRC15、スタッフビットは計算しない', `CRC${spec.data.length > 16 ? 21 : 17}、スタッフビットも計算する`],
    ],
  };
}

function explainFd(field: string, built: Built, f: FrameSpec): { value: string; how?: string[] } | null {
  if (!f.fd) return describe(field, built, f);
  const n = f.data.length;
  if (field === 'dlc') return { value: `${FD_LENGTHS.indexOf(n)} → ${n}byte`, how: n > 8 ? ['9〜15は、12、16、20、24、32、48、64byteを表します'] : [] };
  if (field === 'brs') return { value: f.brs ? '1 → 速くする' : '0 → 速さは変えない' };
  if (field === 'esi') return { value: f.esi ? '1 → エラーパッシブ' : '0 → エラーアクティブ' };
  if (field === 'sc') return { value: bin(built.sc!.code), how: [`動的スタッフビットは${built.sc!.count}個。8で割った余りは${built.sc!.count % 8}`, `グレイコードにすると ${bin(built.sc!.code).slice(0, 3)}、偶数パリティは ${bin(built.sc!.code)[3]}`] };
  if (field === 'crc') {
    const wide = n > 16;
    return {
      value: hex(built.crc, wide ? 6 : 5),
      how: [
        `データが${wide ? '20byte以上なのでCRC21(0x302899)' : '16byte以下なのでCRC17(0x3685B)'}を使います`,
        `SOFからStuff Countまでの${built.covered.length}bitを使います。動的スタッフビットを含み、固定スタッフビットは含みません`,
        `初期値は最上位だけ1(${wide ? '0x100000' : '0x10000'})。1bitごとに左へ動かし、あふれた1と入力が違えば多項式をXORします`,
        `計算した値は ${hex(built.crc, wide ? 6 : 5)}`,
      ],
    };
  }
  return describe(field, built, f);
}

/** 固定スタッフビットを1つ、直前のビットと同じ値にする。エラーフラグと見分けられるように、1が続く場所を優先する */
const breakFixed = (wire: WireBit[]) => {
  const all = wire.map((b, i) => (b.fixed ? i : -1)).filter((i) => i >= 0);
  const at = all.find((i) => wire[i - 1].bit === 1) ?? all[2];
  return wire.map((b, i) => (i === at ? { ...b, bit: (1 - b.bit) as 0 | 1 } : b));
};

const KIT: Kit = {
  fd: true,
  timing,
  spec: (c, who, data, passive) => ({
    ...(who === 'A' ? { id: Number(c.id), ext: !!c.ext } : { id: Number(c.idB), ext: !!c.extB }), data,
    ...(c.fd ? { fd: true, brs: !!c.brs, esi: passive } : {}),
  }),
  wrong: (fault) => (fault === 'crc' ? { crc: 1 } : fault === 'count' ? { count: 1 } : {}),
  alter: (fault, wire) => (fault === 'fixed' ? breakFixed(wire) : breakForm(fault, wire)),
  describe: explainFd,
  meaning: {
    ...MEANING,
    rrs: 'CANのRTRの場所です。CAN FDにリモートフレームはないので、いつも0を送ります。',
    fdf: 'FD Format。1なら、ここから先はCAN FDの形です。CANでは予約のビット(0)でした。',
    res: '将来のための予約で、0を送ります。',
    brs: 'Bit Rate Switch。1なら、このビットのサンプル点からデータ区間の速さに切り替えます。',
    esi: 'Error State Indicator。送信側がエラーパッシブなら1です。',
    sc: 'データの終わりまでに入れたスタッフビットの数です。数え違いを、受信側が見つけられます。',
    crc: 'SOFからStuff Countまでを使って計算した、誤り検出の値です。',
    crcdel: 'CRCの終わりを示す1です。速くしていた場合は、このビットのサンプル点で元の速さに戻ります。',
  },
  tables: (c, spec) => [compare(c, spec)],
};

const RX = (c: Config): CanRx => ({ baud: Number(c.rxBaud) * 1000, sample: Number(c.rxSample) / 100, fd: { baud: Number(c.rxData) * 1000, sample: Number(c.rxSampleData) / 100 } });
const rxSettings = (c: Config): Config => ({
  rxBaud: c.rxSame ? c.baud : c.rxBaud, rxData: c.rxSame ? c.dataBaud : c.rxData,
  rxSample: c.rxSame ? c.sample : c.rxSample, rxSampleData: c.rxSame ? c.sampleData : c.rxSampleData,
});

const at = (value: number | null, text: string, [start, end]: [number, number], accepted?: boolean): Measured => ({ value, text, start, end, accepted });

function measure(signal: Signal, reception: Reception, index: number, settings: Config): Record<string, Measured[]> {
  const f = (reception as Reception<CanFrame>).frames[index];
  if (!f) return {};
  const rx = RX(settings);
  const nominal = 1e6 / rx.baud;
  const p = f.parser;
  const n = p.log.length;
  const whole: [number, number] = [f.start, f.times[n]];
  const last: [number, number] = [f.times[n - 1], f.times[n]];
  const span = (field: string): [number, number] => {
    const i = p.log.findIndex((b) => b.field === field);
    return i < 0 ? whole : [f.times[i], f.times[i + p.log.filter((b) => b.field === field).length]];
  };
  const out: Record<string, Measured[]> = {
    ...measureVolts(signal, f, 'FD-', { dom: '03', h: '04', l: '05', rec: '06', rxDom: '19', rxRec: '20' }),
    ...measureErrors(reception, index, f, nominal, { form: 'FD-11', gap: 'FD-16', flag: 'FD-17', delimiter: 'FD-18', ackRx: 'FD-24', formRx: 'FD-25' }),
  };
  if (f.bitUs) out['FD-01'] = [at(1000 / f.bitUs, `${num(1000 / f.bitUs, 1)}kbit/s`, whole)];
  out['FD-02'] = [at(null, f.dataUs ? `${num(1000 / f.dataUs, 1)}kbit/s(上限は製品ごとに決まります)` : '速さを切り替えていないか、測れるだけの変化がありません', whole)];
  out['FD-26'] = [at(null, 'ノードの中の値なので、波形では測れません(連続送信の一覧で確かめられます)', whole)];
  const stuff = p.error?.code === 'stuff';
  out['FD-07'] = [measureStuff(f, nominal)];
  out['FD-21'] = [at(stuff ? 1 : 0, stuff ? '6bit目 → 異常と判定' : '違反なし → 受け入れ', stuff ? last : whole, !stuff)];
  if (!p.fd) {
    const note = 'CANのフレームなので、対象外です';
    for (const id of ['08', '09', '10', '12', '13', '14', '15', '22', '23']) out[`FD-${id}`] = [at(null, note, whole)];
    return out;
  }
  const fixedBad = p.error?.field === 'fsb';
  if (fixedBad) {
    // 必ず1になる区間には、まだ届いていない
    out['FD-11'] = [at(null, '固定スタッフビットの誤りで止まり、測れません', last)];
    out['FD-25'] = [at(null, '固定スタッフビットの誤りで止まり、測れません', last)];
  }
  if (p.error?.field === 'res') out['FD-11'] = [at(null, 'resの誤りで止まり、測れません', last)];
  const fixed = p.log.filter((b) => b.fixed).length;
  if (fixed) {
    // 0が続いたときは、だれかのエラーフラグが重なっただけかもしれない。1が続き、ESIが0なら、送信側の違反と言える
    const sure = p.log[n - 1].bit === 1 && activeSender(f);
    out['FD-09'] = [at(fixedBad ? (sure ? 1 : null) : 0, fixedBad ? `${fixed}個目が、直前のビットと同じ値${sure ? '' : '。規則違反か、エラーフラグか、波形だけでは分かりません'}` : `${fixed}個、すべて直前のビットの反対`, fixedBad ? last : [span('sc')[0], span('crc')[1]])];
    out['FD-22'] = [at(fixedBad ? 1 : 0, fixedBad ? '直前のビットと同じ → フォームエラーと判定' : '異常なし → 受け入れ', fixedBad ? last : [span('sc')[0], span('crc')[1]], !fixedBad)];
  }
  if (p.sc) {
    const text = `受信 ${bin(p.sc.got)} / 数えた${p.sc.count}個は ${bin(stuffCode(p.sc.count))}`;
    out['FD-08'] = [at(p.scOk ? 0 : 1, text, span('sc'))];
  }
  if (p.crc) {
    const text = `受信 ${hex(p.crc.got, digits(p))} / 計算 ${hex(p.crc.expected, digits(p))}`;
    out['FD-10'] = [at(p.crc.got - p.crc.expected, `CRC${p.data.length > 16 ? 21 : 17}、${text}`, span('crc'))];
    out['FD-23'] = [at(p.crcOk ? 0 : 1, `Stuff Countは${p.scOk ? '一致' : '不一致'}、CRCは${p.crc.got === p.crc.expected ? '一致' : '不一致'} → ${p.crcOk ? '受け入れ' : '使わない'}`, [span('sc')[0], span('crc')[1]], p.crcOk)];
  }
  const res = p.log.find((b) => b.field === 'res' && !b.stuff);
  const rrs = p.log.find((b) => b.field === 'rrs' && !b.stuff);
  if (res && rrs) out['FD-12'] = [at(res.bit + rrs.bit, `RRS ${rrs.bit}、res ${res.bit}`, [span('rrs')[0], span('res')[1]])];
  if (p.dlc !== null) out['FD-13'] = [at(FD_LENGTHS[p.dlc], `DLC ${p.dlc} → ${FD_LENGTHS[p.dlc]}byte`, span('dlc'))];
  out['FD-14'] = [at(null, `ESI ${p.esi ? 1 : 0}。送信側の状態は、波形からは確かめられません(「ノードの中の状態」と比べられます)`, span('esi'))];
  const brs = span('brs');
  out['FD-15'] = [at(null, p.brs ? `BRSは${num(brs[1] - brs[0], 2)}us。切り替えの位置は受信側の設定から決めているので、波形だけでは確かめられません` : 'BRSが0なので、速さを切り替えません', brs)];
  return out;
}

const DATA_BAUDS = [500, 1000, 2000, 5000, 8000].map((v) => ({ value: v, label: v < 1000 ? `${v}kbit/s` : `${v / 1000}Mbit/s` }));
/** CAN FDのフレームにしかない場所の異常は、CANのフレームでは起こせない */
const isFd = (c: Config) => !!c.fd;
const ramp = (n: number) => Array.from({ length: n }, (_, i) => (i * 17) & 255);
const DEFAULTS: Config = {
  id: 0x123, ext: false, data: ramp(12), fd: true, brs: true, baud: 500, dataBaud: 2000, sample: 80, sampleData: 80,
  baudError: 0, count: false, arb: false, idB: 0x120, extB: false, tec: 0, rec: 0,
  rxSame: true, rxBaud: 500, rxData: 2000, rxSample: 80, rxSampleData: 80,
};

export const canfd: Protocol = {
  id: 'canfd',
  name: 'CAN FD',
  lead: 'CANを広げた方式(ISO版)です。1フレームで64byteまで送れて、データの間だけ速くできます。',
  unit: { name: 'bit', us: (c) => 1000 / Number(c.baud) },
  defaults: DEFAULTS,
  counts: [6, 18, 40],
  fields: [
    { key: 'id', label: 'ID(16進数)', type: 'hex', min: 0, max: 0x1fffffff, side: 'tx' },
    { key: 'ext', label: '拡張ID(29bit)', type: 'check', side: 'tx' },
    { key: 'data', label: 'データ(16進数)', type: 'bytes', min: 0, max: 64, side: 'tx', help: '0〜8、12、16、20、24、32、48、64byte' },
    { key: 'fd', label: 'CAN FDで送る(FDF = 1)', type: 'check', side: 'tx', help: '外すと、CANのフレームになります' },
    { key: 'brs', label: 'データの間だけ速くする(BRS = 1)', type: 'check', side: 'tx', show: (c) => !!c.fd },
    { key: 'baud', label: 'はじめと終わりの速さ', type: 'select', options: BAUDS, side: 'tx' },
    { key: 'dataBaud', label: 'データ区間の速さ', type: 'select', options: DATA_BAUDS, side: 'tx', show: (c) => !!c.fd && !!c.brs },
    ...COMMON_FIELDS,
    { key: 'sample', label: 'ノードのサンプル点', type: 'number', min: 50, max: 90, step: 1, unit: '%', side: 'tx', more: true, help: 'この位置で速さが切り替わります' },
    { key: 'sampleData', label: 'ノードのサンプル点(データ区間)', type: 'number', min: 50, max: 90, step: 1, unit: '%', side: 'tx', more: true },
    { key: 'rxSame', label: '送信側と同じ設定にする', type: 'check', side: 'rx' },
    { key: 'rxBaud', label: 'はじめと終わりの速さ', type: 'select', options: BAUDS, side: 'rx', show: (c) => !c.rxSame },
    { key: 'rxData', label: 'データ区間の速さ', type: 'select', options: DATA_BAUDS, side: 'rx', show: (c) => !c.rxSame },
    { key: 'rxSample', label: 'サンプル点', type: 'number', min: 50, max: 90, step: 1, unit: '%', side: 'rx', show: (c) => !c.rxSame },
    { key: 'rxSampleData', label: 'サンプル点(データ区間)', type: 'number', min: 50, max: 90, step: 1, unit: '%', side: 'rx', show: (c) => !c.rxSame },
  ],
  samples: [
    { id: 'basic', title: '12byteを速く送る', tryThis: 'BRSの後で、波形が細かくなります。CRCデリミタで元に戻ります。', config: {} },
    { id: 'long', title: '64byteを1フレームで送る', tryThis: '波形の下の「CANとの比較」で、CANなら何フレームいるかを見てください。', config: { data: ramp(64) } },
    { id: 'slow', title: '速さを切り替えない(BRS = 0)', tryThis: 'データの間も、同じ速さです。', config: { brs: false } },
    { id: 'classic', title: '同じ線でCANのフレームを送る', tryThis: 'FDFの場所がr0(0)になります。CAN FDのノードは、CANのフレームも読めます。', config: { fd: false, data: ramp(8) } },
    { id: 'esi', title: 'エラーパッシブのノードが送る', tryThis: 'ESIが1になります。ほかのノードは、送信側の調子が悪いことを知れます。', config: { tec: 130 } },
    { id: 'arb', title: '2台が同時に送る', tryThis: '順番争いの間は遅いままです。勝者が決まった後に速くします。', config: { arb: true } },
  ],
  faults: [
    { id: 'bit', label: 'ビット誤り', what: 'データの1bitを、外からの乱れで反転させました(データに1のビットが無いときは、CRCの1bitです)。', why: '送信側のAは、送った値と線の値が違うことに気付き、元の速さに戻してからエラーフラグを出しました。', fix: '速い区間の途中から、急に長い0が続く場所を探します。' },
    { id: 'stuff', label: 'スタッフエラー', what: '送信側が、データまでの区間のスタッフビットを反転しました。', why: '同じ値が6bit続きました。', fix: '「S」の印の前後で、同じ値がいくつ続いているかを数えます。' },
    { id: 'count', show: isFd, label: 'Stuff Countの誤り', what: 'スタッフビットの数を、1つ多く知らせました。CRCは、その値で正しく計算しています。', why: 'CRCは合っていますが、受信側が数えた数と違います。CRCエラーとして扱い、ACKを返しません。', fix: 'CRCとStuff Countを、別々に確かめます。' },
    { id: 'fixed', show: isFd, label: '固定スタッフビットの誤り', what: '固定スタッフビットを1つ、直前のビットと同じ値にしました。', why: '必ず反対になるはずの場所です。スタッフエラーではなく、フォームエラーとして扱います。', fix: '「F」の印が、すぐ前のビットの反対になっているかを見ます。' },
    { id: 'crc', label: 'CRC不一致', what: 'CRCの値を1bit変えて送りました。', why: '受信側が計算した値と合わないので、ACKを返しません。', fix: 'データの長さで、CRC17とCRC21のどちらを使うかも確かめます。' },
    { id: 'form', label: 'フォームエラー', what: 'CRCデリミタを、0(ドミナント)で送りました。', why: '必ず1になるはずの場所が0でした。', fix: '固定の区間(CRCデリミタ、ACKデリミタ、EOF)を順に見ます。' },
    { id: 'ack', label: 'ACKなし', what: '受信側のノードを、線から外しました。', why: 'ACKスロットで、だれもドミナントを出しませんでした。', fix: '相手の電源、断線のほかに、相手がCAN FDに対応しているかも確かめます。' },
  ],
  check: (c) => {
    const n = (c.data as number[]).length;
    if (!c.fd && n > 8) return `CANのフレームで送れるのは8byteまでです。いまは${n}byteです。`;
    if (!FD_LENGTHS.includes(n)) return `CAN FDで送れる長さは、0〜8、12、16、20、24、32、48、64byteです。いまは${n}byteです。`;
    if (c.fd && c.brs && Number(c.dataBaud) < Number(c.baud)) return 'データ区間の速さは、はじめと終わりの速さ以上にします。';
    return canCheck(c);
  },
  transmit: (c, run) => simulate(c, run, KIT),
  rxSettings,
  receive: (signal, rx) => receiveCan(signal, RX(rx)),
  measure,
};
