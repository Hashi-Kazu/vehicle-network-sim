import { limits } from '../../core/requirements';
import { ARBITRATION, type Bit, type WireBit } from './frame';
import { Parser } from './parser';

type State = 'idle' | 'frame' | 'flag' | 'wait' | 'delimiter' | 'intermission' | 'suspend' | 'off';
export const DETECT = { bit: 'ビット誤り', ack: 'ACKなし', stuff: 'スタッフエラー', crc: 'CRC不一致', form: 'フォームエラー' };

/** 1台のノード。線のビットだけを見て、送受信、エラーフラグ、誤りの計数をする */
export class Node {
  state: State = 'idle';
  /** このフレームで送信側か受信側か */
  role: 'tx' | 'rx' = 'rx';
  /** この1回の間に起きたこと */
  events: string[] = [];
  success = false;
  private wire: WireBit[] = [];
  private pos = 0;
  private parser = new Parser();
  private count = 0;
  private run = 0;
  private lastBit: Bit | null = null;
  private passiveFlag = false;
  private ackOnly = false;
  /** 送信中に、データ区間の速さで送っている */
  private txFast = false;

  constructor(readonly name: string, public tec = 0, public rec = 0, private readonly fd = false) {}

  get passive() {
    return this.tec >= limits('CAN-20').min || this.rec >= limits('CAN-20').min;
  }
  get status() {
    return this.state === 'off' ? 'バスオフ' : this.passive ? 'エラーパッシブ' : 'エラーアクティブ';
  }
  /** いま送っている区間の名前。フレームの外では状態の名前 */
  get label() {
    if (this.state === 'frame') return this.role === 'tx' ? this.wire[this.pos].field : this.parser.phase;
    return this.state === 'flag' && this.passiveFlag ? 'passive' : this.state;
  }
  get sending(): WireBit | null {
    return this.state === 'frame' && this.role === 'tx' ? this.wire[this.pos] : null;
  }

  /** いまデータ区間の速さで動いているか。フレームの外では、いつも元の速さ */
  get fast() {
    return this.state === 'frame' && (this.role === 'tx' ? this.txFast : this.parser.fast);
  }

  begin(wire: WireBit[]) {
    this.wire = wire;
    this.pos = 0;
    this.success = false;
    this.listen('tx');
  }
  private listen(role: 'tx' | 'rx') {
    this.role = role;
    this.parser = new Parser(this.fd);
    this.txFast = false;
    this.state = 'frame';
  }

  drive(): Bit {
    if (this.state === 'flag') return this.passiveFlag ? 1 : 0;
    if (this.state !== 'frame') return 1;
    if (this.role === 'tx') return this.wire[this.pos].bit;
    // CRCが合ったときだけ、ACKスロットでドミナントを出す
    return this.parser.phase === 'ack' && this.parser.crcOk ? 0 : 1;
  }

  sample(bus: Bit) {
    const sent = this.drive();
    switch (this.state) {
      case 'idle':
      case 'suspend':
        if (bus === 0) {
          this.listen('rx');
          this.frame(bus, sent);
        } else if (this.state === 'suspend' && ++this.count >= 8) this.state = 'idle';
        return;
      case 'frame':
        return this.frame(bus, sent);
      case 'flag':
        return this.flag(bus, sent);
      case 'wait':
        if (bus === 1) {
          this.enter('delimiter');
          this.count = 1;
          return;
        }
        // 自分のフラグの直後にドミナントを見た受信側は、先に誤りを見つけたことになる
        if (this.count === 0 && this.role === 'rx') this.add(8);
        if (++this.count % 8 === 0) this.add(8);
        return;
      case 'delimiter':
        if (bus === 0) return this.fail('form');
        if (++this.count >= 8) this.enter('intermission');
        return;
      case 'intermission':
        if (++this.count < 3) return;
        if (this.passive && this.role === 'tx') this.enter('suspend');
        else this.state = 'idle';
        return;
      case 'off':
        // リセッシブ11bitの並びを、決めた回数まで数える
        this.run = bus === 1 ? this.run + 1 : 0;
        if (this.run === 11) {
          this.run = 0;
          if (++this.count >= limits('CAN-22').min) {
            this.tec = 0;
            this.rec = 0;
            this.state = 'idle';
            this.events.push('バスオフから復帰');
          }
        }
    }
  }

  private enter(state: State) {
    this.state = state;
    this.count = 0;
    this.run = 0;
    this.lastBit = null;
  }
  private add(n: number) {
    if (this.role === 'rx') this.rec += n;
    else {
      this.tec += n;
      if (this.tec >= limits('CAN-21').min && this.state !== 'off') {
        this.enter('off');
        this.events.push('バスオフになった');
      }
    }
  }

  private frame(bus: Bit, sent: Bit) {
    const slot = this.parser.phase;
    const result = this.parser.push(bus);
    if (this.role === 'rx') {
      // 受信に成功し、ACKを返せた
      if (slot === 'ack' && sent === 0 && bus === 0) this.rec = this.rec > 127 ? limits('CAN-18').min : Math.max(0, this.rec - 1);
      // CRCの誤りにはここで気付くが、エラーフラグはACKデリミタの後。先にほかの誤りが起きることもある
      if (slot === 'crcdel' && this.parser.crc && !this.parser.crcOk) this.events.push(DETECT.crc);
      if (result === 'error') this.fail(this.parser.error!.code);
      else if (result === 'done') this.enter('intermission');
      return;
    }
    const w = this.wire[this.pos];
    if (w.field === 'ack') {
      if (bus === 1) return this.fail('ack');
    } else if (bus !== w.bit) {
      if (w.bit === 1 && !w.stuff && ARBITRATION.includes(w.field)) {
        this.role = 'rx';
        this.events.push('順番争いに負けて受信に回った');
        if (result === 'error') this.fail(this.parser.error!.code);
        return;
      }
      // 順番争いの間、1で送ったスタッフビットが0なら、スタッフエラー。TECは増やさない
      if (w.bit === 1 && w.stuff && ARBITRATION.includes(w.field)) return this.fail('stuff', false);
      return this.fail('bit');
    }
    if (w.field === 'brs' && !w.stuff) this.txFast = w.bit === 1;
    if (w.field === 'crcdel') this.txFast = false;
    if (++this.pos === this.wire.length) {
      this.tec = Math.max(0, this.tec - 1);
      this.success = true;
      this.enter('intermission');
    }
  }

  private fail(code: keyof typeof DETECT, counted = true) {
    if (code !== 'crc') this.events.push(DETECT[code]);
    // この誤りでパッシブになる場合も、今回はアクティブのフラグを出す
    this.passiveFlag = this.passive;
    this.ackOnly = this.role === 'tx' && code === 'ack' && this.passiveFlag;
    this.enter('flag');
    if (!this.ackOnly && counted) this.add(this.role === 'tx' ? 8 : 1);
  }
  private flag(bus: Bit, sent: Bit) {
    if (this.passiveFlag) {
      // 同じ値が6bit続いたら、パッシブエラーフラグの終わり
      if (bus === 0 && this.ackOnly) {
        this.ackOnly = false;
        this.add(8);
        if (this.state !== 'flag') return;
      }
      this.run = bus === this.lastBit ? this.run + 1 : 1;
      this.lastBit = bus;
      if (this.run >= 6) this.enter('wait');
      return;
    }
    if (bus !== sent) {
      this.add(8);
      if (this.state !== 'flag') return;
    }
    if (++this.count >= 6) this.enter('wait');
  }
}
