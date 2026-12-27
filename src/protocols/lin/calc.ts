export type Model = 'classic' | 'enhanced';

const bit = (v: number, n: number) => (v >> n) & 1;
/** ID(6bit)にパリティ2bitを付ける */
export function pid(id: number): number {
  const p0 = bit(id, 0) ^ bit(id, 1) ^ bit(id, 2) ^ bit(id, 4);
  const p1 = 1 ^ (bit(id, 1) ^ bit(id, 3) ^ bit(id, 4) ^ bit(id, 5));
  return id | (p0 << 6) | (p1 << 7);
}
/** 診断用のIDは、設定に関係なくClassic */
export const modelFor = (id: number, model: Model): Model => (id === 0x3c || id === 0x3d ? 'classic' : model);

const add = (a: number, b: number) => (a + b > 255 ? a + b - 255 : a + b);
export const checksum = (data: number[], id: number, model: Model): number =>
  255 - (modelFor(id, model) === 'enhanced' ? [pid(id), ...data] : data).reduce(add, 0);

const h = (v: number) => v.toString(16).toUpperCase().padStart(2, '0');
export function checksumSteps(data: number[], id: number, model: Model): string[] {
  const enhanced = modelFor(id, model) === 'enhanced';
  let sum = enhanced ? pid(id) : 0;
  const out = [enhanced ? `Enhanced: PIDの ${h(sum)} から始めます` : 'Classic: 00 から始めます(PIDは含めません)'];
  for (const d of data) {
    const raw = sum + d;
    const next = add(sum, d);
    out.push(`${h(sum)} + ${h(d)} = ${h(raw)}${raw > 255 ? ` → 桁上がりを足して ${h(next)}` : ''}`);
    sum = next;
  }
  out.push(`${h(sum)} を反転して ${h(255 - sum)}`);
  return out;
}
