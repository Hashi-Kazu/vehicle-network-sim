import { useEffect, useMemo, useState } from 'react';
import text from '../data/practice.json';
import { BUG_IDS, BUILDS, final, KINDS, kills, run, same, send, STATES, type BugId, type Log, type Output, type Row, type State } from '../practice/ecu';
import { editCase, expected, LIMITS, nextId, removeCase, START, validTemp, validTick, type Case, type Practice as Record_, type Result } from '../practice/record';
import Wave from './Wave';

const STEPS = ['仕事の流れ', '仕様を読む', 'テストを設計する', '実行して判定する', '不具合を報告する', '振り返る'];
const show = (o: Output) => `${o.temp.toFixed(1)}℃、${STATES[o.state]}`;
const kindName = (k: Row['kind']) => KINDS.find(([x]) => x === k)![1];
const steps = (c: Case) => [...(c.tick ? [`1 tickを、公称値から${c.tick > 0 ? '+' : ''}${c.tick}%ずらす`] : []), ...c.rows.map((r) => `${kindName(r.kind)}のフレーム(値${r.value})を${r.count}回送る`)];
const title = (c: Case) => c.title.trim() || '名前なし';
const VERDICT = { pass: '合格', fail: '不合格' };

interface Props {
  value: Record_ | undefined;
  onChange: (next: Record_) => void;
}

export function Practice({ value = START, onChange }: Props) {
  const p = value;
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState(p.cases[0]?.id ?? 0);
  const build = BUILDS.find((b) => b.id === p.build)!;
  const results = p.results[build.id] ?? {};
  const current = p.cases.find((c) => c.id === picked) ?? p.cases[0];
  const go = (i: number) => {
    setStep(i);
    window.scrollTo({ top: 0 });
  };
  const setResult = (id: number, r: Partial<Result>) => onChange({
    ...p, results: { ...p.results, [build.id]: { ...results, [id]: { ...(results[id] ?? { verdict: null, spec: '', summary: '' }), ...r } } },
  });
  const failed = p.cases.filter((c) => results[c.id]?.verdict === 'fail');

  return (
    <main className="learn practice">
      <nav aria-label="テスト体験の手順">
        {STEPS.map((s, i) => <button key={s} aria-pressed={i === step} onClick={() => go(i)}>{i + 1}. {s}</button>)}
        <label className="target">テスト対象
          <select aria-label="テスト対象" value={build.id} onChange={(e) => onChange({ ...p, build: e.target.value })}>
            {BUILDS.map((b) => <option key={b.id} value={b.id}>ECU {b.name}</option>)}
          </select>
        </label>
        <p className="muted">テスト {p.cases.length}件、判定済み {p.cases.filter((c) => results[c.id]?.verdict).length}件</p>
      </nav>
      <article className="panel">
        <h2>{STEPS[step]}</h2>
        {step === 0 && <Flow />}
        {step === 1 && <><p>これが、テストの根拠になる仕様です。「正しい動き」は、すべてここから決めます。</p><Specs /></>}
        {step > 1 && step < 5 && <details className="book"><summary>仕様を開く</summary><Specs /></details>}
        {step === 2 && <Design p={p} current={current} onPick={setPicked} onChange={onChange} />}
        {step === 3 && (
          <>
            <p>テストを選んで実行し、ECUの結果を期待結果と比べて、自分で合否を付けます。</p>
            <Picker p={p} current={current} onPick={setPicked} results={results} />
            {current && <Execute key={`${build.id}-${current.id}`} c={current} bugs={build.bugs} result={results[current.id]} onResult={(r) => setResult(current.id, r)} onDesign={() => go(2)} />}
          </>
        )}
        {step === 4 && <Reports cases={failed} bugs={build.bugs} name={build.name} results={results} onResult={setResult} />}
        {step === 5 && <Review key={build.id} p={p} bugs={build.bugs} name={build.name} results={results} />}
        {step < STEPS.length - 1 && <div className="next"><button className="primary" onClick={() => go(step + 1)}>次へ: {STEPS[step + 1]}</button></div>}
      </article>
    </main>
  );
}

function Flow() {
  return (
    <>
      {text.intro.map((t) => <p key={t}>{t}</p>)}
      <section>
        <h3>進め方</h3>
        <ol>{text.flow.map((f) => <li key={f.title}><strong>{f.title}</strong>: {f.text}</li>)}</ol>
      </section>
      <section className="wide">
        <h3>使う道具とつなぎ方</h3>
        <p>信号発生器 → SENTの信号線(途中をオシロスコープで見る) → ECU → モニター、の順につなぎます。この画面が、4つの役目を代わりに行います。</p>
        <ul className="benchmap">{text.bench.map((b) => <li key={b.name}><strong>{b.name}</strong>{b.text}</li>)}</ul>
      </section>
    </>
  );
}

const Specs = () => <dl className="specs">{text.specs.map((s) => <div key={s.id}><dt>{s.id} {s.title}</dt><dd>{s.text}</dd></div>)}</dl>;

function Picker({ p, current, onPick, results }: { p: Record_; current?: Case; onPick: (id: number) => void; results?: Record<string, Result> }) {
  if (!p.cases.length) return <p className="muted">テストがありません。「テストを設計する」で足してください。</p>;
  return (
    <div className="choices" role="group" aria-label="テストの一覧">
      {p.cases.map((c) => {
        const v = results?.[c.id]?.verdict;
        return <button key={c.id} aria-pressed={c.id === current?.id} onClick={() => onPick(c.id)}>T{c.id} {title(c)}{results && <small>{v ? VERDICT[v] : '未判定'}</small>}</button>;
      })}
    </div>
  );
}

/** 打っている途中の文字は残し、正しい数になったときだけ伝える */
function NumberBox({ label, value, valid, unit, help, onChange, onEmpty }: { label: string; value: number | null; valid: (v: number) => boolean; unit?: string; help: string; onChange: (v: number) => void; onEmpty?: () => void }) {
  const [draft, setDraft] = useState(value === null ? '' : String(value));
  const parse = (s: string) => {
    const t = s.normalize('NFKC').replace(/[−ー]/g, '-').trim();
    const v = t === '' ? NaN : Number(t);
    return Number.isFinite(v) && valid(v) ? v : null;
  };
  // 外で値が変わったとき(別のタブなど)だけ合わせる
  useEffect(() => setDraft((d) => (parse(d) === value ? d : value === null ? '' : String(value))), [value]);
  const bad = parse(draft) === null && !(onEmpty && draft.trim() === '');
  return (
    <div className="field">
      <label>{label}
        <input
          type="text" aria-label={label} value={draft} aria-invalid={bad}
          onChange={(e) => {
            setDraft(e.target.value);
            const v = parse(e.target.value);
            if (v !== null) onChange(v);
            else if (e.target.value.trim() === '') onEmpty?.();
          }}
          onBlur={() => bad && setDraft(value === null ? '' : String(value))}
        />{unit}
      </label>
      {bad && <small className="error" role="alert">{help}</small>}
    </div>
  );
}

function Design({ p, current, onPick, onChange }: { p: Record_; current?: Case; onPick: (id: number) => void; onChange: (p: Record_) => void }) {
  const [hints, setHints] = useState(0);
  const add = (from?: Case) => {
    const id = nextId(p);
    onChange({ ...p, cases: [...p.cases, from ? { ...from, id, title: `${title(from)}の写し`.slice(0, 80) } : { id, title: '', rows: [{ kind: 'ok', count: 1, value: 650 }], tick: 0, temp: null, state: 'ok' }] });
    onPick(id);
  };
  const full = p.cases.length >= LIMITS.cases;
  const c = current;
  const edit = (next: Partial<Case>) => c && onChange(editCase(p, { ...c, ...next }));
  const row = (i: number, next: Partial<Row>) => edit({ rows: c!.rows.map((r, k) => (k === i ? { ...r, ...next } : r)) });
  const ran = c && Object.values(p.results).some((r) => r[c.id]);
  return (
    <>
      <p>「何を送るか」と「どうなるはずか」を、テスト1件ごとに決めます。T1は見本です。期待結果は、ECUを動かす前に、仕様から求めます。</p>
      <Picker p={p} current={c} onPick={onPick} />
      <div className="choices">
        <button disabled={full} onClick={() => add()}>テストを足す</button>
        {c && <button disabled={full} onClick={() => add(c)}>写しを作る</button>}
        {c && <button onClick={() => { if (!ran || confirm(`T${c.id} と、その実行結果を消します。`)) onChange(removeCase(p, c.id)); }}>T{c.id} を消す</button>}
      </div>
      {full && <p className="muted">テストは{LIMITS.cases}件までです。</p>}
      {c && (
        <section className="case" aria-label={`T${c.id} の内容`} key={c.id}>
          <label className="wide">テストの名前 <input type="text" maxLength={80} placeholder="例: 上限ちょうどの温度を受け取る" value={c.title} onChange={(e) => edit({ title: e.target.value })} /></label>
          <h3>送る信号</h3>
          {c.rows.map((r, i) => (
            // 行を消したとき、打ちかけの文字がほかの行に残らないよう、行数も鍵に入れる
            <div className="row" key={`${c.rows.length}-${i}`} role="group" aria-label={`${i + 1}行目`}>
              <span>{i + 1}.</span>
              <select aria-label="フレームの種類" value={r.kind} onChange={(e) => row(i, { kind: e.target.value as Row['kind'] })}>
                {KINDS.map(([k, name]) => <option key={k} value={k}>{name}</option>)}
              </select>
              <NumberBox label="値" value={r.value} valid={(v) => Number.isInteger(v) && v >= 0 && v <= LIMITS.value} help={`0〜${LIMITS.value}の整数`} onChange={(v) => row(i, { value: v })} />
              <NumberBox label="回数" value={r.count} valid={(v) => Number.isInteger(v) && v >= 1 && v <= LIMITS.count} help={`1〜${LIMITS.count}の整数`} unit="回" onChange={(v) => row(i, { count: v })} />
              {c.rows.length > 1 && <button aria-label={`${i + 1}行目を消す`} onClick={() => edit({ rows: c.rows.filter((_, k) => k !== i) })}>消す</button>}
            </div>
          ))}
          <div className="choices"><button disabled={c.rows.length >= LIMITS.rows} onClick={() => edit({ rows: [...c.rows, { ...c.rows.at(-1)! }] })}>続けて送る信号を足す</button></div>
          <NumberBox label="tickのずれ" value={c.tick} valid={validTick} help={`−${LIMITS.tick}〜${LIMITS.tick}、0.5きざみ`} unit="%" onChange={(v) => edit({ tick: v })} />
          <h3>期待結果(最後のフレームの後)</h3>
          <div className="row">
            <NumberBox label="温度" value={c.temp} valid={validTemp} help="数字で入力" unit="℃" onChange={(v) => edit({ temp: v })} onEmpty={() => edit({ temp: null })} />
            <label>状態
              <select aria-label="状態" value={c.state} onChange={(e) => edit({ state: e.target.value as State })}>
                {Object.entries(STATES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}
              </select>
            </label>
          </div>
          {ran && <p className="muted">実行済みです。信号か期待結果を変えると、このテストの結果は消え、実行し直しになります。</p>}
        </section>
      )}
      <section>
        <h3>テストの考え方</h3>
        {text.hints.slice(0, hints).map((h, i) => <p key={h}>ヒント{i + 1}: {h}</p>)}
        {hints < text.hints.length && <button onClick={() => setHints(hints + 1)}>ヒントを見る</button>}
      </section>
    </>
  );
}

function Execute({ c, bugs, result, onResult, onDesign }: { c: Case; bugs: BugId[]; result?: Result; onResult: (r: Partial<Result>) => void; onDesign: () => void }) {
  const want = expected(c);
  const tx = useMemo(() => send(c), [c]);
  const logs = useMemo(() => run(c, bugs), [c, bugs]);
  const [frame, setFrame] = useState(0);
  const at = Math.min(frame, tx.frames.length - 1);
  const shown = tx.frames[at];
  const plan = c.rows.flatMap((r) => Array.from({ length: r.count }, () => r));
  const length = shown.end - shown.start;
  return (
    <section className="wide case" aria-label={`T${c.id} の実行`}>
      <h3>T{c.id} {title(c)}</h3>
      <ol>{steps(c).map((s, i) => <li key={i}>{s}</li>)}</ol>
      {!want ? (
        <><p className="error">期待結果の温度が空です。実行する前に決めてください。</p><button onClick={onDesign}>設計に戻る</button></>
      ) : !result ? (
        <><p>期待結果: <strong>{show(want)}</strong></p><button className="primary" onClick={() => onResult({})}>実行する</button></>
      ) : (
        <>
          <dl className="compare2" data-testid="outcome">
            <div><dt>期待結果</dt><dd>{show(want)}</dd></div>
            <div><dt>実際の結果</dt><dd>{show(logs.at(-1)!)}</dd></div>
          </dl>
          <div className="choices" role="group" aria-label="合否">
            {(['pass', 'fail'] as const).map((v) => <button key={v} aria-pressed={result.verdict === v} onClick={() => onResult({ verdict: v })}>{VERDICT[v]}</button>)}
          </div>
          <p className="muted">不合格のときは、期待結果の求め方が仕様と合っているかも見直します。送った信号が狙いどおりかは、下の波形で確かめられます。</p>
          <h3>モニターの記録</h3>
          <div className="scroller">
            <table>
              <thead><tr><th>フレーム</th><th>送った信号</th><th>温度</th><th>状態</th></tr></thead>
              <tbody>
                {logs.map((l, i) => (
                  <tr key={i} className={i === at ? 'on' : ''}>
                    <td><button aria-pressed={i === at} aria-label={`${i + 1}番目のフレームの波形を見る`} onClick={() => setFrame(i)}>{i + 1}</button></td>
                    <td>{kindName(plan[i].kind)}(値{plan[i].value})</td><td>{l.temp.toFixed(1)}℃</td><td>{STATES[l.state]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <h3>オシロスコープ({at + 1}番目のフレーム)</h3>
          <div className="bench">
            <Scope key={at} tx={tx} at={at} home={[shown.start - length * 0.04, shown.start + length * 1.04]} />
          </div>
        </>
      )}
    </section>
  );
}

function Scope({ tx, at, home }: { tx: ReturnType<typeof send>; at: number; home: [number, number] }) {
  const [selected, setSelected] = useState<string | null>(null);
  return <Wave signal={tx.signal} segments={tx.frames[at].segments} home={home} unit={{ name: 'tick', us: 3 }} selected={selected} onSelect={setSelected} />;
}

function Reports({ cases, bugs, name, results, onResult }: { cases: Case[]; bugs: BugId[]; name: string; results: Record<string, Result>; onResult: (id: number, r: Partial<Result>) => void }) {
  if (!cases.length) return <p>まだ、不合格にしたテストがありません。不合格があれば、ここで報告を書きます。すべて合格なら、「振り返る」へ進んでください。</p>;
  return (
    <>
      <p>読んだ人が、同じことをもう一度起こせるように書きます。手順と結果は記録から写してあります。根拠の仕様と、何が起きたかの要約を足してください。</p>
      <p className="muted">原因の推測は、事実と分けて書きます。「CRCの処理が悪い」ではなく「CRC不一致のフレームの後、温度が変わった」のように、見えたことを書きます。</p>
      {cases.map((c) => (
        <section key={c.id} className="wide case" aria-label={`T${c.id} の報告`}>
          <h3>T{c.id} {title(c)}</h3>
          <label className="wide">要約 <input type="text" maxLength={200} placeholder="どんな条件で、何が起きたか" value={results[c.id].summary} onChange={(e) => onResult(c.id, { summary: e.target.value })} /></label>
          <label>根拠の仕様
            <select aria-label="根拠の仕様" value={results[c.id].spec} onChange={(e) => onResult(c.id, { spec: e.target.value })}>
              <option value="">選んでください</option>
              {text.specs.map((s) => <option key={s.id} value={s.id}>{s.id} {s.title}</option>)}
            </select>
          </label>
          <dl className="compare2">
            <div><dt>テスト対象</dt><dd>ECU {name}</dd></div>
            <div><dt>手順</dt><dd><ol>{steps(c).map((s, i) => <li key={i}>{s}</li>)}</ol></dd></div>
            <div><dt>期待</dt><dd>{show(expected(c)!)}</dd></div>
            <div><dt>実際</dt><dd>{show(final(c, bugs))}</dd></div>
          </dl>
        </section>
      ))}
    </>
  );
}

function Review({ p, bugs, name, results }: { p: Record_; bugs: BugId[]; name: string; results: Record<string, Result> }) {
  const [open, setOpen] = useState(false);
  const [retest, setRetest] = useState(false);
  const rows = useMemo(() => p.cases.map((c) => {
    const log = run(c, []);
    const right: Log = log.at(-1)!;
    const actual = final(c, bugs);
    return { c, log, right, actual, kills: kills(c), want: expected(c) };
  }), [p.cases, bugs]);
  const done = rows.filter((r) => results[r.c.id]?.verdict);
  /** 期待結果が仕様どおりで、実際との違いを不合格にできたテスト */
  const caught = (r: (typeof rows)[number]) => results[r.c.id]?.verdict === 'fail' && !!r.want && same(r.want, r.right) && !same(r.actual, r.right);
  const foundBy = (b: BugId) => done.filter((r) => caught(r) && r.kills.includes(b));
  if (!done.length) return <p>判定したテストがまだありません。「実行して判定する」で合否を付けると、ここで答え合わせができます。</p>;
  const found = bugs.filter((b) => foundBy(b).length);
  return (
    <>
      <p>ECU {name}で判定したテストは{done.length}件です。答えを見る前に、「仕様の数字と動きを、すべて試したか」を自分で確かめてください。</p>
      {!open ? <button className="primary" onClick={() => setOpen(true)}>答え合わせをする</button> : (
        <>
          <section className="wide" aria-label="不具合の答え">
            <h3>{name}の不具合</h3>
            {!bugs.length ? <p>この版に、不具合はありません。仕様どおりの動きを不合格にしていないかを、下の表で確かめてください。</p> : (
              <>
                <p><strong>{bugs.length}件のうち、{found.length}件を見つけました。</strong></p>
                <ul>
                  {bugs.map((b) => {
                    const by = foundBy(b);
                    const wrong = by.filter((r) => results[r.c.id].spec && !r.kills.some((k) => text.bugs[k].spec === results[r.c.id].spec));
                    return (
                      <li key={b}>
                        <span className={by.length ? 'pass' : 'error'}>{by.length ? '見つけた' : '見逃した'}</span> {text.bugs[b].bug}({text.bugs[b].spec})。
                        {by.length ? `${by.map((r) => `T${r.c.id}`).join('、')}で分かります。` : `見つけ方: ${text.bugs[b].how}`}
                        {wrong.length > 0 && ` ${wrong.map((r) => `T${r.c.id}`).join('、')}の報告は、根拠の仕様が違います。`}
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </section>
          <section className="wide" aria-label="テストごとの答え">
            <h3>期待結果と合否</h3>
            {done.map((r) => {
              const wantRight = same(r.want!, r.right);
              const verdictRight = (results[r.c.id].verdict === 'pass') === same(r.want!, r.actual);
              return (
                <details key={r.c.id}>
                  <summary>T{r.c.id} {title(r.c)}: 期待結果 <span className={wantRight ? 'pass' : 'error'}>{wantRight ? '仕様どおり' : '仕様と違う'}</span>、合否 <span className={verdictRight ? 'pass' : 'error'}>{verdictRight ? '正しい' : '違う'}</span></summary>
                  <p>{wantRight ? '' : `あなたの期待結果は${show(r.want!)}ですが、仕様では${show(r.right)}です。`}{verdictRight ? '' : `期待結果(${show(r.want!)})と実際の結果(${show(r.actual)})は、${same(r.want!, r.actual) ? '同じなので合格' : '違うので不合格'}です。`}仕様どおりのECUの動き:</p>
                  <ol>{r.log.map((l, i) => <li key={i}>{l.note}({show(l)})</li>)}</ol>
                </details>
              );
            })}
          </section>
          <section className="wide" aria-label="テストの抜け">
            <h3>テストの抜け</h3>
            <p>この仕様で試したい観点です。○は、判定したテストで確かめられているもの。この版に不具合が無い観点も、次の版では壊れるかもしれません。</p>
            <ul className="views">
              {BUG_IDS.map((b) => {
                const by = done.filter((r) => r.kills.includes(b) && same(r.want!, r.right));
                return <li key={b}><strong className={by.length ? 'pass' : 'error'}>{by.length ? '○' : '—'}</strong> {text.bugs[b].spec} {text.bugs[b].view}{by.length ? `(${by.map((r) => `T${r.c.id}`).join('、')})` : `。例: ${text.bugs[b].how}`}</li>;
              })}
            </ul>
          </section>
          <section className="wide" aria-label="再テスト">
            <h3>直った版でやり直す</h3>
            <p>開発から、直した版が届いたとします。不合格だったテストをやり直すのが確認テスト、ほかのテストもやり直して、直したことで壊れた所が無いかを見るのが回帰テストです。</p>
            {!retest ? <button onClick={() => setRetest(true)}>すべてのテストをやり直す</button> : (
              <div className="scroller">
                <table>
                  <thead><tr><th>テスト</th><th>期待</th><th>直った版</th><th>結果</th></tr></thead>
                  <tbody>{done.map((r) => <tr key={r.c.id}><td>T{r.c.id}</td><td>{show(r.want!)}</td><td>{show(r.right)}</td><td>{same(r.want!, r.right) ? <span className="pass">合格</span> : <span className="error">不合格。期待を見直す</span>}</td></tr>)}</tbody>
                </table>
              </div>
            )}
          </section>
          <p>作ったテストは残ります。テスト対象をほかの試作に変えて、同じテストで不具合が見つかるかを試してください。</p>
        </>
      )}
    </>
  );
}
