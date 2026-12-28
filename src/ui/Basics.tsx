import { useState } from 'react';
import { bitUs, evenParity, lineVolts, lostBits, sure, WAVE_SAMPLE, type LineState } from '../core/basics';
import { bin, hex, num } from '../core/wave';
import { BASICS, type Basic } from '../data';
import Wave from './Wave';

export function Basics({ done, onDone, onNext }: { done: string[]; onDone: (id: string) => void; onNext: () => void }) {
  const [index, setIndex] = useState(() => Math.max(0, BASICS.findIndex((l) => !done.includes(l.id))));
  const lesson = BASICS[index];
  const last = index === BASICS.length - 1;
  const go = (i: number) => {
    setIndex(i);
    window.scrollTo({ top: 0 });
  };
  return (
    <main className="learn basics">
      <nav aria-label="基礎の一覧">
        {BASICS.map((l, i) => <button key={l.id} aria-pressed={i === index} onClick={() => go(i)}>{done.includes(l.id) ? '✔ ' : ''}{i + 1}. {l.title}</button>)}
        <p className="muted">読み終えた数 {BASICS.filter((l) => done.includes(l.id)).length} / {BASICS.length}</p>
      </nav>
      <article className="panel" key={lesson.id}>
        <h2>{lesson.title}</h2>
        {lesson.parts.map((p) => {
          const Widget = p.widget && WIDGETS[p.widget];
          return (
            <section key={p.title}>
              <h3>{p.title}</h3>
              {p.body.map((b) => <p key={b}>{b}</p>)}
              {p.points && <ul>{p.points.map((x) => <li key={x}>{x}</li>)}</ul>}
              {Widget && <div className="widget" role="group" aria-label={p.title}><Widget /></div>}
            </section>
          );
        })}
        <section className="tests">
          <h3>確認問題</h3>
          {lesson.questions.map((q) => <Question key={q.question} q={q} />)}
        </section>
        <div className="next">
          <button className="primary" onClick={() => { onDone(lesson.id); if (last) onNext(); else go(index + 1); }}>{last ? '読み終えて、SENTのレッスンへ' : '読み終えて次へ'}</button>
          {done.includes(lesson.id) && <span className="pass">✔ 読み終えています</span>}
        </div>
      </article>
    </main>
  );
}

function Question({ q }: { q: Basic['questions'][number] }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const right = answer === q.answer;
  return (
    <div className="question" role="group" aria-label={q.question}>
      <p className="goal">{q.question}</p>
      <div className="choices">{q.choices.map((c) => <button key={c} aria-pressed={answer === c} onClick={() => setAnswer(c)}>{c}</button>)}</div>
      {answer !== null && <p role="alert"><span className={right ? 'pass' : 'error'}>{right ? '○ 正解です。' : '× ちがいます。上の説明を見て、もう一度選んでください。'}</span>{right && q.explain}</p>}
    </div>
  );
}

/** 0と1を切り替えるボタンの並び */
function Bits({ bits, names, onFlip }: { bits: number[]; names: (i: number) => string; onFlip: (i: number) => void }) {
  return <div className="bits">{bits.map((b, i) => <button key={i} aria-pressed={!!b} aria-label={`${names(i)}: ${b}`} onClick={() => onFlip(i)}>{b}<small>{names(i)}</small></button>)}</div>;
}
const flip = (bits: number[], i: number) => bits.map((b, k) => (k === i ? 1 - b : b));

const HOME: [number, number] = [0, WAVE_SAMPLE.end];
const WaveBox = () => <div className="bench"><Wave signal={WAVE_SAMPLE} segments={[]} home={HOME} unit={{ name: 'ms', us: 1000 }} labels={false} /></div>;

function BitsBox() {
  const [bits, setBits] = useState([0, 1, 0, 0, 1, 0, 1, 0]);
  const value = bits.reduce((a, b) => a * 2 + b, 0);
  const on = bits.flatMap((b, i) => (b ? [128 >> i] : []));
  return (
    <>
      <Bits bits={bits} names={(i) => String(128 >> i)} onFlip={(i) => setBits(flip(bits, i))} />
      <p role="status">2進数 {bin(value >> 4, 4)} {bin(value & 15, 4)} = 16進数 <strong>{hex(value)}</strong> = 10進数 <strong>{value}</strong></p>
      <p className="muted">{on.length ? `${on.join(' + ')} = ${value}` : 'すべて0なので、0です'}</p>
    </>
  );
}

function DriftBox() {
  const [speed, setSpeed] = useState(19200);
  const [off, setOff] = useState(2);
  const us = bitUs(speed);
  const lost = lostBits(off);
  return (
    <>
      <label>速さ
        <select aria-label="速さ" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
          {[9600, 19200, 125000, 500000].map((s) => <option key={s} value={s}>{s / 1000}kbit/s</option>)}
        </select>
      </label>
      <label>送る側の1bitのずれ <input type="range" aria-label="ずれ" min={-10} max={10} step={0.5} value={off} onChange={(e) => setOff(Number(e.target.value))} /> {off > 0 ? '+' : ''}{off}%</label>
      <p role="status">
        1bitは {num(us)}us。ずれた時計では {num(us * (1 + off / 100))}us です。10個目のbitを読むときには、約{num(Math.abs(lost), 3)}bitぶんずれます。
        {Math.abs(lost) < 0.5 ? <span className="pass"> 半bitより小さいので、読めます。</span> : <span className="error"> 半bitを超え、となりのbitを読んでしまいます。</span>}
      </p>
      <p className="muted">10個目のbitの真ん中は、始まりから9.5bitの所です。9.5 × ずれ で求めます。</p>
    </>
  );
}

const SENT_BITS = [1, 0, 1, 1];
function ParityBox() {
  const sent = [...SENT_BITS, evenParity(SENT_BITS)];
  const [got, setGot] = useState(sent);
  const ones = got.filter(Boolean).length;
  const changed = got.filter((b, i) => b !== sent[i]).length;
  return (
    <>
      <p>送ったbit: {SENT_BITS.join(' ')} とパリティ {sent[4]}</p>
      <Bits bits={got} names={(i) => (i < 4 ? `データ${i + 1}` : 'パリティ')} onFlip={(i) => setGot(flip(got, i))} />
      <p role="status">
        届いた1の数は{ones}個、化けたのは{changed}個です。
        {ones % 2 ? <span className="pass"> 奇数なので、誤りだと分かります。</span> : changed ? <span className="error"> 偶数なので、誤りに気付けません。</span> : ' 偶数なので、正しいと判断します。'}
      </p>
      <button onClick={() => setGot(sent)}>化けを元に戻す</button>
    </>
  );
}

const LINE: [LineState, string][] = [['ok', '正常'], ['open', '断線'], ['gnd', 'GNDへの短絡'], ['power', '5Vへの短絡']];
function LineBox() {
  const [low, setLow] = useState(false);
  const [state, setState] = useState<LineState>('ok');
  const volts = lineVolts(low, state);
  return (
    <>
      <div className="choices" role="group" aria-label="送る側の動き">
        <button aria-pressed={!low} onClick={() => setLow(false)}>線を離す(High)</button>
        <button aria-pressed={low} onClick={() => setLow(true)}>GNDにつなぐ(Low)</button>
      </div>
      <div className="choices" role="group" aria-label="線の状態">{LINE.map(([k, name]) => <button key={k} aria-pressed={state === k} onClick={() => setState(k)}>{name}</button>)}</div>
      <p role="status">受信側に見える電圧: <strong>{volts}V({volts ? 'High' : 'Low'})</strong>{state !== 'ok' && '。送る側の動きを変えても、変わりません'}</p>
    </>
  );
}

function ErrorBox() {
  const [tenths, setTenths] = useState(995);
  const v = tenths / 10;
  const result = sure(v, 100, 1);
  return (
    <>
      <label>測定値 <input type="range" aria-label="測定値" min={970} max={1030} step={1} value={tenths} onChange={(e) => setTenths(Number(e.target.value))} /> {v.toFixed(1)}us</label>
      <p role="status">
        本当の値は {(v - 1).toFixed(1)}〜{(v + 1).toFixed(1)}us のどこかです。上限100usに対して、
        <strong className={result === 'pass' ? 'pass' : result === 'fail' ? 'error' : undefined}>{{ pass: '合格と言えます', fail: '不合格と言えます', unsure: 'どちらとも言い切れません' }[result]}</strong>。
      </p>
    </>
  );
}

const WIDGETS = { wave: WaveBox, bits: BitsBox, drift: DriftBox, parity: ParityBox, line: LineBox, error: ErrorBox };
