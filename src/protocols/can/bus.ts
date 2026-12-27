import type { Bit, WireBit } from './frame';
import { Node } from './node';

/** 1bitの長さ(us)と、読む位置(割合)。data は、CAN FDのデータ区間 */
export interface Timing {
  nominal: number;
  sample: number;
  data: number;
  sampleData: number;
}
/** 送っているノードから見た1bit。label は区間の名前 */
export interface BusBit {
  start: number;
  end: number;
  label: string;
  stuff: 'S' | 'F' | null;
}
export interface Attempt {
  bits: BusBit[];
  /** 線の値が変わった時刻と、変わった後の値 */
  levels: [number, Bit][];
  end: number;
  /** 送信に成功したノード。だれも成功しなければ null */
  winner: 'A' | 'B' | null;
  first: 'A' | 'B' | 'both';
  a: Snapshot;
  b: Snapshot;
  /** 2台が争った間の記録 */
  contest: { field: string; stuff: boolean; a: Bit; b: Bit; bus: Bit; lost: string | null }[];
}
export interface Snapshot {
  tec: number;
  rec: number;
  status: string;
  events: string[];
}
export interface Disturb {
  /** 線の値を反転させる、送信中のビットの位置と、送っているノード */
  flip?: { node: 'A' | 'B'; at: number };
  /** 線から外れているノード */
  absent?: 'A' | 'B';
}

const EPS = 1e-7;
const snap = (n: Node): Snapshot => ({ tec: n.tec, rec: n.rec, status: n.status, events: [...n.events] });

/** 1台のノードの時計。ビットの始まりで値を出し、サンプル点で線を読む */
class Clock {
  index = -1;
  start = 0;
  at = 0;
  end = 0;
  sampled = true;
  out: Bit = 1;
  bits: BusBit[] = [];
  constructor(readonly node: Node, private readonly t: Timing) {}
  begin(time: number) {
    const last = this.bits[this.bits.length - 1];
    if (last) last.end = time;
    this.index++;
    this.start = time;
    this.at = time + (this.node.fast ? this.t.data * this.t.sampleData : this.t.nominal * this.t.sample);
    this.sampled = false;
    this.out = this.node.drive();
    const s = this.node.sending;
    this.bits.push({ start: time, end: time, label: this.node.label, stuff: s?.stuff ? (s.fixed ? 'F' : 'S') : null });
  }
  /** ほかのノードの変化に、ビットの始まりを合わせ直す */
  sync(time: number) {
    if (this.sampled) return this.begin(time);
    this.at += time - this.start;
    this.start = time;
  }
  sample(bus: Bit) {
    this.node.sample(bus);
    this.sampled = true;
    this.end = this.at + (this.node.fast ? this.t.data * (1 - this.t.sampleData) : this.t.nominal * (1 - this.t.sample));
    this.bits[this.bits.length - 1].end = this.end;
  }
  get next() {
    return this.sampled ? this.end : this.at;
  }
}

/** 1回の送信を、2台とも待機に戻るまで動かす */
export function attempt(a: Node, b: Node, wires: { a: WireBit[] | null; b: WireBit[] | null }, timing: Timing, disturb: Disturb = {}): Attempt {
  a.events = [];
  b.events = [];
  a.success = false;
  b.success = false;
  if (wires.a) a.begin(wires.a);
  if (wires.b) b.begin(wires.b);
  const clocks = [a, b].filter((n) => n.name !== disturb.absent).map((n) => new Clock(n, timing));
  const lead = clocks.find((c) => (c.node === a ? wires.a : wires.b))!;
  const other = clocks.find((c) => c !== lead);
  const target = disturb.flip && clocks.find((c) => c.node.name === disturb.flip!.node);
  const contest: Attempt['contest'] = [];
  const levels: [number, Bit][] = [];
  let racing = !!wires.a && !!wires.b && clocks.length === 2;
  let lostAt = Infinity;
  let bus: Bit = 1;
  const wired = (): Bit => {
    const v = clocks.every((c) => c.out) ? 1 : 0;
    return target && target.index === disturb.flip!.at ? ((1 - v) as Bit) : v;
  };
  // 1回の送信は、バスオフからの復帰(約1400bit)を含めても、これだけ動かせば終わる
  for (let guard = 0; guard < 20000; guard++) {
    if (clocks.every((c) => c.sampled && c.index >= 0 && c.node.state === 'idle')) break;
    const now = Math.min(...clocks.map((c) => c.next));
    const starting = clocks.filter((c) => c.sampled && c.end <= now + EPS);
    if (starting.length) {
      starting.forEach((c) => c.begin(now));
      const v = wired();
      if (v !== bus) {
        bus = v;
        levels.push([now, v]);
        if (v === 0) clocks.filter((c) => c.out === 1 && !starting.includes(c)).forEach((c) => c.sync(now));
      }
      continue;
    }
    const reading = clocks.filter((c) => !c.sampled && c.at <= now + EPS);
    const sa = a.sending;
    const sb = b.sending;
    reading.forEach((c) => c.sample(bus));
    if (racing && sa && sb) {
      const lost = a.role === 'rx' ? 'A' : b.role === 'rx' ? 'B' : null;
      contest.push({ field: lost === 'A' ? sb.field : sa.field, stuff: !!sa.stuff, a: sa.bit, b: sb.bit, bus, lost });
      if (lost) racing = false;
      if (lost === lead.node.name) lostAt = lead.end;
    }
  }
  const end = Math.max(...clocks.map((c) => c.end));

  // 送っているノードのビットを、時間の順に並べる。待機に戻ったら、もう一方のビットを使う
  const bits: BusBit[] = [];
  const pos = new Map(clocks.map((c) => [c, 0]));
  const covering = (c: Clock | undefined, t: number) => {
    if (!c) return undefined;
    let i = pos.get(c)!;
    while (i < c.bits.length && c.bits[i].end <= t + EPS) i++;
    pos.set(c, i);
    return c.bits[i];
  };
  for (let t = 0; t < end - EPS; ) {
    const main = t >= lostAt - EPS ? other : lead;
    const first = covering(main, t);
    const second = covering(main === lead ? other : lead, t);
    const bit = (first && first.label !== 'idle' ? first : second && second.label !== 'idle' ? second : first ?? second)!;
    bits.push({ ...bit, start: t });
    t = bit.end;
  }
  const winner = wires.a && a.success ? 'A' : wires.b && b.success ? 'B' : null;
  return { bits, levels, end, winner, first: wires.a && wires.b ? 'both' : wires.a ? 'A' : 'B', a: snap(a), b: snap(b), contest };
}
