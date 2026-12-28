// 保存と読み込み。キー名と形式は、利用者のデータを失わないように変えないこと
import { PROTOCOLS } from '../protocols';
import { CAN_BENCH } from '../practice/can';
import { CANFD_BENCH } from '../practice/canfd';
import { LIN_BENCH } from '../practice/lin';
import { practiceOf, type Practice } from '../practice/record';
import { SENT_BENCH } from '../practice/sent';
import { REQUIREMENTS } from './requirements';
import type { Config, Field, Value } from './types';

export const STORAGE_KEY = 'vehicle-network-sim:v1';
export type ProtocolId = 'sent' | 'lin' | 'can' | 'canfd';
export const IDS: ProtocolId[] = ['sent', 'lin', 'can', 'canfd'];

export interface Saved {
  configs: Partial<Record<ProtocolId, Config>>;
  /** 読み終えたレッスンと、正解したクイズ */
  lessons: string[];
  quizzes: string[];
  /** 利用者が規格原本と照合した要件と、その日付 */
  originals: Record<string, string>;
  /** テスト体験の記録。practice はSENT。始めるまでは無い。後から足した項目なので、無くても読める */
  practice?: Practice;
  practiceCan?: Practice;
  practiceLin?: Practice;
  practiceCanfd?: Practice;
}
export const EMPTY: Saved = { configs: {}, lessons: [], quizzes: [], originals: {} };

export const serialize = (s: Saved) => JSON.stringify({ app: 'vehicle-network-sim', version: 1, ...s }, null, 2);

const texts = (v: unknown) => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && x.length < 80))].slice(0, 500) : []);

/** 入力欄の決まりに合う値だけを通す */
export function validValue(f: Field, v: unknown): v is Value {
  if (f.type === 'check') return typeof v === 'boolean';
  if (f.type === 'select') return !!f.options?.some((o) => o.value === v);
  if (f.type === 'nibbles' || f.type === 'bytes') {
    const top = f.type === 'nibbles' ? 15 : 255;
    return Array.isArray(v) && v.length >= (f.min ?? 0) && v.length <= (f.max ?? 64) && v.every((x) => Number.isInteger(x) && x >= 0 && x <= top);
  }
  return typeof v === 'number' && Number.isFinite(v) && v >= (f.min ?? -Infinity) && v <= (f.max ?? Infinity) && (f.step !== 1 || Number.isInteger(v));
}

function configOf(id: ProtocolId, raw: unknown): Config | null {
  const p = PROTOCOLS[id];
  if (!p || !raw || typeof raw !== 'object') return null;
  const c: Config = { ...p.defaults };
  for (const f of p.fields) {
    const v = (raw as Record<string, unknown>)[f.key];
    if (validValue(f, v)) c[f.key] = v;
  }
  return p.check(c) ? null : c;
}

/** 壊れたデータや、ほかのアプリのデータは null */
export function parse(text: string): Saved | null {
  try {
    const data = JSON.parse(text);
    if (data?.app !== 'vehicle-network-sim' || data.version !== 1) return null;
    const known = new Set(Object.values(REQUIREMENTS).flat().map((r) => r.id));
    const configs: Saved['configs'] = {};
    for (const id of IDS) {
      const c = configOf(id, data.configs?.[id]);
      if (c) configs[id] = c;
    }
    const originals: Saved['originals'] = {};
    for (const [id, date] of Object.entries(data.originals ?? {})) if (known.has(id) && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) originals[id] = date;
    const practice = practiceOf(data.practice, SENT_BENCH);
    const practiceCanfd = practiceOf(data.practiceCanfd, CANFD_BENCH);
    const practiceLin = practiceOf(data.practiceLin, LIN_BENCH);
    const practiceCan = practiceOf(data.practiceCan, CAN_BENCH);
    return { configs, lessons: texts(data.lessons), quizzes: texts(data.quizzes), originals, ...(practice && { practice }), ...(practiceCan && { practiceCan }), ...(practiceLin && { practiceLin }), ...(practiceCanfd && { practiceCanfd }) };
  } catch {
    return null;
  }
}

/** 項目の形がそろっているか。ファイルから読み込むときは、一部だけ消えるのを防ぐため、形の壊れたものを断る */
export function intact(text: string): boolean {
  try {
    const { configs, lessons, quizzes, originals } = JSON.parse(text);
    const plain = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
    return plain(configs) && plain(originals) && Array.isArray(lessons) && Array.isArray(quizzes);
  } catch {
    return false;
  }
}

// ブラウザの設定によっては保存領域を使えない。その場合も動くようにする
export function load(): Saved {
  try {
    const text = localStorage.getItem(STORAGE_KEY);
    if (!text) return EMPTY;
    const saved = parse(text);
    // 読めないデータは、上書きされる前に別の場所へ取っておく
    if (!saved) localStorage.setItem(`${STORAGE_KEY}:unreadable`, text);
    return saved ?? EMPTY;
  } catch {
    return EMPTY;
  }
}
export function store(s: Saved): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, serialize(s));
    return true;
  } catch {
    return false;
  }
}
