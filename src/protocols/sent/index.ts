import { limits } from '../../core/requirements';
import type { Config, Measured, Protocol, Reception, Run, Segment, Signal, Transmission } from '../../core/types';
import { bin, num, Pen } from '../../core/wave';
import { crc4, crc4Steps, type CrcMode } from './crc';
import { fallingEdges, receiveSent, sentRx, type SentFrame } from './receive';
import { encodeSlow, SLOW_LENGTH, type SlowMode } from './slow';

const HIGH = 5;
const LOW_TICKS = 5;

/** 連続送信で、最後のデータを1ずつ増やす */
function dataAt(c: Config, index: number): number[] {
  const data = [...(c.data as number[])];
  if (c.count) data[data.length - 1] = (data[data.length - 1] + index) & 15;
  return data;
}

function transmit(c: Config, run: Run): Transmission {
  const pen = new Pen();
  const frames: Transmission['frames'] = [];
  const slowMode = c.slow as SlowMode;
  const slowBits = encodeSlow(slowMode, Number(c.slowId), Number(c.slowData), c.crcMode as CrcMode);
  const nominal = Number(c.tickUs);
  pen.hold(HIGH, nominal * 12);

  for (let n = 0; n < run.count; n++) {
    const plan = run.plan?.[n];
    const fault = plan ? plan.fault : n >= run.from && n < run.from + run.length ? run.fault : null;
    const faulty = !!fault;
    const extra = fault === 'tick-over' ? 22 : fault === 'sync-range' ? 30 : fault === 'sync-step' ? 3 : 0;
    const tick = nominal * (1 + Number(c.tickError) / 100) * (1 + extra / 100);
    const data = plan?.data ?? dataAt(c, n);
    const [b3, b2] = slowBits.length ? slowBits[n % slowBits.length] : [0, 0];
    const status = b3 * 8 + b2 * 4 + (Number(c.status) & 3);
    const mode = c.crcMode as CrcMode;
    const right = crc4(data, mode);
    const crc = fault === 'crc' ? right ^ 1 : right;
    const segments: Segment[] = [];
    const start = pen.time;

    const pulse = (ticks: number, seg: Omit<Segment, 'start' | 'end' | 'id'>) => {
      const from = pen.time;
      pen.hold(0, LOW_TICKS * tick);
      pen.hold(HIGH, (ticks - LOW_TICKS) * tick);
      segments.push({ ...seg, id: `${n}-${segments.length}`, start: from, end: pen.time });
    };
    const length = (v: number) => `長さ = 12 + ${v} = ${12 + v} tick = ${num((12 + v) * tick)}us`;

    pulse(56, {
      name: '同期', kind: 'sync', value: '56 tick', meaning: '受信側が、実際の1 tickの長さを測るための区間です。',
      how: [`56 × ${num(tick, 3)}us = ${num(56 * tick)}us`, `受信側は、測った長さ ÷ 56 を1 tickとします`],
    });
    pulse(12 + status, {
      name: 'ステータス', kind: 'head', value: `${status}(${bin(status, 4)})`, meaning: '下位2bitは状態の表示。上位2bit(bit3、bit2)は、Slow Channelに1bitずつ使います。',
      how: [length(status), slowMode === 'none' ? 'Slow Channelは使っていません' : `Slow Channelの ${(n % SLOW_LENGTH[slowMode]) + 1} / ${SLOW_LENGTH[slowMode]} フレーム目: bit3=${b3}、bit2=${b2}`],
    });

    const stuck = fault === 'open' || fault === 'short';
    data.forEach((v, i) => {
      if (stuck && i > 0) return;
      if (fault === 'nibble-missing' && i === data.length - 1) return;
      const from = pen.time;
      const long = fault === 'nibble-range' && i === 0;
      const meta = {
        name: `データ${i + 1}`, kind: 'data' as const, value: `${v}`, meaning: `データの${i + 1}個目のニブル(4bit)です。立ち下がりから次の立ち下がりまでの長さが、値を表します。`,
        how: [length(v), `値 = ${12 + v} − 12 = ${v}`],
      };
      if (fault === 'noise' && i === 0) {
        // Highの途中に、1 tickだけLowになるノイズを入れる
        pen.hold(0, LOW_TICKS * tick);
        pen.hold(HIGH, 3 * tick);
        pen.hold(0, tick);
        pen.hold(HIGH, (v + 3) * tick);
        segments.push({ ...meta, id: `${n}-${segments.length}`, start: from, end: pen.time, meaning: `${meta.meaning} 途中にノイズが入っています。` });
      } else if (long) pulse(30, { ...meta, value: '範囲外(30 tick)', how: ['30 tick。ニブルは12〜27 tickなので、対応する値がありません'] });
      else pulse(12 + v, meta);
    });
    if (stuck) {
      const from = pen.time;
      pen.hold(fault === 'open' ? HIGH : 0, nominal * 1100);
      segments.push({
        id: `${n}-${segments.length}`, name: fault === 'open' ? '断線' : '短絡', kind: 'error', start: from, end: pen.time, value: fault === 'open' ? 'Highのまま' : 'Lowのまま',
        meaning: fault === 'open' ? '線が切れて、受信側のプルアップ抵抗でHighに引かれています。' : '信号線がGNDに触れて、Lowのままです。',
      });
      if (fault === 'short') pen.hold(HIGH, nominal * 12);
    } else {
      if (fault === 'nibble-extra') pulse(12 + 7, { name: '余分', kind: 'error', value: '7', meaning: '決めた数より多く送られたニブルです。' });
      pulse(12 + crc, {
        name: 'CRC', kind: 'check', value: `${crc}`, meaning: 'データニブルから計算した誤り検出の値です。ステータスは計算に含めません。',
        how: [...crc4Steps(data, mode), length(crc), ...(crc === right ? [] : [`正しい値は ${right} ですが、わざと ${crc} を送っています`])],
      });
      const body = 56 + 12 + status + data.reduce((a, v) => a + 12 + v, 0) + 12 + crc;
      const pause = c.pauseMode === 'fixed' ? Number(c.pauseTicks) : c.pauseMode === 'frame' ? Math.max(12, Number(c.frameTicks) - body) : 0;
      if (pause) {
        pulse(pause, {
          name: 'ポーズ', kind: 'idle', value: `${num(pause)} tick`, meaning: '任意の区間です。フレームの長さをそろえるときなどに使います。',
          how: c.pauseMode === 'frame' ? [`全体 ${num(Number(c.frameTicks))} − CRCまで ${body} = ${num(pause)} tick`] : [`${num(pause)} × ${num(tick, 3)}us = ${num(pause * tick)}us`],
        });
      }
    }
    frames.push({ start, end: pen.time, label: `${n + 1}`, segments, faulty });
  }
  // 最後のパルスの終わりを示す立ち下がり
  pen.hold(0, LOW_TICKS * nominal);
  pen.hold(HIGH, nominal * 12);
  return { signal: { traces: [{ name: '信号', points: pen.points }], end: pen.time }, frames };
}

/** 「フレーム全体の長さをそろえる」とき、いちばん長くなるポーズ。連続送信でデータが変わる場合も含める */
function longestPause(c: Config): number {
  const data = c.data as number[];
  const lasts = c.count ? Array.from({ length: 16 }, (_, i) => i) : [data[data.length - 1]];
  const bodies = lasts.map((last) => {
    const d = [...data.slice(0, -1), last];
    return 56 + 12 + (Number(c.status) & 3) + d.reduce((a, v) => a + 12 + v, 0) + 12 + crc4(d, c.crcMode as CrcMode);
  });
  return Number(c.frameTicks) - Math.min(...bodies);
}

function rxSettings(c: Config): Config {
  if (!c.rxSame) return { rxTick: c.rxTick, rxNibbles: c.rxNibbles, rxCrc: c.rxCrc, rxPause: c.rxPause };
  // 送信側と前もって取り決めた公称値。ずれや異常は含まない
  return { rxTick: c.tickUs, rxNibbles: (c.data as number[]).length, rxCrc: c.crcMode, rxPause: c.pauseMode !== 'none' };
}

/** 準拠チェックの測定。波形と受信結果だけを使う */
function measure(signal: Signal, reception: Reception, index: number, settings: Config, window?: [number, number]): Record<string, Measured[]> {
  const rx = sentRx(settings);
  const f = (reception as Reception<SentFrame>).frames[index];
  if (!f) {
    // 同期の長さが範囲の外で、フレームとして扱わなかったとき
    const lost = reception.loose.find((x) => x.code === 'sync-range' && window && x.at >= window[0] - 1e-6 && x.at < window[1]);
    if (!lost?.until) return {};
    const off = ((lost.until - lost.at) / (56 * rx.tickUs) - 1) * 100;
    return {
      'SENT-01': [{ value: rx.tickUs, text: `公称 ${num(rx.tickUs, 3)}us(受信側の設定)`, start: lost.at, end: lost.until }],
      'SENT-02': [{ value: off, text: `${num(off)}%`, start: lost.at, end: lost.until }],
      'SENT-11': [{ value: off, text: `${num(off)}% → 異常と判定`, start: lost.at, end: lost.until, accepted: false }],
    };
  }
  const tol = (f.tick / rx.tickUs - 1) * 100;
  const sync = { start: f.start, end: f.edges[0] };
  const at = (value: number | null, text: string, start: number, end: number, accepted?: boolean): Measured => ({ value, text, start, end, accepted });
  const has = (code: string) => f.issues.some((x) => x.code === code);
  const complete = f.crc !== null;
  const out: Record<string, Measured[]> = {
    'SENT-01': [at(rx.tickUs, `公称 ${num(rx.tickUs, 3)}us(受信側の設定)`, sync.start, sync.end)],
    'SENT-02': [at(tol, `${num(tol)}%`, sync.start, sync.end)],
    'SENT-04': [at(null, '1 tickを同期パルスから求めるため、独立には測れません', sync.start, sync.end)],
    'SENT-11': [at((f.sync / (56 * rx.tickUs) - 1) * 100, `${num((f.sync / (56 * rx.tickUs) - 1) * 100)}% → 受け入れ`, sync.start, sync.end, true)],
    'SENT-13': f.lengths.map((l, i) => {
      const near = Math.round(l);
      return at(near, `${num(l)} tick → ${has('nibble-range') && i === f.lengths.length - 1 ? '異常と判定' : '受け入れ'}`, f.edges[i], f.edges[i + 1], !(has('nibble-range') && i === f.lengths.length - 1));
    }),
  };
  if (f.pause !== null) out['SENT-03'] = [at(tol, `${num(tol)}%`, sync.start, sync.end)];
  if (f.lengths.length) out['SENT-05'] = [at(Math.round(f.lengths[0]), `${num(f.lengths[0])} tick`, f.edges[0], f.edges[1])];
  const body = f.lengths.slice(1, complete ? -1 : undefined);
  if (body.length) out['SENT-06'] = body.map((l, i) => at(Math.round(l), `データ${i + 1}: ${num(l)} tick`, f.edges[i + 1], f.edges[i + 2]));
  if (complete) out['SENT-07'] = [at(body.length, `${body.length}個`, f.edges[1], f.edges[body.length + 1])];

  // Low時間。フレームの中にある、すべてのLowの区間を測る
  const stop = f.pause !== null ? f.end + f.pause * f.tick : f.end;
  const lows = fallingEdges(signal).line.filter((l) => !l.high && l.start >= f.start - 1e-6 && (complete ? l.start < stop - 1e-6 : l.start <= stop + 1e-6));
  out['SENT-08'] = lows.map((l) => at((l.end - l.start) / f.tick, `Low ${num((l.end - l.start) / f.tick)} tick`, l.start, l.end));

  if (f.change !== null) {
    out['SENT-12'] = [at(f.change, `差 ${num(f.change, 3)}% → ${has('sync-step') ? '異常と判定' : '受け入れ'}`, sync.start, sync.end, !has('sync-step'))];
    // 新しい基準として採用した同期は、2つ前と比べて判定しているので、この要件の対象にしない
    if (!has('sync-step') && Math.abs(f.change) > limits('SENT-12').max) out['SENT-12'] = [at(null, '直前に採用しなかった同期とそろったので、新しい基準にしました', sync.start, sync.end)];
  } else out['SENT-12'] = [at(null, '比べる前のフレームがありません(連続送信で確かめられます)', sync.start, sync.end)];

  const crcAt: [number, number] = [f.edges[f.edges.length - 2] ?? f.start, f.end];
  if (f.crc) {
    const right = crc4(f.nibbles.slice(1, -1), 'recommended');
    out['SENT-09'] = [at(f.crc.got - right, `受信 ${f.crc.got} / 推奨方式 ${right}`, ...crcAt)];
    out['SENT-14'] = [at(f.crc.got - f.crc.expected, f.crc.got === f.crc.expected ? '一致 → 受け入れ' : `不一致 → ${has('crc') ? '使わない' : '受け入れ'}`, ...crcAt, !has('crc') && !has('nibble-count'))];
    if (has('nibble-count')) {
      // 数がずれると、どれがCRCか決まらない
      out['SENT-09'] = [at(null, 'ニブルの数が違うので、CRCの場所が決まりません', ...crcAt)];
      delete out['SENT-14'];
    }
  }
  const counted = has('nibble-count') ? 1 : complete ? 0 : null;
  out['SENT-15'] = [at(counted, counted === null ? 'フレームの途中で受信をやめました' : counted ? '過不足あり → 異常と判定' : '過不足なし → 受け入れ', f.start, f.end, counted === null ? undefined : !counted)];
  if (f.pause !== null) out['SENT-10'] = [at(f.pause, `${num(f.pause)} tick`, f.end, f.end + f.pause * f.tick)];

  // Slow Channelは、このフレームで完了したメッセージだけを調べる
  const m = reception.messages.find((x) => Math.abs(x.at - f.end) < 1e-6);
  const none = (text: string) => [at(null, text, f.start, f.end)];
  const wait = 'このフレームでは、メッセージが完了していません(連続送信で確かめられます)';
  const slowText = m?.text ?? '';
  out['SENT-16'] = slowText.startsWith('Short') ? [at(m!.ok ? 0 : 1, slowText, f.start, f.end)] : none(wait);
  out['SENT-17'] = slowText.startsWith('Enhanced') ? [at(0, `始まりの印を確認。${slowText}`, f.start, f.end)] : none(wait);
  out['SENT-18'] = slowText.startsWith('Enhanced') ? [at(m!.ok ? 0 : 1, slowText, f.start, f.end)] : none(wait);
  if (m) {
    const need = slowText.startsWith('Short') ? 16 : 18;
    const used = reception.frames.slice(index - need + 1, index + 1);
    const bad = used.length === need ? used.filter((x) => !x.ok).length : 1;
    out['SENT-19'] = [at(bad, bad ? '異常のあるフレームを含めています' : `${need}フレームすべて正常 → 完了`, used[0]?.start ?? f.start, f.end, true)];
  } else out['SENT-19'] = none(wait);
  return out;
}

const DEFAULTS: Config = {
  tickUs: 3, tickError: 0, status: 0, data: [1, 2, 3, 4, 5, 6], crcMode: 'recommended', pauseMode: 'none', pauseTicks: 77, frameTicks: 282, count: false,
  slow: 'none', slowId: 5, slowData: 100, rxSame: true, rxTick: 3, rxNibbles: 6, rxCrc: 'recommended', rxPause: false,
};
const CRC_OPTIONS = [{ value: 'recommended', label: '推奨方式(2010年版以降)' }, { value: 'legacy', label: '旧方式(legacy)' }];
const manual = (c: Config) => !c.rxSame;

export const sent: Protocol = {
  id: 'sent',
  name: 'SENT',
  lead: 'センサーからECUへ、5Vの信号線1本で値を送る方式です。立ち下がりから次の立ち下がりまでの長さが、値になります。',
  unit: { name: 'tick', us: (c) => Number(c.tickUs) },
  defaults: DEFAULTS,
  counts: [6, 18, 36],
  fields: [
    { key: 'data', label: 'データ(ニブル、0〜15)', type: 'nibbles', min: 1, max: 6, side: 'tx', help: '1〜6個。空白で区切ります' },
    { key: 'tickUs', label: '1 tick(公称)', type: 'number', min: 3, max: 90, step: 0.1, unit: 'us', side: 'tx' },
    { key: 'tickError', label: '送信側のtickのずれ', type: 'number', min: -40, max: 40, step: 0.5, unit: '%', side: 'tx', help: '実際のtickと公称値の差' },
    { key: 'pauseMode', label: 'ポーズ', type: 'select', side: 'tx', options: [{ value: 'none', label: 'なし' }, { value: 'fixed', label: '長さを固定' }, { value: 'frame', label: 'フレーム全体の長さをそろえる' }] },
    { key: 'pauseTicks', label: 'ポーズの長さ', type: 'number', min: 12, max: 768, step: 1, unit: 'tick', side: 'tx', show: (c) => c.pauseMode === 'fixed' },
    { key: 'frameTicks', label: 'フレーム全体', type: 'number', min: 282, max: 922, step: 1, unit: 'tick', side: 'tx', show: (c) => c.pauseMode === 'frame' },
    { key: 'slow', label: 'Slow Channel', type: 'select', side: 'tx', options: [{ value: 'none', label: '使わない' }, { value: 'short', label: 'Short(16フレーム)' }, { value: 'enhanced12', label: 'Enhanced、データ12bit' }, { value: 'enhanced16', label: 'Enhanced、データ16bit' }] },
    { key: 'slowId', label: 'メッセージID', type: 'number', min: 0, max: 255, step: 1, side: 'tx', show: (c) => c.slow !== 'none' },
    { key: 'slowData', label: 'メッセージのデータ', type: 'number', min: 0, max: 65535, step: 1, side: 'tx', show: (c) => c.slow !== 'none' },
    { key: 'status', label: 'ステータスの下位2bit', type: 'number', min: 0, max: 3, step: 1, side: 'tx', more: true },
    { key: 'crcMode', label: 'CRCの方式', type: 'select', options: CRC_OPTIONS, side: 'tx', more: true },
    { key: 'count', label: '連続送信で、最後のデータを1ずつ増やす', type: 'check', side: 'tx', more: true },
    { key: 'rxSame', label: '送信側の公称値に合わせる', type: 'check', side: 'rx' },
    { key: 'rxTick', label: '1 tick(公称)', type: 'number', min: 3, max: 90, step: 0.1, unit: 'us', side: 'rx', show: manual },
    { key: 'rxNibbles', label: 'データの数', type: 'number', min: 1, max: 6, step: 1, unit: '個', side: 'rx', show: manual },
    { key: 'rxCrc', label: 'CRCの方式', type: 'select', options: CRC_OPTIONS, side: 'rx', show: manual },
    { key: 'rxPause', label: 'ポーズあり', type: 'check', side: 'rx', show: manual },
  ],
  samples: [
    { id: 'basic', title: '6つの値を送る', tryThis: 'データの数字を変えると、その区間の長さが変わります。区間を選ぶと、計算の過程が出ます。', config: {} },
    { id: 'drift', title: 'tickが15%ずれたセンサー', tryThis: 'tickがずれていても、受信側は同期パルスを測って補正するので、値を正しく読めます。', config: { tickError: 15 } },
    { id: 'pause', title: 'ポーズで長さをそろえる', tryThis: 'データを変えても、フレーム全体は282 tickのままです。', config: { pauseMode: 'frame', frameTicks: 282, data: [4, 0, 9, 9, 0, 4] } },
    { id: 'short', title: 'Slow Channel(Short)', tryThis: '16フレームで、1つのメッセージが完了します。一覧の「Slow Channel」の列を見てください。', config: { slow: 'short', slowId: 10, slowData: 211 }, sequence: true },
    { id: 'enhanced', title: 'Slow Channel(Enhanced)', tryThis: '18フレームで、1つのメッセージが完了します。', config: { slow: 'enhanced12', slowId: 158, slowData: 3986 }, sequence: true },
  ],
  faults: [
    { id: 'crc', label: 'CRC不一致', what: 'CRCのニブルを、正しい値から1bit変えました。', why: '受信側がデータから計算したCRCと、受け取ったCRCが合いません。', fix: 'データの化けか、送受信のCRC方式(推奨、旧方式)の違いを疑います。' },
    { id: 'tick-over', label: 'tickのずれ +22%', what: '送信側のtickを、公称値より22%長くしました。', why: '送信側の許容差±20%は超えていますが、受信側の範囲±25%には入るため、このフレームだけを見れば受信できます。ただし、連続送信の途中で1フレームだけ変わると、直前の同期との差が1/64を超えるので、そちらで異常になります。', fix: '「受信できたから合格」とは言えません。送信側と受信側の要件を分けて判定します。' },
    { id: 'sync-range', label: '同期が範囲外 +30%', what: '送信側のtickを、公称値より30%長くしました。', why: '同期パルスが、受信側の範囲±25%を外れました。', fix: '送信側のクロックか、受信側のtickの設定を確かめます。' },
    { id: 'sync-step', label: '同期の急な変化 +3%', what: '途中のフレームだけ、tickを3%長くしました。', why: '1つ1つは範囲内でも、直前の同期パルスとの差が1/64(1.5625%)を超えています。', fix: '連続送信で、フレームの間の差を見ます。', sequence: true },
    { id: 'nibble-range', label: 'ニブルの長さが範囲外', what: 'データの1個目を30 tickにしました。', why: 'ニブルは12〜27 tickです。30 tickに対応する値はありません。', fix: 'エッジの欠けや、送信側のタイマーの誤りを疑います。' },
    { id: 'nibble-missing', label: 'ニブルが1個足りない', what: '最後のデータを送らずに、CRCを送りました。', why: '決めた数のニブルがそろう前に、次の同期パルスが来ました。', fix: '送信側と受信側で、データの数の取り決めを確かめます。', sequence: true },
    { id: 'nibble-extra', label: 'ニブルが1個多い', what: 'CRCの前に、余分なニブルを送りました。', why: 'CRCの次に来るはずの同期パルス(またはポーズ)の代わりに、ニブルが続きました。', fix: '送信側と受信側で、データの数の取り決めを確かめます。' },
    { id: 'open', label: '断線', what: 'データの途中で信号線が切れました。', why: 'プルアップでHighのままになり、立ち下がりが来ません。', fix: '一定の時間エッジが来ないことを、受信側で監視します。' },
    { id: 'short', label: 'GNDへの短絡', what: 'データの途中で、信号線がGNDに触れました。', why: 'Lowのままになり、立ち下がりが来ません。', fix: 'Highのまま止まる断線と、分けて記録すると原因を絞れます。' },
    { id: 'noise', label: 'ノイズ', what: 'データの1個目に、1 tickだけLowになるノイズを入れました。', why: 'ノイズの立ち下がりで区間が2つに分かれ、12 tickより短くなりました。', fix: '入力のフィルターで取り除ける幅かどうかを確かめます。' },
  ],
  check: (c) => {
    if (c.slow === 'short' && (Number(c.slowId) > 15 || Number(c.slowData) > 255)) return 'Shortのメッセージは、IDが0〜15、データが0〜255です。';
    if (c.slow === 'enhanced12' && Number(c.slowData) > 4095) return 'データ12bitのEnhancedでは、データは0〜4095です。';
    if (c.slow === 'enhanced16' && Number(c.slowId) > 15) return 'データ16bitのEnhancedでは、IDは0〜15です。';
    if (c.pauseMode === 'frame') {
      const { max } = limits('SENT-10');
      const over = longestPause(c) - max;
      if (over > 0) return `ポーズが${max} tickを超えます。「フレーム全体」を${Number(c.frameTicks) - over} tick以下にしてください。`;
    }
    return null;
  },
  transmit,
  rxSettings,
  receive: (signal, rx) => receiveSent(signal, sentRx(rx)),
  measure,
};
