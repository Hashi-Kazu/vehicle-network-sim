import { limits } from '../../core/requirements';
import type { Config, Issue, Reception, RxFrame, Signal } from '../../core/types';
import { bin, levels, num, trace } from '../../core/wave';
import { crc4, type CrcMode } from './crc';
import { SlowAssembler } from './slow';

/** 受信側で前もって決めておく設定。実際の送信の値ではない */
export interface SentRx {
  tickUs: number;
  nibbles: number;
  crcMode: CrcMode;
  pause: boolean;
}
export const sentRx = (c: Config): SentRx => ({
  tickUs: Number(c.rxTick), nibbles: Number(c.rxNibbles), crcMode: c.rxCrc as CrcMode, pause: !!c.rxPause,
});

export interface SentFrame extends RxFrame {
  /** 立ち下がりエッジの間隔(us)。先頭が同期パルス */
  sync: number;
  tick: number;
  nibbles: number[];
  /** 丸める前のニブルの長さ(tick) */
  lengths: number[];
  /** ニブルごとの始まりの時刻。最後の要素は、最後のニブルの終わり */
  edges: number[];
  pause: number | null;
  /** 直前に採用した同期パルスとの差(%) */
  change: number | null;
  crc: { got: number; expected: number } | null;
  code: string | null;
}

const issue = (code: string, what: string, why: string, at: number, until?: number): Issue => ({ code, what, why, at, until });

/** 符号付きの差。丸めて0になるときは符号を付けない */
const signed = (v: number) => {
  const text = num(v, 3);
  return Number(text) === 0 ? '0%' : `${v > 0 ? '+' : ''}${text}%`;
};

/** 線の電圧から、立ち下がりエッジの時刻を取り出す */
export function fallingEdges(signal: Signal) {
  const { min: low, max: high } = limits('SENT-20');
  const line = levels(trace(signal, '信号').points, signal.end, low, high);
  return { line, edges: line.filter((l, i) => i > 0 && !l.high).map((l) => l.start) };
}

export function receiveSent(signal: Signal, rx: SentRx): Reception<SentFrame> {
  const { line, edges } = fallingEdges(signal);
  const nibble = limits('SENT-13');
  const syncRange = limits('SENT-11');
  const step = limits('SENT-12').max;
  const nominal = 56 * rx.tickUs;
  const deviation = (us: number) => (us / nominal - 1) * 100;
  const isSync = (us: number) => deviation(us) >= syncRange.min - 1e-9 && deviation(us) <= syncRange.max + 1e-9;
  const gap = (i: number) => edges[i + 1] - edges[i];
  const last = edges.length - 1;

  const frames: SentFrame[] = [];
  const loose: Issue[] = [];
  const messages: Reception['messages'] = [];
  const slow = new SlowAssembler(rx.crcMode);
  /** 比べる基準の同期パルスと、1/64を超えたために採用しなかった同期パルス */
  let good: number | null = null;
  let rejected: number | null = null;
  let locked = false;

  let i = 0;
  while (i < last) {
    const at = edges[i];
    const sync = gap(i);
    if (!isSync(sync)) {
      const long = sync > nominal * 0.5;
      // 受信中なら、ここは同期のはず。同期らしい長さなのに範囲外なら、同期の異常とする
      if (locked && long) {
        loose.push(issue('sync-range', '同期パルスの長さが受信範囲の外です', `公称値との差 ${num(deviation(sync))}%(範囲 ${syncRange.min}〜+${syncRange.max}%)`, at, at + sync));
        slow.reset();
      } else if (long && !frames.length && !loose.length && (sync < nominal * 2)) {
        loose.push(issue('sync-range', '同期パルスの長さが受信範囲の外です', `公称値との差 ${num(deviation(sync))}%(範囲 ${syncRange.min}〜+${syncRange.max}%)`, at, at + sync));
      }
      locked = false;
      i++;
      continue;
    }
    // 同期待ちのとき、同期に見える区間が2つ続いたら、前のほうはポーズ
    if (!locked && i + 1 < last && isSync(gap(i + 1))) {
      i++;
      continue;
    }

    const tick = sync / 56;
    const issues: Issue[] = [];
    let change: number | null = null;
    if (good !== null) {
      change = (sync / good - 1) * 100;
      const over = Math.abs(change) > step + 1e-9;
      const settled = rejected !== null && Math.abs(sync / rejected - 1) * 100 <= step + 1e-9;
      if (over && !settled) {
        issues.push(issue('sync-step', '直前の同期パルスとの差が大きすぎます', `差 ${num(change, 3)}%(範囲 ±${step}%)`, at));
        rejected = sync;
      } else {
        good = sync;
        rejected = null;
      }
    } else good = sync;

    const want = rx.nibbles + 2;
    const lengths: number[] = [];
    const nibbles: number[] = [];
    const starts = [edges[i + 1]];
    let k = i + 1;
    let cut = false;
    while (nibbles.length < want) {
      if (k >= last) {
        cut = true;
        break;
      }
      const length = gap(k) / tick;
      const near = Math.round(length);
      const next = k + 1 < last ? isSync(gap(k + 1)) : nibbles.length === want - 1;
      if (near > nibble.max && rx.pause && next) {
        issues.push(issue('nibble-count', 'ニブルの数が足りません', `${want}個のはずが、${nibbles.length}個でポーズが来ました`, edges[k]));
        k++;
        break;
      }
      if (near > nibble.max && isSync(gap(k))) {
        issues.push(issue('nibble-count', 'ニブルの数が足りません', `${want}個のはずが、${nibbles.length}個で次の同期パルスが来ました`, edges[k]));
        break;
      }
      lengths.push(length);
      nibbles.push(near - 12);
      starts.push(edges[k + 1]);
      k++;
      if (near < nibble.min || near > nibble.max) {
        issues.push(issue('nibble-range', 'ニブルの長さが範囲の外です', `${nibbles.length}個目が ${num(length)} tick(範囲 ${nibble.min}〜${nibble.max} tick)`, edges[k - 1]));
        break;
      }
    }
    if (cut && !issues.length) {
      // 波形の終わりで切れただけか、線が動かなくなったかは、残りの長さで分ける
      if (signal.end - edges[last] < tick * (nibble.max + 1)) break;
      issues.push(issue('stopped', 'フレームの途中で信号が止まりました', `${nibbles.length}個目のニブルの後、次の立ち下がりが来ません`, edges[last]));
    }

    let crc: SentFrame['crc'] = null;
    let pause: number | null = null;
    const complete = nibbles.length === want && !issues.some((x) => x.code === 'nibble-range' || x.code === 'nibble-count');
    if (complete) {
      crc = { got: nibbles[want - 1], expected: crc4(nibbles.slice(1, -1), rx.crcMode) };
      if (rx.pause && k < last) {
        pause = gap(k) / tick;
        k++;
      }
      const isNibble = (us: number) => us / tick < nibble.max + 0.5;
      if (!rx.pause && k < last && isNibble(gap(k))) {
        issues.push(issue('nibble-count', 'ニブルの数が多すぎます', `${want}個のはずが、CRCの後にもニブルが続いています`, edges[k]));
        while (k < last && !isSync(gap(k))) k++;
      } else if (pause !== null && pause < nibble.max + 0.5 && k < last && (k + 1 < last ? isSync(gap(k + 1)) : !isSync(gap(k)))) {
        // ポーズと思った区間がニブルの長さで、その次に本当のポーズがある
        issues.push(issue('nibble-count', 'ニブルの数が多すぎます', `${want}個のはずが、CRCの後にもニブルが続いています`, edges[k - 1]));
        k++;
        pause = null;
      } else if (pause !== null && k < last && isSync(gap(k - 1)) && isNibble(gap(k))) {
        // ポーズと思った区間が、実は次の同期パルス。短いポーズをCRCとして読んでいた
        issues.push(issue('nibble-count', 'ニブルの数が足りません', `${want}個のはずが、ポーズまで数えて${want}個でした`, edges[k - 1]));
        k--;
        pause = null;
      } else if (crc.got !== crc.expected) {
        issues.push(issue('crc', 'CRCが一致しません', `受信したCRC ${crc.got}、計算したCRC ${crc.expected}`, starts[want - 1]));
      }
    }

    const ok = issues.length === 0;
    const frame: SentFrame = {
      start: at, end: complete ? starts[want] : edges[Math.min(k, last)], ok, issues, sync, tick, nibbles, lengths, edges: starts, pause, change, crc,
      code: issues[0]?.code ?? null, summary: '', values: [], trend: [],
    };
    const data = complete ? nibbles.slice(1, -1) : nibbles.slice(1);
    frame.summary = data.length ? `データ ${data.join(' ')}` : 'データなし';
    frame.values = [
      { label: '補正したtick', text: `${num(tick, 3)}us(同期 ${num(sync)}us ÷ 56)` },
      ...(nibbles.length ? [{ label: 'ステータス', text: `${nibbles[0]}(${bin(Math.max(0, nibbles[0]), 4)})` }] : []),
      { label: 'データ', text: data.length ? data.join('、') : 'なし' },
      ...(crc ? [{ label: 'CRC', text: `受信 ${crc.got} / 計算 ${crc.expected}` }] : []),
      ...(pause !== null ? [{ label: 'ポーズ', text: `${num(pause)} tick` }] : []),
    ];
    frame.trend.push({ label: '同期の差', text: change === null ? '—' : signed(change) });
    if (ok) {
      const done = slow.push(nibbles[0]);
      if (done) {
        const name = done.mode === 'short' ? 'Short' : done.mode === 'enhanced12' ? 'Enhanced(12bit)' : 'Enhanced(16bit)';
        messages.push({ at: frame.end, ok: done.ok, text: `${name}: ID ${done.id}、データ ${done.data}、CRC ${done.crc}${done.ok ? '(一致)' : `(計算値 ${done.expected} と不一致)`}` });
        frame.trend.push({ label: 'Slow Channel', text: done.ok ? '完了' : 'CRC不一致' });
      } else {
        const p = slow.progress();
        frame.trend.push({ label: 'Slow Channel', text: p ? `${p.done} / ${p.mode === 'short' ? 16 : p.mode === 'enhanced' ? 18 : '?'}` : '—' });
      }
    } else {
      const had = slow.progress();
      slow.reset();
      frame.trend.push({ label: 'Slow Channel', text: had ? '最初から' : '—' });
    }
    frames.push(frame);
    locked = complete || issues.some((x) => x.code === 'nibble-count');
    i = Math.max(k, i + 1);
  }

  // 立ち下がりが来ないまま、いちばん長いポーズより長く止まっていたら、断線か短絡
  const limit = limits('SENT-10').max * rx.tickUs * (1 + syncRange.max / 100);
  for (const l of line) {
    if (l.end - l.start <= limit) continue;
    loose.push(l.high
      ? issue('open', '信号がHighのまま動きません', `立ち下がりが ${num(l.end - l.start, 0)}us 来ません。断線か、電源側への短絡が考えられます`, l.start)
      : issue('short', '信号がLowのまま動きません', `Lowが ${num(l.end - l.start, 0)}us 続いています。GNDへの短絡が考えられます`, l.start));
  }
  return { frames, loose, messages };
}
