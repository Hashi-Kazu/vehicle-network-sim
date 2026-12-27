import type { Signal, Trace } from './types';

/** 波形を順に描いていくペン。同じ電圧が続くときは点を増やさない */
export class Pen {
  time = 0;
  readonly points: [number, number][] = [];
  hold(volts: number, us: number) {
    if (us <= 0) return;
    if (!this.points.length || this.points[this.points.length - 1][1] !== volts) this.points.push([this.time, volts]);
    this.time += us;
  }
}

export interface Level {
  start: number;
  end: number;
  high: boolean;
}

/** 電圧をHigh / Lowに分ける。しきい値を2つ持ち、その間では前の状態を保つ */
export function levels(points: [number, number][], end: number, low: number, high: number): Level[] {
  const out: Level[] = [];
  let state = points.length ? points[0][1] >= (low + high) / 2 : true;
  for (const [t, v] of points) {
    const next = v <= low ? false : v >= high ? true : state;
    const last = out[out.length - 1];
    if (!last) out.push({ start: t, end, high: next });
    else if (next !== state) {
      last.end = t;
      out.push({ start: t, end, high: next });
    }
    state = next;
  }
  return out;
}

export const trace = (signal: Signal, name: string): Trace => {
  const t = signal.traces.find((x) => x.name === name);
  if (!t) throw new Error(`波形 ${name} がありません`);
  return t;
};

/** 2本の線の電圧の差 */
export function difference(a: Trace, b: Trace): [number, number][] {
  const times = [...new Set([...a.points, ...b.points].map((p) => p[0]))].sort((x, y) => x - y);
  let i = -1;
  let j = -1;
  return times.map((t) => {
    while (i + 1 < a.points.length && a.points[i + 1][0] <= t) i++;
    while (j + 1 < b.points.length && b.points[j + 1][0] <= t) j++;
    return [t, (a.points[i]?.[1] ?? 0) - (b.points[j]?.[1] ?? 0)];
  });
}

/** 並んだ数の表示。小数の端数を出さない */
export const num = (v: number, digits = 2) => String(Number(v.toFixed(digits)));
export const hex = (v: number, width = 2) => `0x${v.toString(16).toUpperCase().padStart(width, '0')}`;
export const bin = (v: number, width: number) => v.toString(2).padStart(width, '0');
