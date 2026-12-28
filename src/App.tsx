import { useEffect, useRef, useState } from 'react';
import { EMPTY, IDS, intact, load, parse, serialize, store, STORAGE_KEY, type ProtocolId, type Saved } from './core/save';
import type { Config } from './core/types';
import { CAN_BENCH } from './practice/can';
import { LIN_BENCH } from './practice/lin';
import { SENT_BENCH } from './practice/sent';
import { NAMES, PROTOCOLS } from './protocols';
import { Basics } from './ui/Basics';
import { HelpDialog } from './ui/Help';
import { Lab, type Start } from './ui/Lab';
import { Lessons, Quizzes, Reference } from './ui/Learn';
import { Practice } from './ui/Practice';

type View = 'basics' | 'lab' | 'lesson' | 'quiz' | 'practice' | 'reference';
const VIEWS: [View, string][] = [['basics', '基礎'], ['lab', '実験'], ['lesson', 'レッスン'], ['quiz', 'クイズ'], ['practice', 'テスト体験'], ['reference', '比較・用語']];
/** 方式によらない画面 */
const common = (v: View) => v === 'basics' || v === 'reference';
/** テスト体験と、その記録を入れる項目 */
const BENCHES = {
  sent: { bench: SENT_BENCH, slot: 'practice' },
  lin: { bench: LIN_BENCH, slot: 'practiceLin' },
  can: { bench: CAN_BENCH, slot: 'practiceCan' },
} as const;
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

  /** ほかのタブから受け取った記録。書き戻すと、向こうの新しい変更を消すことがある */
  const received = useRef<Saved | null>(null);

  useEffect(() => {
    if (saved !== received.current) setKept(store(saved));
  }, [saved]);
  // 別のタブで変わった記録を取り込む。古いままだと、次の保存で相手の変更を消してしまう
  useEffect(() => {
    const take = (next: Saved | null) => {
      if (!next) return;
      received.current = next;
      setSaved(next);
    };
    const onStorage = (e: StorageEvent) => e.key === STORAGE_KEY && e.newValue && take(parse(e.newValue));
    const onShow = (e: PageTransitionEvent) => e.persisted && take(load());
    window.addEventListener('storage', onStorage);
    window.addEventListener('pageshow', onShow);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pageshow', onShow);
    };
  }, []);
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
    const text = await file.text();
    const data = intact(text) ? parse(text) : null;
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
          {IDS.map((x) => <button key={x} aria-pressed={x === id && !common(view)} onClick={() => go(x, common(view) ? 'lab' : view)}>{NAMES[x]}</button>)}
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
              if (confirm('学習の進み具合、テスト体験の記録、原本との照合の記録、入力した設定をすべて消します。元に戻せません。')) {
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

      {view === 'reference' ? <Reference /> : view === 'basics' ? (
        <Basics done={saved.lessons} onDone={(x) => add('lessons', x)} onNext={() => { go('sent', 'lesson'); window.scrollTo({ top: 0 }); }} />
      ) : !protocol ? (
        <main className="panel soon"><h2>{NAMES[id]}は準備中です</h2><p>できあがった方式から順に公開しています。</p></main>
      ) : view === 'practice' ? (
        id !== 'canfd' ? (
          <Practice key={`${id}-${start.key}`} bench={BENCHES[id].bench} value={saved[BENCHES[id].slot]} onChange={(p) => setSaved((s) => ({ ...s, [BENCHES[id].slot]: p }))} />
        ) : (
          <main className="panel soon">
            <h2>{NAMES[id]}のテスト体験は準備中です</h2>
            <p>いまは、SENT、LIN、CANのテスト体験を使えます。CAN FDの受信の考え方は、CANとほとんど同じです。</p>
            <div className="choices">{(['sent', 'lin', 'can'] as const).map((x) => <button key={x} onClick={() => go(x, 'practice')}>{NAMES[x]}のテスト体験を開く</button>)}</div>
          </main>
        )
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
