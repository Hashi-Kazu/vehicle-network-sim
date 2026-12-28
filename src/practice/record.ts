// テスト体験の記録。利用者が作ったテストと、付けた判定
import { BUILDS, KINDS, type Output, type Row, type State, type Stimulus } from './ecu';

export interface Case extends Stimulus {
  id: number;
  title: string;
  /** 期待結果。温度が空のうちは実行できない */
  temp: number | null;
  state: State;
}
export interface Result {
  verdict: 'pass' | 'fail' | null;
  /** 不具合の報告 */
  spec: string;
  summary: string;
}
export interface Practice {
  build: string;
  cases: Case[];
  /** ECUの版 → テストの番号 → 結果。実行したテストだけが入る */
  results: Record<string, Record<string, Result>>;
}

export const LIMITS = { cases: 30, rows: 6, count: 10, value: 4095, tick: 30 };
export const FIRST: Case = { id: 1, title: '通常の温度を受け取る', rows: [{ kind: 'ok', count: 1, value: 650 }], tick: 0, temp: 25, state: 'ok' };
export const START: Practice = { build: 'a', cases: [FIRST], results: {} };

export const expected = (c: Case): Output | null => (c.temp === null ? null : { temp: c.temp, state: c.state });

const int = (v: unknown, min: number, max: number): v is number => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
export const validTick = (v: number) => Math.abs(v) <= LIMITS.tick && Number.isInteger(v * 2);
export const validTemp = (v: number) => Number.isFinite(v) && Math.abs(v) <= 1000;

function caseOf(raw: any): Case | null {
  if (!raw || !int(raw.id, 1, 1e6) || !Array.isArray(raw.rows)) return null;
  const rows: Row[] = raw.rows
    .filter((r: any) => r && KINDS.some(([k]) => k === r.kind) && int(r.count, 1, LIMITS.count) && int(r.value, 0, LIMITS.value))
    .slice(0, LIMITS.rows)
    .map((r: any) => ({ kind: r.kind, count: r.count, value: r.value }));
  if (!rows.length || rows.length !== raw.rows.length || typeof raw.tick !== 'number' || !validTick(raw.tick)) return null;
  return {
    id: raw.id, title: text(raw.title, 80), rows, tick: raw.tick,
    temp: typeof raw.temp === 'number' && validTemp(raw.temp) ? raw.temp : null,
    state: raw.state === 'fault' ? 'fault' : 'ok',
  };
}

/** 保存した記録を読む。形の合わないものは捨てる */
export function practiceOf(raw: any): Practice | null {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cases)) return null;
  const cases: Case[] = [];
  for (const r of raw.cases.slice(0, LIMITS.cases)) {
    const c = caseOf(r);
    if (c && !cases.some((x) => x.id === c.id)) cases.push(c);
  }
  const results: Practice['results'] = {};
  for (const { id } of BUILDS) {
    for (const c of cases) {
      const r = raw.results?.[id]?.[c.id];
      if (!r || typeof r !== 'object' || c.temp === null) continue;
      (results[id] ??= {})[c.id] = { verdict: r.verdict === 'pass' || r.verdict === 'fail' ? r.verdict : null, spec: text(r.spec, 10), summary: text(r.summary, 200) };
    }
  }
  return { build: BUILDS.some((b) => b.id === raw.build) ? raw.build : START.build, cases, results };
}

/** テストの中身を変えたら、そのテストの結果は無効にする。名前だけの変更では消さない */
export function editCase(p: Practice, next: Case): Practice {
  const old = p.cases.find((c) => c.id === next.id);
  const body = (c?: Case) => c && JSON.stringify([c.rows, c.tick, c.temp, c.state]);
  const cases = p.cases.map((c) => (c.id === next.id ? next : c));
  return body(old) === body(next) ? { ...p, cases } : { ...p, cases, results: without(p.results, next.id) };
}
export const removeCase = (p: Practice, id: number): Practice => ({ ...p, cases: p.cases.filter((c) => c.id !== id), results: without(p.results, id) });
/** 番号は使い回さない。消したテストと取り違えないため */
export const nextId = (p: Practice) => Math.max(0, ...p.cases.map((c) => c.id)) + 1;

const without = (results: Practice['results'], id: number): Practice['results'] =>
  Object.fromEntries(Object.entries(results).map(([b, r]) => [b, Object.fromEntries(Object.entries(r).filter(([k]) => k !== String(id)))]));
