import { useMemo, useState } from 'react';
import type { Config, Protocol, Run } from '../core/types';
import { COMPARISON, GLOSSARY, LESSONS, QUIZZES, type Quiz } from '../data';
import { useRun, type Start } from './Lab';
import Wave from './Wave';

export function Lessons({ protocol, done, onDone, onTry }: { protocol: Protocol; done: string[]; onDone: (id: string) => void; onTry: (s: Start) => void }) {
  const list = LESSONS[protocol.id];
  const [index, setIndex] = useState(() => Math.max(0, list.findIndex((l) => !done.includes(l.id))));
  const lesson = list[index];
  const go = (i: number) => {
    setIndex(i);
    window.scrollTo({ top: 0 });
  };
  return (
    <main className="learn">
      <nav aria-label="レッスンの一覧">
        {list.map((l, i) => <button key={l.id} aria-pressed={i === index} onClick={() => go(i)}>{done.includes(l.id) ? '✔ ' : ''}{i + 1}. {l.title}</button>)}
        <p className="muted">読み終えた数 {list.filter((l) => done.includes(l.id)).length} / {list.length}</p>
      </nav>
      <article className="panel">
        <h2>{lesson.title}</h2>
        {lesson.parts.map((p) => (
          <section key={p.title}>
            <h3>{p.title}</h3>
            {p.body.map((b) => <p key={b}>{b}</p>)}
            {p.points && <ul>{p.points.map((x) => <li key={x}>{x}</li>)}</ul>}
            {p.try && (
              <button onClick={() => onTry({ config: p.try!.config ?? {}, fault: p.try!.fault ?? null, sequence: p.try!.sequence, message: p.try!.message })}>試す: {p.try.label}</button>
            )}
          </section>
        ))}
        <section className="tests">
          <h3>テストの視点</h3>
          {lesson.tests.map((t) => (
            <div key={t.title}>
              <h4>{t.title}</h4>
              <ul>{t.items.map((x) => <li key={x}>{x}</li>)}</ul>
            </div>
          ))}
        </section>
        <div className="next">
          <button className="primary" onClick={() => { onDone(lesson.id); if (index < list.length - 1) go(index + 1); }}>
            {index < list.length - 1 ? '読み終えて次へ' : '読み終えた'}
          </button>
          {done.includes(lesson.id) && <span className="pass">✔ 読み終えています</span>}
        </div>
      </article>
    </main>
  );
}

export function Quizzes({ protocol, done, onDone }: { protocol: Protocol; done: string[]; onDone: (id: string) => void }) {
  const list = QUIZZES[protocol.id];
  const [index, setIndex] = useState(() => Math.max(0, list.findIndex((q) => !done.includes(q.id))));
  const quiz = list[index];
  return (
    <main className="learn">
      <nav aria-label="クイズの一覧">
        {(['read', 'fault'] as const).map((kind) => (
          <div key={kind}>
            <h2>{kind === 'read' ? '波形を読む' : '異常を当てる'}</h2>
            {list.map((q, i) => q.kind === kind && <button key={q.id} aria-pressed={i === index} onClick={() => setIndex(i)}>{done.includes(q.id) ? '✔ ' : ''}{q.title}</button>)}
          </div>
        ))}
        <p className="muted">正解 {list.filter((q) => done.includes(q.id)).length} / {list.length}</p>
      </nav>
      <QuizView key={quiz.id} protocol={protocol} quiz={quiz} onDone={() => onDone(quiz.id)} onNext={index < list.length - 1 ? () => setIndex(index + 1) : null} />
    </main>
  );
}

function QuizView({ protocol, quiz, onDone, onNext }: { protocol: Protocol; quiz: Quiz; onDone: () => void; onNext: (() => void) | null }) {
  const [hints, setHints] = useState(0);
  const [answer, setAnswer] = useState<string | null>(null);
  const [frame, setFrame] = useState(quiz.frame ?? 0);
  const config = useMemo(() => ({ ...protocol.defaults, ...quiz.config }) as Config, [protocol, quiz]);
  const run = useMemo<Run>(() => ({ fault: quiz.fault ?? null, count: quiz.sequence ?? 1, from: quiz.sequence ? Math.min(3, quiz.sequence - 1) : 0, length: 1 }), [quiz]);
  const { tx } = useRun(protocol, config, run);
  const normal = useMemo(() => protocol.transmit(config, { fault: null, from: 0, length: 1, count: 1 }).frames[0], [protocol, config]);
  const shown = tx.frames[Math.min(frame, tx.frames.length - 1)];
  const length = Math.min(shown.end - shown.start, (normal.end - normal.start) * 1.6);
  const right = answer === quiz.answer;
  return (
    <article className="panel">
      <h2>{quiz.title}</h2>
      <p className="goal">{quiz.question}</p>
      <div className="bench">
        {tx.frames.length > 1 && (
          <div className="bar run">
            <div className="group">
              <button disabled={frame === 0} onClick={() => setFrame(frame - 1)}>前のフレーム</button>
              <button disabled={frame >= tx.frames.length - 1} onClick={() => setFrame(frame + 1)}>次のフレーム</button>
            </div>
            <span>{frame + 1} / {tx.frames.length}</span>
          </div>
        )}
        <Wave
          signal={tx.signal}
          segments={shown.segments}
          home={[shown.start - length * 0.04, shown.start + length * 1.04]}
          unit={{ name: protocol.unit.name, us: protocol.unit.us(config) }}
          labels={right}
        />
      </div>
      <div className="choices" role="group" aria-label="答え">
        {quiz.choices.map((c) => (
          <button key={c} aria-pressed={answer === c} onClick={() => { setAnswer(c); if (c === quiz.answer) onDone(); }}>{c}</button>
        ))}
      </div>
      {answer !== null && <p role="alert" className={right ? 'pass' : 'error'}>{right ? '○ 正解です。' : '× ちがいます。ヒントを見て、もう一度考えてみてください。'}</p>}
      {right ? <p>{quiz.explain}</p> : (
        <>
          {quiz.hints.slice(0, hints).map((h, i) => <p key={h}>ヒント{i + 1}: {h}</p>)}
          {hints < quiz.hints.length && <div><button onClick={() => setHints(hints + 1)}>ヒントを見る</button></div>}
        </>
      )}
      {right && onNext && <div><button className="primary" onClick={onNext}>次の問題へ</button></div>}
    </article>
  );
}

export function Reference() {
  const [query, setQuery] = useState('');
  const q = query.normalize('NFKC').trim().toLowerCase();
  const terms = GLOSSARY.filter((g) => !q || [g.term, g.en, g.text, g.where].some((t) => t.toLowerCase().includes(q)));
  return (
    <main className="learn single">
      <section className="panel" aria-label="4方式の比較">
        <h2>4方式の比較</h2>
        <div className="scroller">
          <table className="compare">
            <thead><tr><th>項目</th><th>SENT</th><th>LIN</th><th>CAN</th><th>CAN FD</th></tr></thead>
            <tbody>{COMPARISON.map((r) => <tr key={r.item}><th>{r.item}</th><td>{r.sent}</td><td>{r.lin}</td><td>{r.can}</td><td>{r.canfd}</td></tr>)}</tbody>
          </table>
        </div>
      </section>
      <section className="panel" aria-label="用語集">
        <h2>用語集</h2>
        <label>探す <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
        <dl className="terms">
          {terms.map((g) => <div key={g.term}><dt>{g.term}<small>{g.en}</small></dt><dd>{g.text}<small>{g.where}</small></dd></div>)}
        </dl>
        {!terms.length && <p className="muted">見つかりませんでした。</p>}
      </section>
    </main>
  );
}
