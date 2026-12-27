import { useEffect, useRef, useState } from 'react';
import { EMPTY, IDS, load, parse, serialize, store, type ProtocolId, type Saved } from './core/save';
import type { Config } from './core/types';
import { NAMES, PROTOCOLS } from './protocols';
import { HelpDialog } from './ui/Help';
import { Lab, type Start } from './ui/Lab';
import { Lessons, Quizzes, Reference } from './ui/Learn';

type View = 'lab' | 'lesson' | 'quiz' | 'reference';
const VIEWS: [View, string][] = [['lab', '実験'], ['lesson', 'レッスン'], ['quiz', 'クイズ'], ['reference', '比較・用語']];
const NOTICE = '学習用ツールであり、規格への適合を証明するものではありません';

/** 端末の時刻での日付 */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** URLの # の後ろで、方式と画面を選べるようにする */
const place = (): { id: ProtocolId; view: View } => {
  const [id, view] = location.hash.slice(1).split('/');
  return { id: IDS.includes(id as ProtocolId) ? (id as ProtocolId) : 'sent', view: VIEWS.some(([v]) => v === view) ? (view as View) : 'lab' };
};

export default function App() {
  const [saved, setSaved] = useState<Saved>(load);
  const [kept, setKept] = useState(true);
  const [{ id, view }, setPlace] = useState(place);
  const [start, setStart] = useState<{ key: number; value: Start | null }>({ key: 0, value: null });
  const [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const help = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const protocol = PROTOCOLS[id];

  useEffect(() => setKept(store(saved)), [saved]);
  useEffect(() => {
    const onHash = () => setPlace(place());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const go = (next: ProtocolId, to: View) => {
    location.hash = `${next}/${to}`;
    setPlace({ id: next, view: to });
    setMessage(null);
  };
  const setConfig = (c: Config) => setSaved((s) => ({ ...s, configs: { ...s.configs, [id]: c } }));
  const add = (key: 'lessons' | 'quizzes', item: string) => setSaved((s) => (s[key].includes(item) ? s : { ...s, [key]: [...s[key], item] }));

  const exportFile = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([serialize(saved)], { type: 'application/json' }));
    a.download = 'vehicle-network-sim.json';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const importFile = async (file: File) => {
    const data = parse(await file.text());
    if (!data) return setMessage({ bad: true, text: 'このファイルは読み込めません。このアプリで書き出したJSONを選んでください。いまの記録は変わっていません。' });
    setSaved(data);
    setStart((s) => ({ key: s.key + 1, value: null }));
    setMessage({ bad: false, text: '読み込みました。' });
  };

  return (
    <div className={view === 'lab' && protocol ? 'app' : 'app wide'}>
      <header className="top">
        <h1>車載ネットワーク<span>学習シミュレーター</span></h1>
        <div className="group" role="group" aria-label="通信方式">
          {IDS.map((x) => <button key={x} aria-pressed={x === id && view !== 'reference'} onClick={() => go(x, view === 'reference' ? 'lab' : view)}>{NAMES[x]}</button>)}
        </div>
        <div className="group" role="group" aria-label="画面">
          {VIEWS.map(([v, label]) => <button key={v} aria-pressed={v === view} onClick={() => go(id, v)}>{label}</button>)}
        </div>
        <div className="group end">
          <button onClick={() => help.current?.showModal()}>使い方</button>
          <button popoverTarget="menu">メニュー</button>
        </div>
        <div id="menu" ref={menu} popover="auto" className="menu">
          <button onClick={() => { menu.current?.hidePopover(); exportFile(); }}>記録をファイルに保存</button>
          <label className="file">
            記録のファイルを開く
            <input
              type="file"
              accept="application/json,.json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f);
                e.target.value = '';
                menu.current?.hidePopover();
              }}
            />
          </label>
          <hr />
          <button
            onClick={() => {
              menu.current?.hidePopover();
              if (confirm('学習の進み具合、原本との照合の記録、入力した設定をすべて消します。元に戻せません。')) {
                setSaved(EMPTY);
                setStart((s) => ({ key: s.key + 1, value: null }));
              }
            }}
          >記録をすべて消す</button>
        </div>
      </header>

      {(message || !kept) && (
        <p className="notice" role="alert">
          {message?.text ?? 'このブラウザでは自動保存できません。メニューの「記録をファイルに保存」を使ってください。'}
        </p>
      )}

      {view === 'reference' ? <Reference /> : !protocol ? (
        <main className="panel soon"><h2>{NAMES[id]}は準備中です</h2><p>できあがった方式から順に公開しています。いまは、SENT、LIN、CANを使えます。</p></main>
      ) : view === 'lesson' ? (
        <Lessons
          key={id}
          protocol={protocol}
          done={saved.lessons}
          onDone={(x) => add('lessons', x)}
          onTry={(s) => {
            setConfig({ ...protocol.defaults, ...s.config } as Config);
            setStart((k) => ({ key: k.key + 1, value: s }));
            go(id, 'lab');
            window.scrollTo({ top: 0 });
          }}
        />
      ) : view === 'quiz' ? <Quizzes key={id} protocol={protocol} done={saved.quizzes} onDone={(x) => add('quizzes', x)} /> : (
        <Lab
          key={`${id}-${start.key}`}
          protocol={protocol}
          config={saved.configs[id] ?? protocol.defaults}
          onConfig={setConfig}
          start={start.value}
          originals={saved.originals}
          onOriginal={(req, on) => setSaved((s) => {
            const { [req]: _, ...rest } = s.originals;
            return { ...s, originals: on ? { ...rest, [req]: today() } : rest };
          })}
        />
      )}
      <footer>{NOTICE}</footer>
      <HelpDialog ref={help} notice={NOTICE} />
    </div>
  );
}
