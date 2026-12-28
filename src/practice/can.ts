// テスト体験(CAN)の、架空のメーターECU。画面に依存しない。仕様の文章は src/data/practice-can.json
import type { Config, Signal } from '../core/types';
import text from '../data/practice-can.json';
import { can } from '../protocols/can';
import type { CanFrame } from '../protocols/can/receive';
import type { Bench, Log, Shot, State, Stimulus } from './bench';

const PERIOD = 100;
const ID = 0x120;

/** ECUの作り。CAN_SPEC が仕様どおり。不具合は、この一部を変えたもの */
interface Design {
  max: number;
  /** 途絶とするまでの時間(ms) */
  timeout: number;
  recover: number;
  /** 0x121も受け取ってしまう */
  wideId: boolean;
  /** 拡張IDの0x120も受け取ってしまう */
  anyFormat: boolean;
  /** 2byteしかなくても使ってしまう */
  short: boolean;
  /** カウンターが止まっていても使ってしまう */
  stopped: boolean;
  /** カウンターが飛ぶと捨ててしまう */
  strict: boolean;
  /** 15の次の0を、古いメッセージとして捨て続けてしまう */
  noWrap: boolean;
  /** 使えないメッセージでも、途絶の時計を戻してしまう */
  anyKeeps: boolean;
}
export const CAN_SPEC: Design = { max: 30000, timeout: 450, recover: 3, wideId: false, anyFormat: false, short: false, stopped: false, strict: false, noWrap: false, anyKeeps: false };

type BugId = keyof typeof text.bugs;
const BUGS: Record<BugId, Partial<Design>> = {
  'max-early': { max: 29999 },
  'max-late': { max: 30001 },
  'id-wide': { wideId: true },
  'id-format': { anyFormat: true },
  'short-used': { short: true },
  'stopped-used': { stopped: true },
  'skip-reject': { strict: true },
  'wrap-reject': { noWrap: true },
  'timeout-early': { timeout: 350 },
  'timeout-late': { timeout: 550 },
  'timer-any': { anyKeeps: true },
  'recover-early': { recover: 2 },
  'recover-late': { recover: 4 },
};
const design = (bugs: string[]): Design => Object.assign({ ...CAN_SPEC }, ...bugs.map((b) => BUGS[b as BugId]));

const BUILDS: { id: string; name: string; bugs: BugId[] }[] = [
  { id: 'a', name: '試作1', bugs: ['timeout-late', 'stopped-used'] },
  { id: 'b', name: '試作2', bugs: ['id-wide', 'max-early', 'recover-early'] },
  { id: 'c', name: '試作3', bugs: [] },
  { id: 'd', name: '試作4', bugs: ['timer-any', 'wrap-reject', 'id-format'] },
];

const base: Config = { ...can.defaults, baud: 500 };
/** だれも送っていない線 */
const QUIET: Shot = { signal: { traces: [{ name: 'CANH', points: [[0, 2.5]] }, { name: 'CANL', points: [[0, 2.5]] }], end: 200 }, start: 0, end: 200, segments: [] };

/** 100msごとに1つ送る。1つの周期の波形は、周期の始まりを0とする */
function send(s: Stimulus): Shot[] {
  let counter = -1;
  return s.rows.flatMap((r) => Array.from({ length: r.count }, (): Shot => {
    // カウンターは、届かない周期でも進む。止まるのは「カウンターが止まる」ときだけ
    if (r.kind !== 'stopped' || counter < 0) counter = (counter + 1) % 16;
    if (r.kind === 'none') return QUIET;
    const data = [r.value >> 8, r.value & 255, ...(r.kind === 'short' ? [] : [counter])];
    const { signal, frames } = can.transmit({ ...base, id: r.kind === 'id' ? 0x121 : ID, ext: r.kind === 'ext', data }, { fault: r.kind === 'crc' ? 'crc' : null, from: 0, length: 1, count: 1 });
    const { start, end, segments, stuff } = frames[0];
    return { signal, start, end, segments, stuff };
  }));
}

/** CANの受信部が、壊れていないと認めたフレーム。同じ波形は1度だけ読む */
const read = new WeakMap<Signal, CanFrame | null>();
function frameOf(signal: Signal): CanFrame | null {
  let f = read.get(signal);
  if (f === undefined) read.set(signal, (f = (can.receive(signal, can.rxSettings(base)).frames as CanFrame[]).find((x) => x.ok) ?? null));
  return f;
}

function ecu(shots: Shot[], bugs: string[]): Log[] {
  const d = design(bugs);
  let state: State = 'ok';
  let temp = 0;
  let good = 0;
  /** 直前のカウンター */
  let previous: number | null = null;
  /** 途絶を数える時計を戻した時刻と、使えるメッセージを最後に受け取った時刻(ms) */
  let timer = 0;
  let used = -Infinity;
  const expire = (now: number) => {
    if (state !== 'ok' || now - timer < d.timeout) return false;
    state = 'fault';
    temp = 0;
    good = 0;
    return true;
  };
  return shots.map(({ signal }, n) => {
    const f = frameOf(signal);
    let note = '使えるメッセージが届かない';
    if (f) {
      const now = n * PERIOD + f.end / 1000;
      expire(now);
      const { id, ext, data } = f.parser;
      const mine = (!ext || d.anyFormat) && (id === ID || (d.wideId && id === ID + 1));
      const whole = data.length >= 3 || (d.short && data.length === 2);
      const raw = data[0] * 256 + data[1];
      const counter = data.length >= 3 ? data[2] & 15 : null;
      let reason: string | null = null;
      if (!mine) reason = 'IDが違う';
      else if (!whole) reason = '長さが足りない';
      else {
        const known = counter !== null && previous !== null;
        if (known && counter === previous && !d.stopped) reason = 'カウンターが進んでいない';
        else if (known && d.strict && counter !== (previous! + 1) % 16) reason = 'カウンターが飛んだ';
        else if (known && d.noWrap && counter! < previous!) reason = 'カウンターが戻った';
        else if (raw > d.max) reason = '値が範囲の外';
        if (counter !== null && !(d.noWrap && reason)) previous = counter;
        if (d.anyKeeps) timer = now;
      }
      if (reason) {
        good = 0;
        note = `使わない(${reason})`;
      } else {
        // 1周期でも抜けたら、復帰の回数は数え直す
        good = now - used > PERIOD * 1.5 ? 1 : good + 1;
        used = now;
        timer = now;
        if (state === 'ok') {
          temp = raw / 100;
          note = '使う';
        } else if (good >= d.recover) {
          state = 'ok';
          temp = raw / 100;
          note = `使えるメッセージ ${good}回目。正常に戻る`;
        } else note = `使えるメッセージ ${good}回目。まだ途絶のまま`;
      }
    }
    if (expire((n + 1) * PERIOD)) note += `。${d.timeout}msを超えたので、途絶にする`;
    return { temp, state, note };
  });
}

export const CAN_BENCH: Bench = {
  text,
  kinds: [
    ['ok', '正常', '正常なメッセージ'], ['none', '送らない', '何も送らない周期'], ['stopped', 'カウンターが止まる', '前の周期と同じカウンターのメッセージ'],
    ['id', 'IDが違う(0x121)', 'ID 0x121のメッセージ'], ['ext', '拡張IDの0x120', '拡張IDの0x120のメッセージ'], ['short', '2byteしかない', 'カウンターの無い2byteのメッセージ'], ['crc', 'CRC不一致', 'CRC不一致のメッセージ'],
  ],
  silent: ['none'],
  states: { ok: '正常', fault: '途絶' },
  quantity: '速度', unit: 'km/h', digits: 2, maxValue: 65535, tick: false, slot: '周期', moment: '最後の周期の終わり',
  scale: { name: 'bit', us: 2 },
  builds: BUILDS,
  first: { id: 1, title: '通常の速度を受け取る', rows: [{ kind: 'ok', count: 1, value: 6000 }], tick: 0, temp: 60, state: 'ok' },
  send,
  ecu,
};
