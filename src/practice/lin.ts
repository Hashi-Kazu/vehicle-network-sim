// テスト体験(LIN)の、架空のボディECU(マスター)。画面に依存しない。仕様の文章は src/data/practice-lin.json
import type { Config, Signal } from '../core/types';
import text from '../data/practice-lin.json';
import { lin } from '../protocols/lin';
import { checksum } from '../protocols/lin/calc';
import type { LinFrame } from '../protocols/lin/receive';
import type { Bench, Log, Shot, State, Stimulus } from './bench';

const ID = 0x23;
/** 「測定できない」を示す値 */
const NO_VALUE = 255;
const SUBSTITUTE = 100;

/** ECUの作り。LIN_SPEC が仕様どおり。不具合は、この一部を変えたもの */
interface Design {
  max: number;
  confirm: number;
  recover: number;
  /** 応答の速さのずれを、どこまで受け取るか(%) */
  speed: number;
  /** 255を、ふつうの値として使ってしまう / 正しくない応答と数えてしまう */
  noValue: 'hold' | 'use' | 'fail';
  /** チェックサムが違っても使ってしまう / Classicのチェックサムも認めてしまう */
  sum: 'strict' | 'any' | 'classic';
  /** 途中で切れた応答の、届いた分を使ってしまう */
  short: boolean;
  /** 正しい応答が来ても、失敗の回数を0に戻さない */
  keepCount: boolean;
  /** 応答なしを、失敗と数えない */
  ignoreNone: boolean;
}
export const LIN_SPEC: Design = { max: 200, confirm: 4, recover: 2, speed: Infinity, noValue: 'hold', sum: 'strict', short: false, keepCount: false, ignoreNone: false };

type BugId = keyof typeof text.bugs;
const BUGS: Record<BugId, Partial<Design>> = {
  'max-early': { max: 199 },
  'max-late': { max: 201 },
  'novalue-used': { noValue: 'use' },
  'novalue-failed': { noValue: 'fail' },
  'sum-ignored': { sum: 'any' },
  'classic-used': { sum: 'classic' },
  'short-used': { short: true },
  'confirm-early': { confirm: 3 },
  'confirm-late': { confirm: 5 },
  'none-ignored': { ignoreNone: true },
  'keep-count': { keepCount: true },
  'recover-early': { recover: 1 },
  'recover-late': { recover: 3 },
  'speed-narrow': { speed: 1.5 },
};
const design = (bugs: string[]): Design => Object.assign({ ...LIN_SPEC }, ...bugs.map((b) => BUGS[b as BugId]));

const BUILDS: { id: string; name: string; bugs: BugId[] }[] = [
  { id: 'a', name: '試作1', bugs: ['confirm-late', 'classic-used'] },
  { id: 'b', name: '試作2', bugs: [] },
  { id: 'c', name: '試作3', bugs: ['none-ignored', 'novalue-used', 'recover-early'] },
  { id: 'd', name: '試作4', bugs: ['short-used', 'keep-count', 'speed-narrow'] },
];

const base: Config = { ...lin.defaults, id: ID, data: [0, 0], model: 'enhanced', baud: 19200 };
const FAULT: Record<string, string> = { none: 'no-response', short: 'incomplete', checksum: 'checksum', framing: 'framing' };

/** 20msごとに1フレーム。1つの周期の波形は、周期の始まりを0とする */
const send = (s: Stimulus): Shot[] => s.rows.flatMap((r) => Array.from({ length: r.count }, (): Shot => {
  const { signal, frames } = lin.transmit({ ...base, data: [r.value, 0], model: r.kind === 'classic' ? 'classic' : 'enhanced', slaveError: s.tick }, { fault: FAULT[r.kind] ?? null, from: 0, length: 1, count: 1 });
  const { start, end, segments } = frames[0];
  return { signal, start, end, segments };
}));

/** 同じ波形は1度だけ読む */
const read = new WeakMap<Signal, LinFrame>();
function frameOf(signal: Signal): LinFrame {
  let f = read.get(signal);
  if (!f) read.set(signal, (f = lin.receive(signal, lin.rxSettings(base)).frames[0] as LinFrame));
  return f;
}

/** 応答を調べる。使えるときは値、使えないときは理由 */
function judge(f: LinFrame, d: Design): { value: number } | { reason: string } {
  const [first, second, sum] = f.bytes;
  if (!first) return { reason: '応答なし' };
  if (f.code === 'incomplete') return d.short ? { value: first.value } : { reason: '途中で切れた応答' };
  if (f.code === 'checksum') {
    const classic = checksum([first.value, second.value], ID, 'classic') === sum.value;
    if (d.sum !== 'any' && !(d.sum === 'classic' && classic)) return { reason: 'チェックサムが違う' };
  } else if (!f.ok) return { reason: '形の壊れた応答' };
  // 1byte目と2byte目の始まりの間隔(10bit)から、応答の速さを求める
  const off = ((10 * f.bitUs) / (second.start - first.start) - 1) * 100;
  if (Math.abs(off) > d.speed + 1e-6) return { reason: '応答の速さが違う' };
  return { value: first.value };
}

function ecu(shots: Shot[], bugs: string[]): Log[] {
  const d = design(bugs);
  let state: State = 'ok';
  let temp = SUBSTITUTE;
  let bad = 0;
  let good = 0;
  return shots.map(({ signal }) => {
    const got = judge(frameOf(signal), d);
    const value = 'value' in got ? got.value : null;
    const missing = value === NO_VALUE && d.noValue !== 'use';
    const reason = 'reason' in got ? got.reason : missing ? (d.noValue === 'fail' ? '測定できない' : null) : value! > d.max && value !== NO_VALUE ? '値が範囲の外' : null;
    const next = missing ? temp : value! / 2;
    let note: string;
    if (reason) {
      good = 0;
      if (reason === '応答なし' && d.ignoreNone) note = '応答なし。数えない';
      else {
        if (state === 'ok') bad++;
        note = state === 'ok' ? `正しくない応答 ${bad}回目(${reason})` : `正しくない応答(${reason})。まだ通信異常のまま`;
        if (state === 'ok' && bad >= d.confirm) {
          state = 'fault';
          temp = SUBSTITUTE;
          note += '。通信異常にする';
        }
      }
    } else if (state === 'ok') {
      if (!d.keepCount) bad = 0;
      temp = next;
      note = missing ? '正しい応答だが、測定できない。前の位置のまま' : '正しい応答。値を使う';
    } else {
      good++;
      note = `正しい応答 ${good}回目。まだ通信異常のまま`;
      if (good >= d.recover) {
        state = 'ok';
        bad = 0;
        temp = next;
        note = `正しい応答 ${good}回目。正常に戻る${missing ? '。測定できないので、位置は前のまま' : ''}`;
      }
    }
    return { temp, state, note };
  });
}

export const LIN_BENCH: Bench = {
  text,
  kinds: [
    ['ok', '正常', '正常な応答'], ['none', '応答なし', '応答しない周期'], ['short', '途中で切れる', '1byteだけで切れる応答'],
    ['checksum', 'チェックサム不一致', 'チェックサムが合わない応答'], ['classic', 'Classicで計算', 'Classicで計算したチェックサムの応答'], ['framing', 'ストップビットが0', '1byte目のストップビットが0の応答'],
  ],
  silent: ['none'],
  states: { ok: '正常', fault: '通信異常' },
  quantity: '位置', unit: '%', digits: 1, maxValue: 255, slot: '周期', moment: '最後の周期の終わり',
  drift: { label: '応答の速さのずれ', limit: 2, phrase: '応答の速さを、マスターから' },
  scale: { name: 'bit', us: 1e6 / 19200 },
  builds: BUILDS,
  first: { id: 1, title: '通常の位置を受け取る', rows: [{ kind: 'ok', count: 1, value: 100 }], tick: 0, temp: 50, state: 'ok' },
  send,
  ecu,
};
