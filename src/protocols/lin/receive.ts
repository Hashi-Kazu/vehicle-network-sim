import { limits } from '../../core/requirements';
import type { Config, Issue, Reception, RxFrame, Signal } from '../../core/types';
import { hex, levels, num, trace, type Level } from '../../core/wave';
import { checksum, modelFor, pid, type Model } from './calc';

/** 電源電圧。受信側も同じ電源につながっている */
export const VBAT = 12;
/** ビットの中で読む位置(1/16単位) */
export const SAMPLE = 8;

export interface LinRx {
  baud: number;
  length: number;
  model: Model;
}
export const linRx = (c: Config): LinRx => ({ baud: Number(c.rxBaud), length: Number(c.rxLength), model: c.rxModel as Model });

export interface LinByte {
  start: number;
  value: number;
  stop: boolean;
}
export interface LinFrame extends RxFrame {
  bitUs: number;
  /** ドミナントが始まった時刻と、終わった時刻 */
  breakStart: number;
  breakEnd: number;
  syncStart: number;
  sync: number;
  id: LinByte | null;
  bytes: LinByte[];
  code: string | null;
}

const issue = (code: string, what: string, why: string, at: number, until?: number): Issue => ({ code, what, why, at, until });

export function linLine(signal: Signal): Level[] {
  const low = (limits('LIN-15').max / 100) * VBAT;
  const high = (limits('LIN-16').min / 100) * VBAT;
  return levels(trace(signal, 'LIN').points, signal.end, low, high);
}

/** Syncの1bitの長さ。立ち下がりは、スタートとbit1、3、5、7の5か所で、間隔は2bitずつになる */
export function syncBit(falls: number[], after: number, nominal: number, before = Infinity): number | null {
  const first = falls.findIndex((f) => f >= after - 1e-6);
  const e = first < 0 ? [] : falls.slice(first, first + 5);
  if (e.length < 5 || e[4] >= Math.min(before, e[0] + nominal * 12)) return null;
  const pair = (e[4] - e[0]) / 4;
  return e.every((t, k) => Math.abs((t - e[0]) / pair - k) < 0.25) ? pair / 2 : null;
}
export const fallsOf = (line: Level[]) => line.filter((l, i) => i > 0 && !l.high).map((l) => l.start);

export function receiveLin(signal: Signal, rx: LinRx): Reception<LinFrame> {
  const line = linLine(signal);
  const nominal = 1e6 / rx.baud;
  const breakMin = limits('LIN-17').min * nominal;
  const speed = limits('LIN-18');
  const stuckAt = limits('LIN-26').max * nominal;
  const responseMax = limits('LIN-11').max / 100;
  const at = (t: number) => {
    // 二分探索で、その時刻の状態を調べる
    let a = 0;
    let b = line.length - 1;
    while (a < b) {
      const m = (a + b + 1) >> 1;
      if (line[m].start <= t) a = m;
      else b = m - 1;
    }
    return line[a]?.high ?? true;
  };
  const falls = fallsOf(line);
  const nextFall = (t: number) => falls.find((f) => f >= t - 1e-6) ?? Infinity;
  const isBreak = (l: Level) => !l.high && l.end - l.start >= breakMin - 1e-6;
  /** 1byteを、スタートの立ち下がりから読む */
  const read = (start: number, bitUs: number): LinByte => {
    const sample = (n: number) => at(start + (n + SAMPLE / 16) * bitUs);
    let value = 0;
    for (let n = 0; n < 8; n++) if (sample(n + 1)) value |= 1 << n;
    return { start, value, stop: sample(9) };
  };

  const frames: LinFrame[] = [];
  const loose: Issue[] = [];
  let from = 0;
  for (let i = 0; i < line.length; i++) {
    const l = line[i];
    if (l.high || l.start < from - 1e-6) continue;
    if (l.end - l.start > stuckAt) {
      loose.push(issue('short', '信号がドミナントのまま動きません', `ドミナントが ${num((l.end - l.start) / nominal, 0)}bit続いています。GNDへの短絡が考えられます`, l.start, l.end));
      from = l.end;
      continue;
    }
    const nextBreak = line.slice(i + 1).find(isBreak)?.start ?? Infinity;
    if (!isBreak(l)) {
      // Breakが無いのに信号が動いた。次のBreakまで無視する
      loose.push(issue('no-break', 'Breakが見つかりません', `ドミナントが ${num((l.end - l.start) / nominal)}bit しかなく、${limits('LIN-17').min}bitに足りません。次のBreakまで無視します`, l.start, l.end));
      // データで続く0は最大9bit。それより長ければ、また短いBreakが来たとみて、もう一度知らせる
      from = Math.min(nextBreak, line.slice(i + 1).find((x) => !x.high && x.end - x.start > nominal * 9.5)?.start ?? Infinity);
      continue;
    }

    const issues: Issue[] = [];
    const frame: LinFrame = {
      start: l.start, end: l.end, ok: false, issues, values: [], summary: '', trend: [],
      bitUs: nominal, breakStart: l.start, breakEnd: l.end, syncStart: l.end, sync: 0, id: null, bytes: [], code: null,
    };
    const close = () => {
      frame.ok = issues.length === 0;
      frame.code = issues[0]?.code ?? null;
      const { id, bytes } = frame;
      const data = bytes.slice(0, rx.length).map((b) => b.value);
      const shown = data.map((d) => hex(d).slice(2)).join(' ');
      frame.summary = id ? `ID ${hex(id.value & 63)}${data.length ? `、データ ${shown}` : ''}` : 'ヘッダーを読めません';
      frame.values = [
        { label: '1bitの長さ', text: `${num(frame.bitUs)}us(${num(1000 / frame.bitUs, 2)}kbit/s)` },
        ...(id ? [{ label: 'ID', text: `${hex(id.value & 63)}(PID ${hex(id.value)})` }] : []),
        ...(id ? [{ label: 'データ', text: shown || 'なし' }] : []),
        ...(bytes.length > rx.length ? [{ label: 'チェックサム', text: `受信 ${hex(bytes[rx.length].value)} / 計算 ${hex(checksum(data, id!.value & 63, rx.model))}(${modelFor(id!.value & 63, rx.model) === 'classic' ? 'Classic' : 'Enhanced'})` }] : []),
      ];
      const off = (nominal / frame.bitUs - 1) * 100;
      frame.trend = [
        { label: '速さのずれ', text: Number(num(off)) === 0 ? '0%' : `${off > 0 ? '+' : ''}${num(off)}%` },
        { label: '応答までの空き', text: id && bytes.length ? `${num(Math.max(0, (bytes[0].start - id.start) / frame.bitUs - 10))}bit` : '—' },
      ];
      frames.push(frame);
      from = Math.min(frame.end, nextBreak);
    };

    const s = nextFall(l.end);
    frame.syncStart = s;
    const bitUs = syncBit(falls, l.end, nominal, nextBreak);
    if (bitUs === null) {
      if (Number.isFinite(s)) {
        frame.sync = read(s, nominal).value;
        frame.end = Math.min(s + nominal * 10, nextBreak, signal.end);
      }
      issues.push(issue('sync', 'Syncを読めません', Number.isFinite(s) ? '0と1が交互に並ぶ 0x55 の形ではありません' : 'Breakの後に信号が来ません', Number.isFinite(s) ? s : l.end));
      close();
      from = nextBreak;
      continue;
    }
    frame.bitUs = bitUs;
    const sync = read(s, bitUs);
    frame.sync = sync.value;
    frame.end = s + bitUs * 10;
    const off = (nominal / bitUs - 1) * 100;
    if (off < speed.min - 1e-6 || off > speed.max + 1e-6)
      issues.push(issue('baud', '速さのずれが範囲の外です', `公称値との差 ${num(off)}%(範囲 ±${speed.max}%)`, s, frame.end));
    else if (sync.value !== limits('LIN-19').typ || !sync.stop) issues.push(issue('sync', 'Syncを読めません', `読んだ値は ${hex(sync.value)}。0x55のはずです`, s));
    if (issues.length) {
      close();
      from = nextBreak;
      continue;
    }

    const idStart = nextFall(s + bitUs * 9.5);
    if (idStart >= Math.min(nextBreak, s + bitUs * 30)) {
      issues.push(issue('no-id', 'PIDが来ません', 'Syncの後が空いたままです', s));
      close();
      from = nextBreak;
      continue;
    }
    const id = read(idStart, bitUs);
    frame.id = id;
    frame.end = idStart + bitUs * 10;
    const right = pid(id.value & 63);
    if (!id.stop) issues.push(issue('framing', 'ストップビットが0です', 'PIDの10bit目がドミナントでした', idStart + bitUs * 9));
    else if (id.value !== right) issues.push(issue('parity', 'PIDのパリティが合いません', `受信したPID ${hex(id.value)}、IDから計算したPID ${hex(right)}`, idStart + bitUs * 7));
    if (issues.length) {
      close();
      from = nextBreak;
      continue;
    }

    const want = rx.length + 1;
    const deadline = Math.min(frame.end + bitUs * 10 * want * responseMax, nextBreak);
    let t = frame.end - bitUs * 0.5;
    while (frame.bytes.length < want) {
      const start = nextFall(t);
      if (start + bitUs * 10 > deadline + 1e-6) break;
      const b = read(start, bitUs);
      // スタートビットの真ん中が1なら、短いノイズなので無視する
      if (at(start + (SAMPLE / 16) * bitUs)) {
        t = start + 1e-3;
        continue;
      }
      frame.bytes.push(b);
      frame.end = start + bitUs * 10;
      if (!b.stop) {
        issues.push(issue('framing', 'ストップビットが0です', `${frame.bytes.length > rx.length ? 'チェックサム' : `データ${frame.bytes.length}`}の10bit目がドミナントでした`, start + bitUs * 9));
        break;
      }
      t = start + bitUs * 9.5;
    }
    if (!issues.length) {
      const got = frame.bytes.length;
      if (!got) issues.push(issue('no-response', '応答がありません', `ヘッダーの後、${num(10 * want * responseMax)}bitの間にデータが来ませんでした`, frame.end, Math.min(deadline, signal.end)));
      else if (got < want) issues.push(issue('incomplete', '応答が途中で終わりました', `${want}byte必要ですが、${got}byteしか来ませんでした`, frame.end, Math.min(deadline, signal.end)));
      else {
        const sum = checksum(frame.bytes.slice(0, -1).map((b) => b.value), id.value & 63, rx.model);
        if (frame.bytes[want - 1].value !== sum) issues.push(issue('checksum', 'チェックサムが一致しません', `受信した値 ${hex(frame.bytes[want - 1].value)}、計算した値 ${hex(sum)}`, frame.bytes[want - 1].start));
        const more = nextFall(t);
        if (!issues.length && more < Math.min(nextBreak, frame.end + bitUs * 10)) issues.push(issue('extra', '決めた数より多いデータが来ました', `${want}byteの後にも信号が続いています`, more));
      }
    }
    close();
    // 最後まで読めたら、すぐ次のBreakを待つ。途中で異常があったら、次のBreakまで無視する
    from = frame.bytes.length === want && !['framing', 'extra'].includes(frame.code ?? '') ? frame.end - bitUs * 0.5 : frame.code === 'no-response' ? Math.min(deadline, nextBreak) : nextBreak;
  }
  return { frames, loose, messages: [] };
}
