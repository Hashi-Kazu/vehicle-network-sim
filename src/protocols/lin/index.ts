import { limits } from '../../core/requirements';
import type { Config, Measured, Protocol, Reception, Run, Segment, Signal, Transmission } from '../../core/types';
import { bin, hex, num, Pen, trace } from '../../core/wave';
import { checksum, checksumSteps, modelFor, pid, type Model } from './calc';
import { fallsOf, linLine, linRx, syncBit, receiveLin, SAMPLE, VBAT, type LinFrame } from './receive';

const RECESSIVE = 12;
const DOMINANT = 1;
const byte = (v: number) => hex(v);

function transmit(c: Config, run: Run): Transmission {
  const pen = new Pen();
  const frames: Transmission['frames'] = [];
  const nominal = 1e6 / Number(c.baud);
  const id = Number(c.id);
  const model = c.model as Model;
  pen.hold(RECESSIVE, nominal * 4);

  for (let n = 0; n < run.count; n++) {
    const faulty = !!run.fault && n >= run.from && n < run.from + run.length;
    const fault = faulty ? run.fault : null;
    const speed = 1 + Number(c.baudError) / 100 + (fault === 'baud' ? -0.2 : 0);
    const master = nominal / speed;
    // スレーブは、Syncから測ったマスターの1bitに合わせて送る
    const slave = master / (1 + Number(c.slaveError) / 100 + (fault === 'drift' ? 0.08 : 0));
    const data = [...(c.data as number[])];
    if (c.count) data[data.length - 1] = (data[data.length - 1] + n) & 255;
    const segments: Segment[] = [];
    const start = pen.time;
    const mark = (from: number, seg: Omit<Segment, 'start' | 'end' | 'id'>) => segments.push({ ...seg, id: `${n}-${segments.length}`, start: from, end: pen.time });
    const send = (value: number, bit: number, stop = true) => {
      pen.hold(DOMINANT, bit);
      for (let k = 0; k < 8; k++) pen.hold((value >> k) & 1 ? RECESSIVE : DOMINANT, bit);
      pen.hold(stop ? RECESSIVE : DOMINANT, bit);
    };
    const order = (v: number, stop = true) => `送る順(LSBが先): 0(スタート) ${[...bin(v, 8)].reverse().join(' ')} ${stop ? '1(ストップ)' : '0(ストップのはずの場所)'}`;

    const breakBits = fault === 'short-break' ? 10 : Number(c.breakBits);
    pen.hold(DOMINANT, breakBits * master);
    mark(start, { name: 'Break', kind: 'sync', value: `${num(breakBits)}bit`, meaning: 'フレームの始まりの合図です。ふつうのデータには出てこない長さの、ドミナント(0)です。', how: [`${num(breakBits)} × ${num(master)}us = ${num(breakBits * master)}us`, 'データで0が続くのは、スタートを入れても最大9bitです'] });
    let from = pen.time;
    pen.hold(RECESSIVE, Number(c.delimiter) * master);
    mark(from, { name: 'デリミタ', kind: 'idle', value: `${num(Number(c.delimiter))}bit`, meaning: 'Breakの終わりを示すリセッシブ(1)です。' });
    from = pen.time;
    send(0x55, master);
    mark(from, { name: 'Sync', kind: 'sync', value: '0x55', meaning: 'スレーブが、マスターの1bitの長さを測るための区間です。0と1が交互に並びます。', how: [order(0x55), `立ち下がりから立ち下がりまでの4つ分(8bit)を測り、8で割ります: ${num(master * 8)}us ÷ 8 = ${num(master)}us`] });
    from = pen.time;
    const right = pid(id);
    const sentPid = fault === 'parity' ? right ^ 0x40 : right;
    const b = (k: number) => (id >> k) & 1;
    send(sentPid, master);
    mark(from, { name: 'PID', kind: 'id', value: byte(sentPid), meaning: 'ID 6bitに、パリティ2bitを付けたものです。どのノードが応答するかは、IDで決まります。', how: [
      `P0 = ID0^ID1^ID2^ID4 = ${b(0)}^${b(1)}^${b(2)}^${b(4)} = ${(right >> 6) & 1}`, `P1 = !(ID1^ID3^ID4^ID5) = !(${b(1)}^${b(3)}^${b(4)}^${b(5)}) = ${right >> 7}`,
      `PID = ID ${hex(id)} + P0×0x40 + P1×0x80 = ${hex(right)}`, order(sentPid), ...(sentPid === right ? [] : [`正しい値は ${hex(right)} ですが、P0を反転して送っています`]),
    ] });
    const headerEnd = pen.time;

    if (fault === 'short') {
      from = pen.time;
      pen.hold(DOMINANT, nominal * 200);
      mark(from, { name: '短絡', kind: 'error', value: 'ドミナントのまま', meaning: '信号線がGNDに触れて、ドミナントのままです。' });
      pen.hold(RECESSIVE, nominal * 14);
    } else if (fault !== 'no-response' && fault !== 'parity') {
      if (Number(c.space)) {
        from = pen.time;
        pen.hold(RECESSIVE, Number(c.space) * master);
        mark(from, { name: '応答の空き', kind: 'idle', value: `${num(Number(c.space))}bit`, meaning: 'ヘッダーから応答までの空き時間です。' });
      }
      const sum = checksum(data, id, model);
      for (const [k, d] of data.entries()) {
        if (fault === 'incomplete' && k === data.length - 1) break;
        from = pen.time;
        const value = fault === 'flip' && k === 0 ? d ^ 0x10 : d;
        const stop = !(fault === 'framing' && k === 0);
        send(value, slave, stop);
        mark(from, { name: `データ${k + 1}`, kind: 'data', value: byte(value), meaning: `データの${k + 1}byte目です。下の位のビット(LSB)から送ります。`, how: [order(value, stop), ...(value === d ? [] : [`${byte(d)} を送ったつもりが、途中で1bit化けました`])] });
        // ストップの場所が0のままだと、次の立ち下がりが無くなる
        if (!stop) pen.hold(RECESSIVE, slave);
      }
      if (fault !== 'incomplete') {
        from = pen.time;
        const sent = fault === 'checksum' ? sum ^ 1 : sum;
        send(sent, slave);
        mark(from, { name: 'チェックサム', kind: 'check', value: byte(sent), meaning: `データの誤りを見つけるための値です。${modelFor(id, model) === 'classic' ? 'Classic: データだけから計算します。' : 'Enhanced: PIDも含めて計算します。'}`, how: [...checksumSteps(data, id, model), ...(sent === sum ? [] : [`正しい値は ${byte(sum)} ですが、わざと ${byte(sent)} を送っています`])] });
      }
    }
    // 次のヘッダーまでは、応答の最大の長さを待つ
    from = pen.time;
    pen.hold(RECESSIVE, Math.max(nominal * 4, headerEnd + 10 * (data.length + 1) * (limits('LIN-11').max / 100) * master + 4 * nominal - pen.time));
    mark(from, { name: '空き', kind: 'idle', value: `${num((pen.time - from) / nominal, 1)}bit`, meaning: '次のヘッダーを待つ時間です。応答が遅れてもよいように、余裕を取ります。' });
    frames.push({ start, end: pen.time, label: `${n + 1}`, segments, faulty });
  }
  return { signal: { traces: [{ name: 'LIN', points: pen.points }], end: pen.time }, frames };
}

const rxSettings = (c: Config): Config =>
  c.rxSame ? { rxBaud: c.baud, rxLength: (c.data as number[]).length, rxModel: c.model } : { rxBaud: c.rxBaud, rxLength: c.rxLength, rxModel: c.rxModel };

function measure(signal: Signal, reception: Reception, index: number, settings: Config, window?: [number, number]): Record<string, Measured[]> {
  const rx = linRx(settings);
  const nominal = 1e6 / rx.baud;
  const f = (reception as Reception<LinFrame>).frames[index];
  const out: Record<string, Measured[]> = {};
  const at = (value: number | null, text: string, start: number, end: number, accepted?: boolean): Measured => ({ value, text, start, end, accepted });
  const loose = reception.loose.filter((x) => window && x.at >= window[0] - 1e-6 && x.at < window[1]);
  for (const x of loose) {
    const bits = (x.until! - x.at) / nominal;
    if (x.code === 'no-break') {
      // 受信側は無視するが、続くSyncから送信側の1bitが分かれば、送信側の要件はそれで測る
      const bit = syncBit(fallsOf(linLine(signal)), x.until!, nominal, window![1]);
      const own = (x.until! - x.at) / (bit ?? nominal);
      out['LIN-02'] = [at(own, `${num(own)}bit`, x.at, x.until!)];
      if (bit) {
        const off = (nominal / bit - 1) * 100;
        out['LIN-01'] = [at(1000 / bit, `${num(1000 / bit)}kbit/s`, x.until!, x.until! + 11 * bit)];
        out['LIN-14'] = [at(off, `${num(off)}%`, x.until!, x.until! + 11 * bit)];
      }
      out['LIN-17'] = [at(bits, `${num(bits)}bit → Breakとしない`, x.at, x.until!, false)];
    }
  }
  if (!f) return out;

  const bit = f.bitUs;
  const known = !!f.id || f.code === 'baud';
  const baud = 1000 / bit;
  const breakBits = (f.breakEnd - f.breakStart) / bit;
  const syncAt: [number, number] = [f.syncStart, f.syncStart + 10 * bit];
  if (known) {
    out['LIN-01'] = [at(baud, `${num(baud)}kbit/s`, ...syncAt)];
    const off = (nominal / bit - 1) * 100;
    out['LIN-14'] = [at(off, `${num(off)}%`, ...syncAt)];
    out['LIN-18'] = [at(off, `${num(off)}% → ${f.code === 'baud' ? '使わない' : '受け入れ'}`, ...syncAt, f.code !== 'baud')];
    out['LIN-03'] = [at((f.syncStart - f.breakEnd) / bit, `${num((f.syncStart - f.breakEnd) / bit)}bit`, f.breakEnd, f.syncStart)];
    out['LIN-02'] = [at(breakBits, `${num(breakBits)}bit`, f.breakStart, f.breakEnd)];
  }
  out['LIN-17'] = [at((f.breakEnd - f.breakStart) / nominal, `${num((f.breakEnd - f.breakStart) / nominal)}bit → Breakとする`, f.breakStart, f.breakEnd, true)];
  if (f.code !== 'baud' && Number.isFinite(f.syncStart)) {
    out['LIN-04'] = [at(f.sync, hex(f.sync), ...syncAt)];
    out['LIN-19'] = [at(f.sync, `${hex(f.sync)} → ${f.code === 'sync' ? '使わない' : '受け入れ'}`, ...syncAt, f.code !== 'sync')];
  }

  // 電圧。このフレームの間の、いちばん高いドミナントと、いちばん低いリセッシブ
  const points = trace(signal, 'LIN').points;
  const inside = points.filter((p, i) => p[0] < f.end && (points[i + 1]?.[0] ?? signal.end) > f.start);
  const level = (list: number[], pick: (...v: number[]) => number) => (list.length ? pick(...list) : null);
  const low = level(inside.map((p) => p[1]).filter((v) => v < VBAT / 2), Math.max);
  const high = level(inside.map((p) => p[1]).filter((v) => v >= VBAT / 2), Math.min);
  const percent = (v: number) => `${num(v)}V = 電源電圧の${num((v / VBAT) * 100, 1)}%`;
  if (low !== null) {
    out['LIN-12'] = [at((low / VBAT) * 100, percent(low), f.breakStart, f.breakEnd)];
    out['LIN-15'] = [at((low / VBAT) * 100, `${percent(low)} → ドミナント`, f.breakStart, f.breakEnd, true)];
  }
  if (high !== null) {
    out['LIN-13'] = [at((high / VBAT) * 100, percent(high), f.breakEnd, f.syncStart)];
    out['LIN-16'] = [at((high / VBAT) * 100, `${percent(high)} → リセッシブ`, f.breakEnd, f.syncStart, true)];
  }
  if (!f.id) return out;

  const id = f.id;
  const idAt: [number, number] = [id.start, id.start + 10 * bit];
  const wrong = id.value === pid(id.value & 63) ? 0 : 1;
  const all = [id, ...f.bytes];
  const bad = all.find((b) => !b.stop);
  const framed = bad ?? all[0];
  out['LIN-24'] = [at(SAMPLE, `${SAMPLE}/16の位置で読んでいます`, id.start, id.start + bit)];
  out['LIN-07'] = [at(bad ? 1 : 0, bad ? 'ストップが0のbyteがあります' : `調べた${all.length}byteは正しい形`, framed.start, framed.start + 10 * bit)];
  out['LIN-23'] = [at(bad ? 1 : 0, bad ? 'ストップが0 → 異常と判定' : '異常なし → 受け入れ', framed.start, framed.start + 10 * bit, !bad)];
  if (!id.stop) return out;
  out['LIN-05'] = [at(wrong, `受信 ${hex(id.value)} / 計算 ${hex(pid(id.value & 63))}`, ...idAt)];
  out['LIN-20'] = [at(wrong, wrong ? '不一致 → 無視' : '一致 → 受け入れ', ...idAt, f.code !== 'parity')];
  const header = (idAt[1] - f.start) / bit;
  out['LIN-10'] = [at(header, `${num(header)}bit`, f.start, idAt[1])];
  if (wrong) return out;

  const want = rx.length + 1;
  const missing = bad ? null : Math.max(0, want - f.bytes.length);
  out['LIN-22'] = [at(missing, missing === null ? '途中で受信をやめました' : missing ? `${missing}byte不足 → 異常と判定` : '不足なし → 受け入れ', idAt[1], Math.max(f.end, idAt[1] + bit), missing === null ? undefined : !['no-response', 'incomplete'].includes(f.code ?? ''))];
  if (f.bytes.length === want && !bad) {
    const data = f.bytes.slice(0, -1).map((b) => b.value);
    const sum = f.bytes[want - 1];
    const right = checksum(data, id.value & 63, rx.model);
    const sumAt: [number, number] = [sum.start, sum.start + 10 * bit];
    out['LIN-06'] = [at(f.code === 'extra' ? null : data.length, f.code === 'extra' ? '決めた数より多く来ています' : `${data.length}byte`, f.bytes[0].start, sum.start)];
    out['LIN-08'] = [at(sum.value - right, `受信 ${hex(sum.value)} / 計算 ${hex(right)}`, ...sumAt)];
    out['LIN-21'] = [at(sum.value - right, sum.value === right ? '一致 → 受け入れ' : `不一致 → ${f.code === 'checksum' ? '使わない' : '受け入れ'}`, ...sumAt, f.code !== 'checksum')];
    if ((id.value & 63) === 0x3c || (id.value & 63) === 0x3d) out['LIN-09'] = [at(sum.value - checksum(data, id.value & 63, 'classic'), `受信 ${hex(sum.value)} / Classic ${hex(checksum(data, id.value & 63, 'classic'))}`, ...sumAt)];
    else out['LIN-09'] = [at(null, 'ID 0x3C、0x3Dのときだけ調べます', ...idAt)];
    const used = ((f.end - idAt[1]) / bit / (10 * want)) * 100;
    out['LIN-11'] = [at(used, `標準 ${10 * want}bitの${num(used, 1)}%`, idAt[1], f.end)];
  }
  // 短絡の判定に使う、いちばん長いドミナント
  const longest = linLine(signal).filter((l) => !l.high && l.start >= f.start - 1e-6 && l.start < f.end).sort((a, b) => b.end - b.start - (a.end - a.start))[0];
  if (longest) out['LIN-26'] = [at((longest.end - longest.start) / nominal, `いちばん長いドミナント ${num((longest.end - longest.start) / nominal)}bit`, longest.start, longest.end, true)];
  return out;
}

const DEFAULTS: Config = {
  id: 0x01, data: [0x4a, 0x55, 0x93, 0xe5], model: 'enhanced', baud: 19200, baudError: 0, slaveError: 0, breakBits: 13, delimiter: 1, space: 0, count: false,
  rxSame: true, rxBaud: 19200, rxLength: 4, rxModel: 'enhanced',
};
const BAUDS = [1000, 2400, 4800, 9600, 10400, 19200, 20000].map((v) => ({ value: v, label: `${num(v / 1000, 1)}kbit/s` }));
const MODELS = [{ value: 'enhanced', label: 'Enhanced(PIDを含む)' }, { value: 'classic', label: 'Classic(データだけ)' }];
const manual = (c: Config) => !c.rxSame;

export const lin: Protocol = {
  id: 'lin',
  name: 'LIN',
  lead: 'マスターが「ヘッダー」で呼びかけ、IDで決まった1台が「レスポンス」を返す方式です。12Vの信号線1本でつながります。',
  unit: { name: 'bit', us: (c) => 1e6 / Number(c.baud) },
  defaults: DEFAULTS,
  counts: [6, 12],
  fields: [
    { key: 'id', label: 'ID(00〜3F)', type: 'hex', min: 0, max: 63, side: 'tx' },
    { key: 'data', label: 'データ(16進数)', type: 'bytes', min: 1, max: 8, side: 'tx', help: '1〜8byte。空白で区切ります' },
    { key: 'model', label: 'チェックサムの方式', type: 'select', options: MODELS, side: 'tx' },
    { key: 'baud', label: '速さ(公称)', type: 'select', options: BAUDS, side: 'tx' },
    { key: 'baudError', label: 'マスターの速さのずれ', type: 'number', min: -30, max: 30, step: 0.1, unit: '%', side: 'tx' },
    { key: 'slaveError', label: 'スレーブの速さのずれ', type: 'number', min: -10, max: 10, step: 0.1, unit: '%', side: 'tx', more: true, help: '同期した後の、マスターとの差' },
    { key: 'breakBits', label: 'Breakの長さ', type: 'number', min: 9, max: 30, step: 0.1, unit: 'bit', side: 'tx', more: true },
    { key: 'delimiter', label: 'デリミタの長さ', type: 'number', min: 0.5, max: 10, step: 0.1, unit: 'bit', side: 'tx', more: true },
    { key: 'space', label: '応答までの空き', type: 'number', min: 0, max: 40, step: 0.1, unit: 'bit', side: 'tx', more: true },
    { key: 'count', label: '連続送信で、最後のデータを1ずつ増やす', type: 'check', side: 'tx', more: true },
    { key: 'rxSame', label: '送信側の公称値に合わせる', type: 'check', side: 'rx' },
    { key: 'rxBaud', label: '速さ(公称)', type: 'select', options: BAUDS, side: 'rx', show: manual },
    { key: 'rxLength', label: 'データの数', type: 'number', min: 1, max: 8, step: 1, unit: 'byte', side: 'rx', show: manual },
    { key: 'rxModel', label: 'チェックサムの方式', type: 'select', options: MODELS, side: 'rx', show: manual },
  ],
  samples: [
    { id: 'basic', title: '4byteの応答を受け取る', tryThis: 'IDを変えると、PIDのパリティとチェックサムが変わります。区間を選ぶと、計算の過程が出ます。', config: {} },
    { id: 'classic', title: 'Classicのチェックサム', tryThis: '同じデータでも、PIDを含めないのでチェックサムが変わります。', config: { model: 'classic' } },
    { id: 'diag', title: '診断用のID 0x3C', tryThis: '方式をEnhancedにしていても、0x3Cと0x3DはClassicで計算します。', config: { id: 0x3c, data: [0x7f, 6, 0xb2, 0, 0xff, 0x7f, 0xff, 0xff] } },
    { id: 'drift', title: '10%遅いマスター', tryThis: 'スレーブはSyncで1bitの長さを測り直すので読めます。ただし、マスターの精度の要件には合いません。', config: { baudError: -10 } },
    { id: 'space', title: '応答がゆっくりなスレーブ', tryThis: '応答までの空きを20bitより長くすると、標準の1.4倍を超えます。', config: { space: 12 } },
  ],
  faults: [
    { id: 'no-response', label: '応答なし', what: 'スレーブが応答しませんでした。', why: 'ヘッダーの後、決めた時間までにデータが来ません。', fix: 'スレーブの電源、断線、IDの設定を確かめます。マスターのヘッダーが正常なことも見ます。' },
    { id: 'checksum', label: 'チェックサム不一致', what: 'チェックサムを、正しい値から1bit変えました。', why: '受信側が計算した値と合いません。', fix: 'データの化けか、ClassicとEnhancedの設定違いを疑います。' },
    { id: 'flip', label: 'データの化け', what: 'データの1byte目を、1bitだけ反転しました。', why: '形は正しいbyteですが、チェックサムが合わなくなります。', fix: '波形の上ではどのbyteが化けたか分かりません。期待するデータと比べます。' },
    { id: 'parity', label: 'パリティ誤り', what: 'PIDのP0を反転しました。', why: 'IDから計算したパリティと合いません。スレーブは応答せず、受信側もこのフレームを無視します。', fix: 'PIDの計算か、IDのビットの化けを疑います。' },
    { id: 'baud', label: '速さのずれ −20%', what: 'マスターが、公称値より20%遅く送りました。', why: 'Syncから測った速さが、受け入れる範囲 ±14%を外れています。', fix: 'マスターのクロックか、受信側の公称値の設定を確かめます。' },
    { id: 'drift', label: '応答だけ速い +8%', what: 'スレーブだけが、8%速く送りました。', why: '1byteの後ろのビットほどずれが積み重なり、隣のビットを読んでしまいます。', fix: 'スレーブが、Syncで正しく合わせ直しているかを確かめます。' },
    { id: 'framing', label: 'ストップビットが0', what: 'データの1byte目の、ストップビットをドミナントにしました。', why: '10bit目は必ず1のはずです。', fix: '速さのずれか、ほかのノードの出力との衝突を疑います。' },
    { id: 'incomplete', label: '応答が途中で終わる', what: '最後のデータとチェックサムを送りませんでした。', why: '必要な数のbyteがそろう前に、待ち時間が過ぎました。', fix: 'データ数の取り決めと、スレーブのリセットを疑います。' },
    { id: 'short-break', label: 'Breakが短い', what: 'Breakを10bitにしました。', why: '受信側が11bit以上と数えないため、フレームの始まりだと分かりません。', fix: 'マスターのBreakの設定を確かめます。' },
    { id: 'short', label: 'GNDへの短絡', what: '応答の途中で、信号線がGNDに触れました。', why: 'ドミナントのままになり、だれも通信できません。', fix: '1台のノードの故障でも、線を共有する全員が止まります。ノードを1台ずつ外して切り分けます。' },
  ],
  check: () => null,
  transmit,
  rxSettings,
  receive: (signal, rx) => receiveLin(signal, linRx(rx)),
  measure,
};
