// テスト体験(CAN FD)の、架空の運転支援ECU。画面に依存しない。仕様の文章は src/data/practice-canfd.json
import type { Config, Signal } from '../core/types';
import text from '../data/practice-canfd.json';
import type { CanFrame } from '../protocols/can/receive';
import { canfd } from '../protocols/canfd';
import type { Bench, Log, Shot, State, Stimulus } from './bench';
import { QUIET } from './can';

const ID = 0x240;
/** 使うデータの長さ。最後の1byteが、確認の値 */
const LENGTH = 24;

/** ECUの作り。CANFD_SPEC が仕様どおり。不具合は、この一部を変えたもの */
interface Design {
  max: number;
  confirm: number;
  recover: number;
  /** 24byteより長いと使わない */
  exact: boolean;
  /** 24byteに足りなくても使ってしまう */
  short: boolean;
  /** CANのフレームも使ってしまう */
  classic: boolean;
  /** BRSが0だと使わない */
  fastOnly: boolean;
  /** ESIが1だと使わない */
  activeOnly: boolean;
  /** 確認の値を調べない */
  anySum: boolean;
  /** 使えないメッセージでも、届いたと数えてしまう */
  anyKeeps: boolean;
}
export const CANFD_SPEC: Design = { max: 2500, confirm: 3, recover: 2, exact: false, short: false, classic: false, fastOnly: false, activeOnly: false, anySum: false, anyKeeps: false };

type BugId = keyof typeof text.bugs;
const BUGS: Record<BugId, Partial<Design>> = {
  'max-early': { max: 2499 },
  'max-late': { max: 2501 },
  'long-reject': { exact: true },
  'short-used': { short: true },
  'classic-used': { classic: true },
  'slow-reject': { fastOnly: true },
  'esi-reject': { activeOnly: true },
  'sum-ignored': { anySum: true },
  'confirm-early': { confirm: 2 },
  'confirm-late': { confirm: 4 },
  'any-keeps': { anyKeeps: true },
  'recover-early': { recover: 1 },
  'recover-late': { recover: 3 },
};
const design = (bugs: string[]): Design => Object.assign({ ...CANFD_SPEC }, ...bugs.map((b) => BUGS[b as BugId]));

const BUILDS: { id: string; name: string; bugs: BugId[] }[] = [
  { id: 'a', name: '試作1', bugs: ['confirm-late', 'long-reject'] },
  { id: 'b', name: '試作2', bugs: ['classic-used', 'recover-early', 'esi-reject'] },
  { id: 'c', name: '試作3', bugs: ['sum-ignored', 'max-late', 'any-keeps'] },
  { id: 'd', name: '試作4', bugs: [] },
];

const base: Config = { ...canfd.defaults, id: ID, baud: 500, dataBaud: 2000 };
const sumOf = (data: number[]) => data.slice(0, LENGTH - 1).reduce((a, b) => a + b, 0) & 255;
const SIZE: Record<string, number> = { len20: 20, len32: 32, classic: 8 };

/** 50msごとに1つ送る。1つの周期の波形は、周期の始まりを0とする */
const send = (s: Stimulus): Shot[] => s.rows.flatMap((r) => Array.from({ length: r.count }, (): Shot => {
  if (r.kind === 'none') return QUIET;
  const data: number[] = Array(SIZE[r.kind] ?? LENGTH).fill(0);
  data[0] = r.value >> 8;
  data[1] = r.value & 255;
  if (data.length >= LENGTH) data[LENGTH - 1] = sumOf(data) ^ (r.kind === 'sum' ? 1 : 0);
  // 送信エラーカウンターが128以上のノードは、エラーパッシブになり、ESIを1にする
  const config = { ...base, data, fd: r.kind !== 'classic', brs: r.kind !== 'slow', tec: r.kind === 'esi' ? 130 : 0 };
  const { signal, frames } = canfd.transmit(config, { fault: r.kind === 'crc' || r.kind === 'count' ? r.kind : null, from: 0, length: 1, count: 1 });
  const { start, end, segments, stuff } = frames[0];
  return { signal, start, end, segments, stuff };
}));

/** CAN FDの受信部が、壊れていないと認めたフレーム。同じ波形は1度だけ読む */
const read = new WeakMap<Signal, CanFrame | null>();
function frameOf(signal: Signal): CanFrame | null {
  let f = read.get(signal);
  if (f === undefined) read.set(signal, (f = (canfd.receive(signal, canfd.rxSettings(base)).frames as CanFrame[]).find((x) => x.ok) ?? null));
  return f;
}

/** 使えない理由。使えるときは null */
function reject({ parser: p }: CanFrame, d: Design): string | null {
  if (p.ext || p.id !== ID) return 'IDが違う';
  if (p.data[0] * 256 + p.data[1] > d.max) return '値が範囲の外';
  if (!p.fd) return d.classic ? null : 'CANのフレーム';
  if (d.fastOnly && !p.brs) return 'BRSが0';
  if (d.activeOnly && p.esi) return 'ESIが1';
  if (p.data.length < LENGTH) return d.short ? null : '長さが足りない';
  if (d.exact && p.data.length > LENGTH) return '長すぎる';
  return d.anySum || p.data[LENGTH - 1] === sumOf(p.data) ? null : '確認の値が違う';
}

function ecu(shots: Shot[], bugs: string[]): Log[] {
  const d = design(bugs);
  let state: State = 'ok';
  let temp = 0;
  let bad = 0;
  let good = 0;
  return shots.map(({ signal }) => {
    const f = frameOf(signal);
    const reason = f ? reject(f, d) : '壊れているか、届かない';
    let note: string;
    if (f && !reason) {
      const value = (f.parser.data[0] * 256 + f.parser.data[1]) / 10;
      bad = 0;
      good++;
      if (state === 'ok') {
        temp = value;
        note = '使う';
      } else if (good >= d.recover) {
        state = 'ok';
        temp = value;
        note = `使えるメッセージ ${good}回目。正常に戻る`;
      } else note = `使えるメッセージ ${good}回目。まだ受信異常のまま`;
    } else {
      good = 0;
      if (f && d.anyKeeps) bad = 0;
      else bad++;
      note = `使わない(${reason})。使えない周期 ${bad}回目`;
      if (state === 'ok' && bad >= d.confirm) {
        state = 'fault';
        temp = 0;
        note += '。受信異常にする';
      }
    }
    return { temp, state, note };
  });
}

export const CANFD_BENCH: Bench = {
  text,
  kinds: [
    ['ok', '正常', '正常なメッセージ'], ['none', '送らない', '何も送らない周期'], ['len20', '20byteしかない', '20byteのメッセージ'], ['len32', '32byteある', '32byteのメッセージ'],
    ['classic', 'CANのフレーム', 'CANのフレーム(8byte)'], ['slow', '速さを変えない', 'BRSが0のメッセージ'], ['esi', 'ESIが1', 'ESIが1のメッセージ'],
    ['sum', '確認の値が違う', '確認の値が違うメッセージ'], ['crc', 'CRC不一致', 'CRC不一致のメッセージ'], ['count', 'Stuff Countの誤り', 'Stuff Countが違うメッセージ'],
  ],
  silent: ['none'],
  states: { ok: '正常', fault: '受信異常' },
  quantity: '距離', unit: 'm', digits: 1, maxValue: 65535, slot: '周期', moment: '最後の周期の終わり',
  scale: { name: 'bit', us: 2 },
  builds: BUILDS,
  first: { id: 1, title: '通常の距離を受け取る', rows: [{ kind: 'ok', count: 1, value: 500 }], tick: 0, temp: 50, state: 'ok' },
  send,
  ecu,
};
