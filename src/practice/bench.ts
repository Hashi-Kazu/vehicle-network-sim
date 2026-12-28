// テスト体験の共通部分。方式ごとに違うところを Bench にまとめる
import type { Segment, Signal } from '../core/types';

export interface Row {
  kind: string;
  count: number;
  /** 送る値(変換する前の数) */
  value: number;
}
/** テスト対象に与えるもの */
export interface Stimulus {
  rows: Row[];
  /** 時計のずれ(%)。SENTは1 tick、LINは応答の速さ。保存の項目名でもあるので、名前を変えない */
  tick: number;
}
export type State = 'ok' | 'fault';
export interface Output {
  /** ECUが出す値。SENTは温度、CANは速度。保存の項目名でもあるので、名前を変えない */
  temp: number;
  state: State;
}
export interface Log extends Output {
  /** ECUの中の数え方。答え合わせのときだけ見せる */
  note: string;
}
export interface Case extends Stimulus {
  id: number;
  title: string;
  /** 期待する値。空のうちは実行できない */
  temp: number | null;
  state: State;
}
/** 信号発生器が出した信号。1つが、1回分(1フレームか1周期) */
export interface Shot {
  signal: Signal;
  start: number;
  end: number;
  segments: Segment[];
  stuff?: [start: number, end: number, mark: string][];
}

export interface Text {
  intro: string[];
  flow: { title: string; text: string }[];
  wiring: string;
  bench: { name: string; text: string }[];
  specs: { id: string; title: string; text: string }[];
  design: string;
  hints: string[];
  bugs: Record<string, { spec: string; bug: string; view: string; how: string }>;
}

export interface Bench {
  text: Text;
  /** 送る信号の種類: 記号、名前、手順に書く言葉 */
  kinds: [id: string, name: string, phrase: string][];
  /** 値を持たない種類 */
  silent: string[];
  states: Record<State, string>;
  quantity: string;
  unit: string;
  digits: number;
  maxValue: number;
  /** 時計のずれを選べるとき、その名前と、選べる範囲(±%)、手順に書く言葉 */
  drift?: { label: string; limit: number; phrase: string };
  /** 1回分の呼び名 */
  slot: string;
  /** 期待結果を読む時点 */
  moment: string;
  scale: { name: string; us: number };
  /** テスト対象の版。どの不具合が入っているかは、答え合わせまで見せない */
  builds: { id: string; name: string; bugs: string[] }[];
  /** 見本のテスト */
  first: Case;
  send: (s: Stimulus) => Shot[];
  /** ECUを動かす。使うのは波形だけ */
  ecu: (shots: Shot[], bugs: string[]) => Log[];
}

export const same = (b: Bench, x: Output, y: Output) => x.state === y.state && Math.abs(x.temp - y.temp) < 0.5 * 10 ** -b.digits;
export const run = (b: Bench, s: Stimulus, bugs: string[]): Log[] => b.ecu(b.send(s), bugs);
/** 判定に使うのは、最後の値と状態 */
export const final = (b: Bench, s: Stimulus, bugs: string[]): Log => run(b, s, bugs).at(-1)!;
/** このテストで見つけられる不具合。その不具合だけを入れると、結果が仕様と変わるもの */
export function kills(b: Bench, s: Stimulus): string[] {
  const shots = b.send(s);
  const right = b.ecu(shots, []).at(-1)!;
  return Object.keys(b.text.bugs).filter((id) => !same(b, b.ecu(shots, [id]).at(-1)!, right));
}
