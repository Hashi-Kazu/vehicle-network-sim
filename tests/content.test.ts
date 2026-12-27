import { describe, expect, test } from 'vitest';
import { LESSONS, QUIZZES } from '../src/data';
import type { Config } from '../src/core/types';
import { validValue } from '../src/core/save';
import { PROTOCOLS } from '../src/protocols';

for (const p of Object.values(PROTOCOLS)) {
  if (!p) continue;
  const valid = (patch: object) => {
    const c = { ...p.defaults, ...patch } as Config;
    for (const key of Object.keys(patch)) {
      const f = p.fields.find((x) => x.key === key);
      expect(f, key).toBeDefined();
      expect(validValue(f!, c[key]), key).toBe(true);
    }
    expect(p.check(c)).toBeNull();
    return c;
  };
  describe(`${p.name}の教材`, () => {
    test.each(QUIZZES[p.id].map((q) => [q.id, q] as const))('クイズ %s の正解は、受信側の結果と合う', (_, q) => {
      expect(q.choices.filter((c) => c === q.answer)).toHaveLength(1);
      expect(new Set(q.choices).size).toBe(q.choices.length);
      const c = valid(q.config);
      const count = q.sequence ?? 1;
      const tx = p.transmit(c, { fault: q.fault ?? null, from: q.sequence ? Math.min(3, count - 1) : 0, length: 1, count });
      const got = p.receive(tx.signal, p.rxSettings(c));
      const issues = [...got.frames.flatMap((f) => f.issues), ...got.loose].map((x) => x.code);
      if (q.proof.code) expect(issues).toContain(q.proof.code);
      else {
        expect(issues).toEqual([]);
        expect(got.frames[0].values.find((v) => v.label === q.proof.label)?.text).toContain(q.proof.text);
      }
    });
    test('レッスンの「試す」は、すべて正しい設定', () => {
      expect(LESSONS[p.id].length).toBeGreaterThanOrEqual(4);
      for (const l of LESSONS[p.id]) {
        expect(l.tests.map((t) => t.title), l.id).toEqual(expect.arrayContaining(['境界値', '異常系']));
        for (const t of l.parts.flatMap((x) => (x.try ? [x.try] : []))) {
          valid(t.config ?? {});
          if (t.fault) expect(p.faults.map((f) => f.id)).toContain(t.fault);
        }
      }
    });
    test('見本は、すべて正常に受信できる', () => {
      for (const s of p.samples) {
        const c = valid(s.config);
        const got = p.receive(p.transmit(c, { fault: null, from: 0, length: 1, count: s.sequence ? 18 : 1 }).signal, p.rxSettings(c));
        expect(got.frames.length, s.id).toBeGreaterThan(0);
        if (!s.fault) expect([...got.frames.flatMap((f) => f.issues), ...got.loose], s.id).toEqual([]);
      }
    });
  });
}
