// テスト体験(SENT)の、架空のECU。画面に依存しない。仕様の文章は src/data/practice-sent.json
import { SINGLE, type Config, type Signal } from '../core/types';
import text from '../data/practice-sent.json';
import { sent } from '../protocols/sent';
import type { SentFrame } from '../protocols/sent/receive';
import type { Bench, Log, Shot, State, Stimulus } from './bench';

/** ECUの作り。SPEC が仕様どおり。不具合は、この一部を変えたもの */
export interface Design {
  confirm: number;
  recover: number;
  max: number;
  sync: number;
  /** 0℃未満を0℃にしてしまう */
  clip: boolean;
  /** CRCが合わないフレームの値も使ってしまう */
  useBad: boolean;
  /** 正常なフレームが来ても、異常の回数を0に戻さない */
  keepCount: boolean;
}
export const SPEC: Design = { confirm: 3, recover: 5, max: 1900, sync: 25, clip: false, useBad: false, keepCount: false };
const SUBSTITUTE = 90;
const toTemp = (raw: number) => raw / 10 - 40;

type BugId = 'convert-minus' | 'max-early' | 'max-late' | 'use-bad' | 'confirm-early' | 'confirm-late' | 'keep-count' | 'recover-early' | 'recover-late' | 'sync-narrow' | 'sync-wide';
const BUGS: Record<BugId, Partial<Design>> = {
  'convert-minus': { clip: true },
  'max-early': { max: 1899 },
  'max-late': { max: 1901 },
  'use-bad': { useBad: true },
  'confirm-early': { confirm: 2 },
  'confirm-late': { confirm: 4 },
  'keep-count': { keepCount: true },
  'recover-early': { recover: 4 },
  'recover-late': { recover: 6 },
  'sync-narrow': { sync: 20 },
  'sync-wide': { sync: 30 },
};
const design = (bugs: string[]): Design => Object.assign({ ...SPEC }, ...bugs.map((b) => BUGS[b as BugId]));

const BUILDS: { id: string; name: string; bugs: BugId[] }[] = [
  { id: 'a', name: '試作1', bugs: ['confirm-late', 'max-early'] },
  { id: 'b', name: '試作2', bugs: ['use-bad', 'convert-minus', 'recover-early'] },
  { id: 'c', name: '試作3', bugs: ['keep-count', 'sync-narrow'] },
  { id: 'd', name: '試作4', bugs: [] },
];

const nibbles = (v: number) => [v >> 8, (v >> 4) & 15, v & 15];
/** 送信側の設定。値3ニブル、1フレーム300 tick(3usで900us) */
const configOf = (tick: number): Config => ({ ...sent.defaults, data: [0, 0, 0], tickError: tick, pauseMode: 'frame', frameTicks: 300 });

function send(s: Stimulus): Shot[] {
  const plan = s.rows.flatMap((r) => Array.from({ length: r.count }, () => ({ data: nibbles(r.value), fault: r.kind === 'ok' ? null : r.kind })));
  const { signal, frames } = sent.transmit(configOf(s.tick), { ...SINGLE, count: plan.length, plan });
  return frames.map(({ start, end, segments }) => ({ signal, start, end, segments }));
}

const RX = sent.rxSettings(configOf(0));
const stretch = (s: Signal, k: number): Signal => ({ end: s.end * k, traces: s.traces.map((t) => ({ ...t, points: t.points.map(([at, v]) => [at * k, v]) })) });

/** 波形を読んでフレームごとに判定する。使うのは、波形と、1フレーム分の時間の区切りだけ */
function ecu(shots: Shot[], bugs: string[]): Log[] {
  const d = design(bugs);
  const { signal } = shots[0];
  const read = (k: number) => (sent.receive(k === 1 ? signal : stretch(signal, k), RX).frames as SentFrame[]).map((f) => ({ f, at: f.start / k, off: (f.sync / k / (56 * Number(RX.rxTick)) - 1) * 100 }));
  const got = read(1);
  // 受信範囲を仕様より広く作ってしまったECU。時間の目盛りを変えて、範囲の外も読ませる
  if (d.sync > 25) for (const k of [0.9, 1.1]) for (const x of read(k)) if (Math.abs(x.off) > 25 + 1e-6 && !got.some((g) => Math.abs(g.at - x.at) < 1)) got.push(x);

  let bad = 0;
  let good = 0;
  let state: State = 'ok';
  let temp = SUBSTITUTE;
  return shots.map(({ start, end }) => {
    const hit = got.find((g) => g.at >= start - 1e-3 && g.at < end - 1e-3 && Math.abs(g.off) <= d.sync + 1e-6);
    const n = hit?.f.nibbles ?? [];
    const raw = n.length === 5 ? n[1] * 256 + n[2] * 16 + n[3] : null;
    const value = raw === null ? null : d.clip ? Math.max(0, toTemp(raw)) : toTemp(raw);
    const fine = !!hit?.f.ok && raw !== null && raw <= d.max;
    let note: string;
    if (state === 'ok') {
      if (fine) {
        if (!d.keepCount) bad = 0;
        temp = value!;
        note = '正常。値を使う';
      } else {
        bad++;
        if (d.useBad && value !== null && hit!.f.issues.every((x) => x.code === 'crc') && raw! <= d.max) temp = value;
        note = `異常 ${bad}回目。前の温度のまま`;
        if (bad >= d.confirm) {
          state = 'fault';
          temp = SUBSTITUTE;
          good = 0;
          note = `異常 ${bad}回目。故障にする`;
        }
      }
    } else if (fine) {
      good++;
      note = `正常 ${good}回目。まだ故障のまま`;
      if (good >= d.recover) {
        state = 'ok';
        bad = 0;
        temp = value!;
        note = `正常 ${good}回目。正常に戻る`;
      }
    } else {
      good = 0;
      note = '異常。正常の回数を0に戻す';
    }
    return { temp, state, note };
  });
}

export const SENT_BENCH: Bench = {
  text,
  kinds: [
    ['ok', '正常', '正常のフレーム'], ['crc', 'CRC不一致', 'CRC不一致のフレーム'],
    ['nibble-range', 'ニブルの長さが範囲外', 'ニブルの長さが範囲外のフレーム'], ['nibble-missing', 'ニブルが1個足りない', 'ニブルが1個足りないフレーム'],
  ],
  silent: [],
  states: { ok: '正常', fault: '故障' },
  quantity: '温度', unit: '℃', digits: 1, maxValue: 4095, slot: 'フレーム', moment: '最後のフレームの後',
  drift: { label: 'tickのずれ', limit: 30, phrase: '1 tickを、公称値から' },
  scale: { name: 'tick', us: 3 },
  builds: BUILDS,
  first: { id: 1, title: '通常の温度を受け取る', rows: [{ kind: 'ok', count: 1, value: 650 }], tick: 0, temp: 25, state: 'ok' },
  send,
  ecu,
};
