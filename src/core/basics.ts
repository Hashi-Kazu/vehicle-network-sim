// 基礎編の、触って確かめる部品の計算。画面に依存しない
import type { Signal } from './types';

/** 立ち下がりは 40us、340us、740us。間隔は 300us と 400us */
export const WAVE_SAMPLE: Signal = { traces: [{ name: '信号', points: [[0, 5], [40, 0], [140, 5], [340, 0], [440, 5], [740, 0], [840, 5]] }], end: 900 };

export const bitUs = (bps: number) => 1e6 / bps;
/** 最初に1回だけ時計を合わせたとき、10個目のbitの真ん中(9.5bitの所)でのずれ(bit) */
export const lostBits = (percent: number) => (9.5 * percent) / 100;
export const evenParity = (bits: number[]) => bits.reduce((a, b) => a ^ b, 0);

export type LineState = 'ok' | 'open' | 'gnd' | 'power';
/** 受信側で5Vにプルアップした線の電圧 */
export const lineVolts = (pulledLow: boolean, state: LineState) => (state === 'gnd' || (state === 'ok' && pulledLow) ? 0 : 5);

/** 誤差を含めても、上限を守っていると言えるか */
export function sure(measured: number, max: number, error: number): 'pass' | 'fail' | 'unsure' {
  if (measured + error <= max + 1e-9) return 'pass';
  return measured - error > max + 1e-9 ? 'fail' : 'unsure';
}
