import can from '../data/requirements/can.json';
import canfd from '../data/requirements/canfd.json';
import lin from '../data/requirements/lin.json';
import sent from '../data/requirements/sent.json';
import type { Measured } from './types';

/** 公開資料で確認 / 資料1件のみ / 未確認。「原本確認済み」は利用者だけが付け、ブラウザに保存する */
export type Status = 'public' | 'single' | 'none';

export interface Requirement {
  id: string;
  /** 規格名と版 */
  standard: string;
  /** 章番号。資料で確かめられないときは空欄 */
  clause: string;
  text: string;
  side: 'tx' | 'rx';
  min: number | null;
  typ: number | null;
  max: number | null;
  unit: string;
  sources: { title: string; where: string; url: string }[];
  status: Status;
  /** 規格の規定 / 製品ごとに決める値 / 学習用に簡略化した値 */
  basis: 'standard' | 'product' | 'simplified';
  note?: string;
}

export const REQUIREMENTS = { sent, lin, can, canfd } as unknown as Record<'sent' | 'lin' | 'can' | 'canfd', Requirement[]>;
const ALL = Object.values(REQUIREMENTS).flat();

/** 受信側と送信側の判定に使う数値も、ここから取る。コードに数値を直接書かない */
export function requirement(id: string): Requirement {
  const r = ALL.find((x) => x.id === id);
  if (!r) throw new Error(`要件 ${id} がありません`);
  return r;
}
export const limits = (id: string) => {
  const r = requirement(id);
  return { min: r.min ?? -Infinity, typ: r.typ ?? NaN, max: r.max ?? Infinity };
};

export type Verdict = '適合' | '不適合' | '判定不可';
export const STATUS_LABEL: Record<Status | 'original', string> = {
  original: '原本確認済み', public: '公開資料で確認', single: '資料1件のみ', none: '未確認',
};
export const BASIS_LABEL = { standard: '規格の規定', product: '製品ごとに決める値', simplified: '学習用に簡略化した値' };

const EPS = 1e-6;
const inside = (r: Requirement, v: number) => v >= (r.min ?? -Infinity) - EPS && v <= (r.max ?? Infinity) + EPS;

/** 要件1件の判定。未確認の要件と、測れなかった要件は、適合とも不適合とも言わない */
export function judge(r: Requirement, measured: Measured[] | undefined, original: boolean): { verdict: Verdict; reason: string; shown: Measured | null } {
  const values = (measured ?? []).filter((m) => m.value !== null);
  const bad = values.find((m) => (m.accepted === undefined ? !inside(r, m.value!) : inside(r, m.value!) !== m.accepted));
  const shown = bad ?? values[0] ?? measured?.[0] ?? null;
  if (!shown || shown.value === null) return { verdict: '判定不可', reason: shown?.text ?? 'この波形では測れません', shown };
  if (r.status === 'none' && !original) return { verdict: '判定不可', reason: '根拠となる資料を確認できていない要件です', shown };
  return { verdict: bad ? '不適合' : '適合', reason: '', shown };
}

export const range = (r: Requirement) => {
  const part = [r.min !== null && `最小 ${r.min}`, r.typ !== null && `標準 ${r.typ}`, r.max !== null && `最大 ${r.max}`].filter(Boolean).join(' / ');
  return part ? `${part} ${r.unit}`.trim() : '—';
};
