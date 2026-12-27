import type { Bit, WireBit } from './frame';
import { Node } from './node';

/** 線の上の1bit。label は、送信しているノードから見た区間の名前 */
export interface BusBit {
  bus: Bit;
  label: string;
  stuff: boolean;
}
export interface Attempt {
  bits: BusBit[];
  /** 送信に成功したノード。だれも成功しなければ null */
  winner: 'A' | 'B' | null;
  first: 'A' | 'B' | 'both';
  a: Snapshot;
  b: Snapshot;
  /** 2台が争った間の記録 */
  contest: { field: string; stuff: boolean; a: Bit; b: Bit | null; bus: Bit; lost: string | null }[];
}
export interface Snapshot {
  tec: number;
  rec: number;
  status: string;
  events: string[];
}
export interface Disturb {
  /** 線の値を反転させる、送信中のビットの位置 */
  flipAt?: number;
  /** 受信側のノードが線から外れている */
  alone?: boolean;
}

const snap = (n: Node): Snapshot => ({ tec: n.tec, rec: n.rec, status: n.status, events: [...n.events] });
/** 終わらない場合の歯止め。バスオフからの復帰(1408bit)より長くする */
const LIMIT = 5000;

/** 1回の送信を、2台とも待機に戻るまで動かす */
export function attempt(a: Node, b: Node, wires: { a: WireBit[] | null; b: WireBit[] | null }, disturb: Disturb): Attempt {
  const bits: BusBit[] = [];
  const contest: Attempt['contest'] = [];
  a.events = [];
  b.events = [];
  if (wires.a) a.begin(wires.a);
  if (wires.b) b.begin(wires.b);
  const lead = wires.a ? a : b;
  const other = lead === a ? b : a;
  let sender = lead;
  let racing = !!wires.a && !!wires.b;
  while (bits.length < LIMIT) {
    // 争いに負けたら、勝ったほうを送信側として記録する
    if (sender.role === 'rx' && other.role === 'tx' && sender === lead) sender = other;
    const label = sender.state === 'idle' ? (sender === lead ? other : lead).label : sender.label;
    const sa = a.sending;
    const sb = b.sending;
    let bus = (a.drive() && (disturb.alone ? 1 : b.drive()) ? 1 : 0) as Bit;
    if (bits.length === disturb.flipAt) bus = (1 - bus) as Bit;
    bits.push({ bus, label, stuff: !!sender.sending?.stuff });
    a.sample(bus);
    if (!disturb.alone) b.sample(bus);
    if (racing && sa && sb) {
      const lost = a.role === 'rx' ? 'A' : b.role === 'rx' ? 'B' : null;
      contest.push({ field: sa.bit === sb.bit ? label : lost === 'A' ? sb.field : sa.field, stuff: !!sa.stuff, a: sa.bit, b: sb.bit, bus, lost });
      if (lost) racing = false;
    }
    if (a.state === 'idle' && b.state === 'idle') break;
  }
  const winner = wires.a && a.success ? 'A' : wires.b && b.success ? 'B' : null;
  a.success = false;
  b.success = false;
  return { bits, winner, first: wires.a && wires.b ? 'both' : wires.a ? 'A' : 'B', a: snap(a), b: snap(b), contest };
}
