/** 1本の線の電圧。時刻(us)の順に「この時刻からこの電圧」を並べる */
export interface Trace {
  name: string;
  points: [time: number, volts: number][];
}

/** 受信側に渡るのは、これと受信側の設定だけ */
export interface Signal {
  traces: Trace[];
  end: number;
}

/** 波形の1区間。送信側が付ける説明で、受信側の判定には使わない */
export interface Segment {
  id: string;
  /** 帯に出す短い名前 */
  name: string;
  /** 色分けの種類 */
  kind: Kind;
  start: number;
  end: number;
  value: string;
  meaning: string;
  /** 計算の過程 */
  how?: string[];
}
export type Kind = 'sync' | 'head' | 'id' | 'data' | 'check' | 'ctrl' | 'ack' | 'end' | 'idle' | 'error';

export interface Issue {
  code: string;
  /** 何が起きたか */
  what: string;
  /** 判定の根拠になった値 */
  why: string;
  at: number;
  /** フレームとして読めなかったとき、測った区間の終わり */
  until?: number;
}

/** 受信側が波形から読み取った1フレーム */
export interface RxFrame {
  start: number;
  end: number;
  ok: boolean;
  issues: Issue[];
  /** 復号した値 */
  values: { label: string; text: string }[];
  /** 一覧に出す短い内容 */
  summary: string;
  /** フレーム間の変化(同期パルスの差、Slow Channel、TEC / REC) */
  trend: { label: string; text: string }[];
}

export interface Reception<F extends RxFrame = RxFrame> {
  frames: F[];
  /** フレームとして読めなかった異常 */
  loose: Issue[];
  /** 複数フレームから組み立てたもの */
  messages: { at: number; text: string; ok: boolean }[];
}

export interface Transmission {
  signal: Signal;
  /** フレームごとの区間 */
  frames: {
    start: number;
    end: number;
    label: string;
    segments: Segment[];
    faulty: boolean;
    /** スタッフビットの場所 */
    stuff?: [start: number, end: number, mark: string][];
    /** ノードの中の値。波形からは直接見えないので、受信側の判定とは分けて見せる */
    nodes?: { label: string; text: string }[];
    /** 波形の下に出す表(順番争いの記録、CANとの比較) */
    tables?: Table[];
  }[];
}

export interface Table {
  title: string;
  note: string;
  head: string[];
  rows: string[][];
  /** 目立たせる行 */
  mark?: number[];
}

export type Value = number | string | boolean | number[];
export type Config = Record<string, Value>;

export interface Field {
  key: string;
  label: string;
  type: 'number' | 'hex' | 'nibbles' | 'bytes' | 'select' | 'check';
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
  options?: { value: string | number; label: string }[];
  help?: string;
  /** 送信側か受信側か */
  side: 'tx' | 'rx';
  /** よく使うもの以外は折りたたむ */
  more?: boolean;
  show?: (c: Config) => boolean;
}

export interface Fault {
  id: string;
  label: string;
  what: string;
  why: string;
  /** 見つけ方や対処 */
  fix: string;
  /** フレーム間の比較がいるので、連続送信に切り替える */
  sequence?: boolean;
  /** この設定のときだけ選べる。無ければいつでも選べる */
  show?: (c: Config) => boolean;
}

export interface Sample {
  id: string;
  title: string;
  tryThis: string;
  config: Partial<Config>;
  sequence?: boolean;
  fault?: string;
}

/** 準拠チェックの実測値 */
export interface Measured {
  value: number | null;
  text: string;
  start: number;
  end: number;
  /** 受信側の要件: 受信側がその値を受け入れたか */
  accepted?: boolean;
}

export interface Run {
  /** 何番目のフレームから、何個続けて異常を起こすか */
  fault: string | null;
  from: number;
  length: number;
  count: number;
  /** フレームごとに、送るデータと起こす異常を決める。テスト体験で使う(SENTだけ) */
  plan?: { data: number[]; fault: string | null }[];
}

export interface Protocol {
  id: 'sent' | 'lin' | 'can' | 'canfd';
  name: string;
  lead: string;
  /** 時間の数え方。カーソルで測った時間の換算に使う */
  unit: { name: string; us: (c: Config) => number };
  defaults: Config;
  fields: Field[];
  samples: Sample[];
  faults: Fault[];
  /** 連続送信のフレーム数の選択肢。先頭が初期値 */
  counts: number[];
  /** 設定の組み合わせの誤り。無ければ null */
  check: (c: Config) => string | null;
  transmit: (c: Config, run: Run) => Transmission;
  /** 受信側の設定だけを取り出す */
  rxSettings: (c: Config) => Config;
  receive: (signal: Signal, rx: Config) => Reception;
  /** 1フレームを測る。使うのは波形と受信結果だけ。受信できたフレームが無いとき frame は -1 で、window の中の異常を調べる */
  measure: (signal: Signal, reception: Reception, frame: number, rx: Config, window?: [number, number]) => Record<string, Measured[]>;
}

export const SINGLE: Run = { fault: null, from: 0, length: 1, count: 1 };
