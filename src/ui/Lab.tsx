import { useEffect, useMemo, useRef, useState } from 'react';
import { BASIS_LABEL, judge, range, REQUIREMENTS, STATUS_LABEL, type Requirement } from '../core/requirements';
import type { Config, Measured, Protocol, Run } from '../core/types';
import { Form } from './Form';
import Wave from './Wave';

/** 送信、受信、測定をまとめて行う。受信側に渡すのは、波形と受信側の設定だけ */
export function useRun(protocol: Protocol, config: Config, run: Run) {
  return useMemo(() => {
    const tx = protocol.transmit(config, run);
    const rx = protocol.rxSettings(config);
    const got = protocol.receive(tx.signal, rx);
    const normal = run.fault ? protocol.transmit(config, { ...run, fault: null }) : null;
    return { tx, rx, got, normal };
  }, [protocol, config, run]);
}

export interface Start {
  config: Partial<Config>;
  fault?: string | null;
  sequence?: boolean;
  message?: string;
}

const VERDICT_MARK = { 適合: '○', 不適合: '×', 判定不可: '―' };

export function Lab({ protocol, config, onConfig, start, originals, onOriginal }: {
  protocol: Protocol;
  config: Config;
  onConfig: (c: Config) => void;
  /** レッスンから開いたときの条件 */
  start: Start | null;
  originals: Record<string, string>;
  onOriginal: (id: string, on: boolean) => void;
}) {
  const [picking, setFault] = useState<string | null>(start?.fault ?? null);
  const [sequence, setSequence] = useState(!!start?.sequence);
  const [count, setCount] = useState(protocol.counts[0]);
  const [forever, setForever] = useState(false);
  const [frame, setFrame] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [message, setMessage] = useState(start?.message ?? '');
  const bench = useRef<HTMLDivElement>(null);

  // 入力の途中で組み合わせが正しくないときは、直前の正しい設定で描く
  const valid = useRef(config);
  if (!protocol.check(config)) valid.current = config;
  const used = valid.current;
  // CAN FDのフレームにしかない異常など、いまの設定では起こせないものは出さない
  const faults = protocol.faults.filter((f) => !f.show || f.show(used));
  const info = faults.find((f) => f.id === picking);
  const fault = info?.id ?? null;
  const from = Math.min(3, count - 1);
  const run = useMemo<Run>(
    () => (sequence ? { fault, from, length: forever ? count : 1, count } : { fault, from: 0, length: 1, count: 1 }),
    [sequence, fault, from, forever, count],
  );
  const { tx, rx, got, normal } = useRun(protocol, used, run);
  const index = Math.min(frame, tx.frames.length - 1);
  const shown = tx.frames[index];
  const twin = normal?.frames[index];
  const length = Math.min(shown.end - shown.start, twin ? (twin.end - twin.start) * 1.6 : Infinity);
  const pad = length * 0.04;

  /** 送ったフレームに対応する、受信側のフレーム */
  const match = (f: { start: number; end: number }) => got.frames.findIndex((r) => r.start >= f.start - 1e-6 && r.start < f.end - 1e-6);
  const looseIn = (f: { start: number; end: number }) => got.loose.filter((x) => x.at >= f.start - 1e-6 && x.at < f.end - 1e-6);
  const at = match(shown);
  const received = at >= 0 ? got.frames[at] : null;
  const issues = [...(received?.issues ?? []), ...looseIn(shown)];
  const ok = !!received && issues.length === 0;
  const measured = useMemo(() => protocol.measure(tx.signal, got, at, rx, [shown.start, shown.end]), [protocol, tx, got, at, rx, shown]);
  const results = REQUIREMENTS[protocol.id].map((r) => ({ r, ...judge(r, measured[r.id], !!originals[r.id]) }));
  const highlight = results.find((x) => x.r.id === picked)?.shown ?? null;

  const press = (id: string) => {
    const next = fault === id ? null : id;
    const f = protocol.faults.find((x) => x.id === next);
    setFault(next);
    setPicked(null);
    setMessage('');
    const seq = sequence || !!f?.sequence;
    if (f?.sequence) setSequence(true);
    if (next && seq) setFrame(from);
  };
  const toggleSequence = (on: boolean) => {
    setSequence(on);
    if (!on && info?.sequence) setFault(null);
    setFrame(on && fault ? from : 0);
  };
  useEffect(() => {
    setSelected(null);
    setPicked(null);
  }, [index, fault, sequence]);

  const nodes = tx.frames[0].nodes?.map((n) => n.label) ?? [];
  const trends = got.frames[0]?.trend.map((t) => t.label) ?? [];

  return (
    <>
      <aside>
        <section className="panel samples" aria-label="見本">
          <h2>見本</h2>
          {protocol.samples.map((s) => (
            <button
              key={s.id}
              data-testid={`sample-${s.id}`}
              onClick={() => {
                onConfig({ ...protocol.defaults, ...s.config } as Config);
                setFault(s.fault ?? null);
                setSequence(!!s.sequence);
                setCount(s.sequence ? (protocol.counts.find((c) => c >= 18) ?? protocol.counts[0]) : protocol.counts[0]);
                setForever(false);
                setFrame(0);
                setMessage(s.tryThis);
                bench.current?.scrollIntoView({ block: 'nearest' });
              }}
            >{s.title}</button>
          ))}
        </section>
        <Form protocol={protocol} config={config} onChange={onConfig} />
      </aside>

      <main>
        <p className="lead">{message || protocol.lead}</p>
        <div className="work beside">
          <div className="stage">
            <div className="bench" ref={bench}>
              <div className="bar run">
                <div className="group" role="group" aria-label="送り方">
                  <button aria-pressed={!sequence} onClick={() => toggleSequence(false)}>1フレーム</button>
                  <button aria-pressed={sequence} onClick={() => toggleSequence(true)}>連続送信</button>
                </div>
                {sequence && (
                  <>
                    <label>
                      数
                      <select aria-label="フレームの数" value={count} onChange={(e) => { setCount(Number(e.target.value)); setFrame(0); }}>
                        {protocol.counts.map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </label>
                    <label><input type="checkbox" checked={forever} onChange={(e) => setForever(e.target.checked)} />異常を続ける</label>
                    <div className="group">
                      <button disabled={index === 0} onClick={() => setFrame(index - 1)}>前のフレーム</button>
                      <button disabled={index >= tx.frames.length - 1} onClick={() => setFrame(index + 1)}>次のフレーム</button>
                    </div>
                    <span data-testid="frame-number">{index + 1} / {tx.frames.length}</span>
                  </>
                )}
              </div>
              <Wave
                signal={tx.signal}
                segments={shown.segments}
                ghost={normal && twin ? { signal: normal.signal, shift: shown.start - twin.start } : null}
                home={[shown.start - pad, shown.start + length + pad]}
                unit={{ name: protocol.unit.name, us: protocol.unit.us(used) }}
                selected={selected}
                highlight={highlight && highlight.end > highlight.start ? [highlight.start, highlight.end] : null}
                onSelect={setSelected}
                stuff={shown.stuff}
              />
            </div>

            {shown.tables?.map((t) => (
              <section key={t.title} className="panel contest" aria-label={t.title}>
                <h2>{t.title}</h2>
                <p>{t.note}</p>
                <div className="scroller">
                  <table>
                    <thead><tr>{t.head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                    <tbody>{t.rows.map((r, i) => <tr key={i} className={t.mark?.includes(i) ? 'on' : ''}>{r.map((v, k) => <td key={k}>{v}</td>)}</tr>)}</tbody>
                  </table>
                </div>
              </section>
            ))}

            {sequence && (
              <section className="panel list" aria-label="フレームの一覧">
                <h2>フレームの一覧</h2>
                <div className="scroller">
                  <table>
                    <thead><tr><th>番号</th><th>受信</th><th>内容</th>{trends.map((t) => <th key={t}>{t}</th>)}{nodes.map((t) => <th key={t} className="inner">{t}</th>)}</tr></thead>
                    <tbody>
                      {tx.frames.map((f, i) => {
                        const r = got.frames[match(f)];
                        const lost = looseIn(f);
                        const good = r?.ok && !lost.length;
                        return (
                          <tr key={i} aria-selected={i === index} className={i === index ? 'on' : ''}>
                            <td><button aria-label={`${i + 1}番目のフレームを見る`} onClick={() => setFrame(i)}>{f.label}</button></td>
                            <td className={good ? 'pass' : 'error'}>{good ? '○ OK' : '× エラー'}</td>
                            <td>{good ? r!.summary : (r?.issues[0] ?? lost[0])?.what ?? '受信できません'}</td>
                            {trends.map((t) => <td key={t}>{r?.trend.find((x) => x.label === t)?.text ?? '—'}</td>)}
                            {f.nodes?.map((x) => <td key={x.label} className="inner">{x.text}</td>)}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {got.messages.length > 0 && (
                  <div>
                    <h3>複数のフレームから分かったこと</h3>
                    <ul>{got.messages.map((m, i) => <li key={i} className={m.ok ? '' : 'error'}>{m.text}</li>)}</ul>
                  </div>
                )}
              </section>
            )}

          </div>

          <div className="tools">
            <section className="panel result" aria-label="受信結果">
              <h2>受信結果</h2>
              <output data-testid="verdict" className={ok ? '' : 'bad'}>{ok ? 'OK' : 'エラー'}</output>
              {issues.map((x, i) => <p key={i} className="error"><strong>{x.what}</strong><br />{x.why}</p>)}
              {!received && !issues.length && <p className="error">フレームを見つけられませんでした。</p>}
              {received && <dl>{received.values.map((v) => <div key={v.label}><dt>{v.label}</dt><dd>{v.text}</dd></div>)}</dl>}
              {ok && <p className="muted">波形だけを読んで、受信側の設定に照らして判定しています。</p>}
            </section>
            {shown.nodes && (
              <section className="panel nodes" aria-label="ノードの中の状態">
                <h2>ノードの中の状態</h2>
                <p className="muted">このフレームの後の値です。波形からは直接見えません。</p>
                <dl>{shown.nodes.map((x) => <div key={x.label}><dt>{x.label}</dt><dd>{x.text}</dd></div>)}</dl>
              </section>
            )}
            <section className="panel faults" aria-label="異常を起こす">
              <h2>異常を起こす</h2>
              <div className="chips">
                {faults.map((f) => <button key={f.id} aria-pressed={f.id === fault} className={f.id === fault ? 'live' : ''} onClick={() => press(f.id)}>{f.label}</button>)}
              </div>
              {info ? <FaultNote key={info.id} what={info.what} why={info.why} fix={info.fix} /> : <p className="muted">押すと、正常なときの波形(点線)と重ねて比べられます。もう一度押すと戻ります。</p>}
            </section>
          </div>
          <Checks results={results} picked={picked} onPick={(id) => setPicked(picked === id ? null : id)} originals={originals} onOriginal={onOriginal} />
        </div>
      </main>
    </>
  );
}

/** 答えはすぐに見せず、1つずつ開く */
function FaultNote({ what, why, fix }: { what: string; why: string; fix: string }) {
  const [level, setLevel] = useState(0);
  return (
    <div className="fault">
      <strong>{what}</strong>
      {level >= 1 && <p>なぜエラーか: {why}</p>}
      {level >= 2 && <p>調べ方: {fix}</p>}
      {level < 2 && <button onClick={() => setLevel(level + 1)}>{level ? '調べ方を見る' : '理由を見る'}</button>}
    </div>
  );
}

type Result = { r: Requirement; verdict: keyof typeof VERDICT_MARK; reason: string; shown: Measured | null };

function Checks({ results, picked, onPick, originals, onOriginal }: {
  results: Result[];
  picked: string | null;
  onPick: (id: string) => void;
  originals: Record<string, string>;
  onOriginal: (id: string, on: boolean) => void;
}) {
  const count = (list: Result[], v: string) => list.filter((x) => x.verdict === v).length;
  return (
    <section className="panel checks" aria-label="準拠チェック">
      <h2>準拠チェック(表示中のフレーム)</h2>
      <p className="muted">項目を選ぶと、波形の該当する場所が明るくなり、根拠が出ます。学習用ツールであり、規格への適合を証明するものではありません。</p>
      {(['tx', 'rx'] as const).map((side) => {
        const list = results.filter((x) => x.r.side === side);
        return (
          <div key={side}>
            <h3>{side === 'tx' ? '送信側の適合' : '受信側の判定'} <small>適合 {count(list, '適合')} / 不適合 {count(list, '不適合')} / 判定不可 {count(list, '判定不可')}</small></h3>
            <ul>
              {list.map(({ r, verdict, reason, shown }) => {
                const open = picked === r.id;
                const state = originals[r.id] ? 'original' : r.status;
                return (
                  <li key={r.id} data-req={r.id} data-verdict={verdict} className={open ? 'open' : ''}>
                    <button aria-expanded={open} onClick={() => onPick(r.id)}>
                      <b className={`v-${verdict}`}>{VERDICT_MARK[verdict]} {verdict}</b>
                      <span>{r.text}</span>
                      <span className="value">{verdict === '判定不可' ? reason : shown!.text}</span>
                    </button>
                    {open && (
                      <div className="ground">
                        <dl>
                          <div><dt>要件</dt><dd>{r.id}　{r.standard}{r.clause ? ` ${r.clause}` : '(章番号は未確認)'}</dd></div>
                          <div><dt>範囲</dt><dd>{range(r)}</dd></div>
                          <div><dt>実測</dt><dd>{shown?.text ?? '測れません'}{reason && reason !== shown?.text ? `(${reason})` : ''}</dd></div>
                          <div><dt>種類</dt><dd>{BASIS_LABEL[r.basis]}</dd></div>
                          <div><dt>確認状態</dt><dd>{STATUS_LABEL[state]}{originals[r.id] && `(${originals[r.id]})`}</dd></div>
                          <div><dt>根拠</dt><dd>{r.sources.length ? r.sources.map((s) => <a key={s.title} href={s.url} target="_blank" rel="noreferrer">{s.title}({s.where})</a>) : '公開資料では見つかっていません'}</dd></div>
                          {r.note && <div><dt>補足</dt><dd>{r.note}</dd></div>}
                        </dl>
                        <label className="check">
                          <input type="checkbox" checked={!!originals[r.id]} onChange={(e) => onOriginal(r.id, e.target.checked)} />
                          規格の原本と照合した(このブラウザにだけ、日付と一緒に保存します)
                        </label>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
