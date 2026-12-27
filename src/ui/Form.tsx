import { useEffect, useId, useState } from 'react';
import { validValue } from '../core/save';
import type { Config, Field, Protocol, Value } from '../core/types';

const show = (f: Field, v: Value) => {
  if (f.type === 'nibbles') return (v as number[]).join(' ');
  if (f.type === 'bytes') return (v as number[]).map((b) => b.toString(16).toUpperCase().padStart(2, '0')).join(' ');
  if (f.type === 'hex') return Number(v).toString(16).toUpperCase();
  return String(v);
};
const rule = (f: Field) => {
  if (f.type === 'nibbles') return `0〜15の数を、空白で区切って${f.min}〜${f.max}個入れてください。`;
  if (f.type === 'bytes') return `00〜FFの16進数を、空白で区切って${f.min}〜${f.max}個入れてください。`;
  if (f.type === 'hex') return `${(f.min ?? 0).toString(16).toUpperCase()}〜${(f.max ?? 0).toString(16).toUpperCase()}の16進数を入れてください。`;
  return `${f.min}〜${f.max}の${f.step === 1 ? '整数' : '数'}を入れてください。`;
};
const read = (f: Field, text: string): unknown => {
  const t = text.normalize('NFKC').trim();
  if (f.type === 'nibbles') return t ? t.split(/[\s,、]+/).map((x) => (/^\d+$/.test(x) ? Number(x) : NaN)) : [];
  if (f.type === 'bytes') return t ? t.split(/[\s,、]+/).map((x) => (/^(0x)?[0-9a-f]{1,2}$/i.test(x) ? parseInt(x, 16) : NaN)) : [];
  if (f.type === 'hex') return /^(0x)?[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : NaN;
  return t === '' ? NaN : Number(t);
};

function Input({ field, value, onChange }: { field: Field; value: Value; onChange: (v: Value) => void }) {
  const id = useId();
  const [text, setText] = useState(show(field, value));
  const [error, setError] = useState(false);
  // 見本を選んだときなど、外から値が変わったら合わせる。入力の途中の書き方は変えない
  useEffect(() => {
    if (JSON.stringify(read(field, text)) !== JSON.stringify(value)) setText(show(field, value));
    setError(false);
  }, [JSON.stringify(value)]);

  if (field.type === 'check')
    return <label className="check"><input type="checkbox" checked={!!value} onChange={(e) => onChange(e.target.checked)} />{field.label}</label>;
  if (field.type === 'select')
    return (
      <div className="field">
        <label htmlFor={id}>{field.label}</label>
        <select id={id} value={String(value)} onChange={(e) => onChange(field.options!.find((o) => String(o.value) === e.target.value)!.value)}>
          {field.options!.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      </div>
    );
  const long = field.type === 'nibbles' || field.type === 'bytes';
  return (
    <div className={long ? 'field long' : 'field'}>
      <label htmlFor={id}>{field.label}</label>
      <span>
        {field.type === 'hex' && '0x'}
        <input
          id={id}
          type="text"
          inputMode={field.type === 'number' ? 'decimal' : 'text'}
          autoComplete="off"
          spellCheck={false}
          value={text}
          aria-invalid={error}
          aria-describedby={error || field.help ? `${id}-note` : undefined}
          onChange={(e) => {
            setText(e.target.value);
            const v = read(field, e.target.value);
            const ok = validValue(field, v);
            setError(!ok);
            if (ok) onChange(v);
          }}
          onBlur={() => {
            if (!error) setText(show(field, value));
          }}
        />
        {field.unit}
      </span>
      {(error || field.help) && <small id={`${id}-note`} className={error ? 'error' : 'muted'}>{error ? `${rule(field)}いまは、直前の正しい値で表示しています。` : field.help}</small>}
    </div>
  );
}

export function Form({ protocol, config, onChange }: { protocol: Protocol; config: Config; onChange: (c: Config) => void }) {
  const problem = protocol.check(config);
  const part = (side: 'tx' | 'rx', more: boolean) =>
    protocol.fields.filter((f) => f.side === side && !!f.more === more && (!f.show || f.show(config))).map((f) => (
      <Input key={f.key} field={f} value={config[f.key]} onChange={(v) => onChange({ ...config, [f.key]: v })} />
    ));
  const more = part('tx', true);
  return (
    <>
      <section className="panel form" aria-label="送信データ">
        <h2>送信データ</h2>
        {part('tx', false)}
        {problem && <p className="error" role="alert">{problem} いまは、直前の正しい値で表示しています。</p>}
        {more.length > 0 && <details><summary>細かい設定</summary>{more}</details>}
      </section>
      <section className="panel form" aria-label="受信側の設定">
        <h2>受信側の設定</h2>
        <p className="muted">受信側が前もって知っている値です。送った値そのものは渡していません。</p>
        {part('rx', false)}
      </section>
    </>
  );
}
