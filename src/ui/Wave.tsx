import { useEffect, useMemo, useRef, useState } from 'react';
import type { Segment, Signal } from '../core/types';
import { num } from '../core/wave';

const TRACE_COLORS = ['#ffd60a', '#38d6e8'];
const TOP = 34;
const PLOT = 130;
const BOTTOM = 24;
const PAD = 40;

/** 目盛りの間隔。1、2、5 の並びから選ぶ */
const nice = (span: number) => {
  const raw = span / 6;
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? raw;
};

export interface Props {
  signal: Signal;
  segments: Segment[];
  /** 正常なときの波形。時刻のずれを合わせて重ねる */
  ghost?: { signal: Signal; shift: number } | null;
  /** はじめに見せる範囲。これが変わると、表示の範囲も戻す */
  home: [number, number];
  unit: { name: string; us: number };
  selected?: string | null;
  highlight?: [number, number] | null;
  onSelect?: (id: string) => void;
  /** スタッフビットの場所。「S」の印を付ける */
  stuff?: [start: number, end: number, mark: string][];
  /** クイズでは、区間の名前と値を隠す */
  labels?: boolean;
}

export default function Wave({ signal, segments, ghost, home, unit, selected, highlight, onSelect, stuff = [], labels = true }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [view, setView] = useState(home);
  const [measuring, setMeasuring] = useState(false);
  const [cursors, setCursors] = useState<number[]>([]);
  const drag = useRef<{ x: number; view: [number, number]; moved: boolean } | null>(null);
  const [homeStart, homeEnd] = home;

  useEffect(() => setView([homeStart, homeEnd]), [homeStart, homeEnd]);
  useEffect(() => setCursors([]), [homeStart, homeEnd, signal]);
  useEffect(() => {
    const el = box.current!;
    const watch = new ResizeObserver(() => setWidth(Math.max(280, el.clientWidth)));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const [t0, t1] = view;
  const span = t1 - t0;
  const inner = width - PAD - 8;
  const x = (t: number) => PAD + ((t - t0) / span) * inner;
  const time = (px: number) => t0 + ((px - PAD) / inner) * span;
  const volts = signal.traces.flatMap((t) => t.points.map((p) => p[1]));
  const lo = Math.min(...volts, ...(ghost?.signal.traces.flatMap((t) => t.points.map((p) => p[1])) ?? []));
  const hi = Math.max(lo + 1, ...volts, ...(ghost?.signal.traces.flatMap((t) => t.points.map((p) => p[1])) ?? []));
  const y = (v: number) => TOP + 10 + (1 - (v - lo) / (hi - lo)) * (PLOT - 20);

  const line = (s: Signal, shift: number) =>
    s.traces.map((t) => {
      const out: string[] = [];
      let v = t.points[0]?.[1] ?? 0;
      for (const [at, next] of t.points) {
        const when = at + shift;
        if (when > t1) break;
        if (when >= t0) {
          if (!out.length) out.push(`${PAD},${y(v)}`);
          out.push(`${x(when).toFixed(1)},${y(v).toFixed(1)}`, `${x(when).toFixed(1)},${y(next).toFixed(1)}`);
        }
        v = next;
      }
      if (!out.length) out.push(`${PAD},${y(v)}`);
      const end = Math.min(t1, s.end + shift);
      if (end > t0) out.push(`${x(end).toFixed(1)},${y(v).toFixed(1)}`);
      return out.join(' ');
    });
  const lines = useMemo(() => line(signal, 0), [signal, t0, t1, width, lo, hi]);
  const ghosts = useMemo(() => (ghost ? line(ghost.signal, ghost.shift) : []), [ghost, t0, t1, width, lo, hi]);

  const zoom = (f: number, center = (t0 + t1) / 2) => {
    const next = Math.min(Math.max(span * f, unit.us * 2), Math.max(signal.end * 1.02, homeEnd - homeStart));
    const from = center - (center - t0) * (next / span);
    setView(clamp([from, from + next]));
  };
  const clamp = ([a, b]: [number, number]): [number, number] => {
    const w = b - a;
    const min = Math.min(0, homeStart);
    const max = Math.max(signal.end, homeEnd);
    const start = Math.max(min, Math.min(a, max - w));
    return [start, start + w];
  };
  const step = nice(span);
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t);
  const visible = segments.filter((s) => s.end > t0 && s.start < t1);
  const chosen = segments.find((s) => s.id === selected);
  const [a, b] = cursors;
  const gap = cursors.length === 2 ? Math.abs(b - a) : null;
  /** 近くにエッジがあれば、そこに吸い付ける */
  const snap = (t: number) => {
    let best = t;
    let d = (8 / inner) * span;
    for (const tr of signal.traces) for (const [at] of tr.points) if (Math.abs(at - t) < d) [best, d] = [at, Math.abs(at - t)];
    return best;
  };

  return (
    <div className="wave">
      <div className="bar">
        <p className="status" role="status">
          {measuring
            ? gap !== null
              ? `A〜Bの間: ${num(gap)}us = ${num(gap / unit.us)} ${unit.name}`
              : cursors.length ? 'もう1か所をクリック(タップ)してください。' : '波形の上で、測りたい2か所をクリック(タップ)してください。'
            : labels ? '区間を選ぶと、意味と計算の過程が出ます。左右にドラッグで移動します。' : '左右にドラッグで移動します。「時間を測る」で長さを測れます。'}
        </p>
        <button aria-pressed={measuring} onClick={() => { setMeasuring(!measuring); setCursors([]); }}>時間を測る</button>
        <div className="group">
          <button onClick={() => setView(clamp([t0 - span / 2, t1 - span / 2]))} aria-label="前へ">◀</button>
          <button onClick={() => zoom(1.6)} aria-label="縮小">−</button>
          <button onClick={() => setView([homeStart, homeEnd])}>全体</button>
          <button onClick={() => zoom(1 / 1.6)} aria-label="拡大">＋</button>
          <button onClick={() => setView(clamp([t0 + span / 2, t1 + span / 2]))} aria-label="後ろへ">▶</button>
        </div>
      </div>
      <div ref={box} className="screen">
        <svg
          width={width}
          height={TOP + PLOT + BOTTOM}
          data-testid="wave"
          data-view={`${t0.toFixed(1)},${t1.toFixed(1)}`}
          role="img"
          aria-label={`波形。${num(t0, 0)}usから${num(t1, 0)}usまでを表示中`}
          className={measuring ? 'measuring' : ''}
          onPointerDown={(e) => {
            drag.current = { x: e.clientX, view, moved: false };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = drag.current;
            if (!d) return;
            const dx = e.clientX - d.x;
            if (Math.abs(dx) > 5) d.moved = true;
            if (d.moved) setView(clamp([d.view[0] - (dx / inner) * span, d.view[1] - (dx / inner) * span]));
          }}
          onPointerCancel={() => { drag.current = null; }}
          onPointerUp={(e) => {
            const d = drag.current;
            drag.current = null;
            if (!d || d.moved) return;
            const at = time(e.clientX - e.currentTarget.getBoundingClientRect().left);
            if (measuring) setCursors((c) => (c.length === 1 ? [c[0], snap(at)] : [snap(at)]));
            else {
              const hit = segments.find((s) => at >= s.start && at < s.end);
              if (hit && labels) onSelect?.(hit.id);
            }
          }}
        >
          <defs><clipPath id="plot"><rect x={PAD} y={0} width={Math.max(0, inner)} height={TOP + PLOT + BOTTOM} /></clipPath></defs>
          <g clipPath="url(#plot)">
            {ticks.map((t) => <line key={t} className="grid" x1={x(t)} x2={x(t)} y1={TOP} y2={TOP + PLOT} />)}
            {labels && visible.map((s) => {
              const left = Math.max(PAD, x(s.start));
              const right = Math.min(PAD + inner, x(s.end));
              const w = right - left;
              return (
                <g key={s.id} className={`seg k-${s.kind}${s.id === selected ? ' on' : ''}`}>
                  <rect className="tint" x={left} width={Math.max(0, w)} y={TOP} height={PLOT} />
                  <rect className="band" x={left} width={Math.max(0.5, w - 1)} y={4} height={TOP - 8} />
                  {w > s.name.length * 11 + 4 && <text x={left + w / 2} y={TOP / 2 + 4} textAnchor="middle">{s.name}</text>}
                </g>
              );
            })}
            {labels && stuff.filter(([a, b]) => b > t0 && a < t1).map(([a, b, mark]) => (
              <g key={a} className="stuff">
                <rect x={x(a)} width={Math.max(1, x(b) - x(a))} y={TOP} height={PLOT} />
                {x(b) - x(a) > 9 && <text x={(x(a) + x(b)) / 2} y={TOP + PLOT - 3} textAnchor="middle">{mark}</text>}
              </g>
            ))}
            {highlight && <rect className="mark" x={x(highlight[0])} width={Math.max(3, x(highlight[1]) - x(highlight[0]))} y={TOP} height={PLOT} data-testid="mark" />}
            {ghosts.map((p, i) => <polyline key={i} points={p} className="ghost" />)}
            {lines.map((p, i) => <polyline key={i} points={p} stroke={TRACE_COLORS[i]} className="line" />)}
            {cursors.map((t, i) => (
              <g key={i} className="cursor">
                <line x1={x(t)} x2={x(t)} y1={TOP} y2={TOP + PLOT} />
                <text x={x(t) + 4} y={TOP + 12}>{i ? 'B' : 'A'}</text>
              </g>
            ))}
          </g>
          {[lo, hi].map((v) => <text key={v} className="axis" x={PAD - 4} y={y(v) + 4} textAnchor="end">{num(v, 1)}V</text>)}
          {ticks.map((t) => {
            const px = x(t);
            return px < width - 24 && px > PAD + 14 && <text key={t} className="axis" x={px} y={TOP + PLOT + 15} textAnchor="middle">{num(t, 1)}</text>;
          })}
          <text className="axis" x={PAD - 4} y={TOP + PLOT + 15} textAnchor="end">us</text>
        </svg>
      </div>
      {(signal.traces.length > 1 || ghost || (labels && stuff.length > 0)) && (
        <p className="legend">
          {signal.traces.length > 1 && signal.traces.map((t, i) => <span key={t.name}><i style={{ background: TRACE_COLORS[i] }} />{t.name}</span>)}
          {labels && stuff.length > 0 && <span><i className="s">S</i>スタッフビット</span>}
          {labels && stuff.some((s) => s[2] === 'F') && <span><i className="s">F</i>固定スタッフビット</span>}
          {ghost && <span><i className="dash" />正常なときの波形</span>}
        </p>
      )}
      {labels && (
        <div className="segments" role="group" aria-label="区間">
          {segments.map((s) => (
            <button
              key={s.id}
              className={`k-${s.kind}`}
              aria-pressed={s.id === selected}
              onClick={() => {
                onSelect?.(s.id);
                if (s.end < t0 || s.start > t1) setView(clamp([(s.start + s.end - span) / 2, (s.start + s.end + span) / 2]));
              }}
            >{s.name}</button>
          ))}
        </div>
      )}
      {labels && chosen && (
        <section className="detail" aria-label="選んだ区間">
          <h2>{chosen.name}: {chosen.value}</h2>
          <p>{chosen.meaning}</p>
          <p className="muted">{num(chosen.end - chosen.start)}us({num((chosen.end - chosen.start) / unit.us)} {unit.name})</p>
          {chosen.how && <ol>{chosen.how.map((h, i) => <li key={i}>{h}</li>)}</ol>}
        </section>
      )}
    </div>
  );
}
