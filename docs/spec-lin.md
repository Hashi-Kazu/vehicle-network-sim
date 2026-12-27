# LIN 規格メモ

対象は LIN 2.2A / ISO 17987。**原本は読んでいません。** 下の公開資料を実際に開いて読み、照合した結果です。章番号は確認できていません。

## 根拠にした資料

| 記号 | 資料 | 読んだ箇所 |
|---|---|---|
| TI | [TI SLLA383A LIN Protocol and Physical Layer Requirements](https://www.ti.com/lit/pdf/slla383) | 2章 Figure 2-2、3.3〜3.6 |
| TLIN | [TI TLIN1029-Q1 データシート](https://www.ti.com/lit/ds/symlink/tlin1029-q1.pdf) | 受信しきい値、デューティ |
| MCP | [Microchip MCP2003 データシート DS20002230G](https://ww1.microchip.com/downloads/en/DeviceDoc/20002230G.pdf) | 2章 DC Specifications |
| AN729 | [Microchip AN729 LIN Protocol Implementation](https://ww1.microchip.com/downloads/en/Appnotes/00729a.pdf) | Message Protocol、Error Detection。LIN 1.0の時代の資料 |
| MC-UART | [Microchip dsPIC33AK UART の LIN 節](https://onlinedocs.microchip.com/oxy/GUID-D6315DA4-4399-4D39-80F4-F1F66A173640-en-US-4/GUID-3C5E0112-DE30-4F38-A65C-84B378E658CE.html) | 21.4.2.2 |
| MC-DIAG | [Microchip LIN診断フレームのチェックサム](https://onlinedocs.microchip.com/oxy/GUID-3D2F61F4-34E4-4A59-9640-815ED095D33C-en-US-5/GUID-875EB0BD-CD72-40AE-AC59-B295EF9D35EE.html) | 2.3.1 |
| NI | [NI Introduction to the LIN Bus](https://www.ni.com/en/shop/seamlessly-connect-to-third-party-devices-and-supervisory-system/introduction-to-the-local-interconnect-network-lin-bus.html) | フレーム構造、チェックサム、時間 |
| AN5300 | [NXP AN5300](https://www.nxp.com/docs/en/application-note/AN5300.pdf) | 2章 Table 1 |
| RM | [ST RM0407](https://www.st.com/resource/en/reference_manual/rm0407-spc584bx-spc58ecx-32bit-power-architecture-based-mcu-stmicroelectronics.pdf) | 52.3 |
| TI-F | [TI F28P65x Technical Reference Manual](https://www.ti.com/lit/pdf/spruiz1) | 37.3 |
| AT | [Atmel ATmega16M1/32M1/64M1](https://ww1.microchip.com/downloads/en/DeviceDoc/Atmel-8209-8-bit%20AVR%20ATmega16M1-32M1-64M1_Datasheet.pdf) | 21.5 |
| CSS | [CSS Electronics LIN Bus Explained](https://www.csselectronics.com/pages/lin-bus-protocol-intro-basics) | フレーム構造、エラーの種類 |

LIN 2.2A の公式配布ページのリンクは切れていました。第三者が置いた写しは見つかりましたが、使っていません。

## フレーム構造

12Vの1本線。リセッシブ(1)は電源電圧の近く、ドミナント(0)はGNDの近くです。マスターがヘッダーを送り、IDで決まった1台がレスポンスを送ります。

| 区間 | 長さ(bit) | 送る側 | 根拠 |
|---|---|---|---|
| Break | ドミナント13以上 | マスター | TI、NI、CSS |
| デリミタ | リセッシブ1以上 | マスター | TI、NI |
| Sync | 10(0x55) | マスター | TI、AN729、CSS |
| PID | 10(ID 6bit + パリティ 2bit) | マスター | TI、NI、CSS |
| データ | 10 × 1〜8 | レスポンスを送るノード | TI、NI |
| チェックサム | 10 | 同上 | TI、NI |

- 1byteは、スタート(0)、データ8bit、ストップ(1)の10bit。**LSBファースト**。
- P0 = ID0 ^ ID1 ^ ID2 ^ ID4、P1 = !(ID1 ^ ID3 ^ ID4 ^ ID5)。PID = ID | P0<<6 | P1<<7(MC-UART、ATmega16M1データシート 21.6.8)。
- 速さは 1〜20kbit/s(TI、CSS)。

## チェックサム

8bitで足し、255を超えたら桁上がりの1を加え、最後に反転します(MC-UART、NI)。

- Classic: データだけ。Enhanced: PIDも含める。
- **ID 0x3C(60)と 0x3D(61)は、常にClassic**(MC-DIAG、CSS)。

### 手計算 1: データ 4A 55 93 E5

| 手順 | Classic | Enhanced(ID 0x01、PID 0xC1) |
|---|---|---|
| 初期値 | 00 | C1 |
| +4A | 4A | C1+4A = 10B → 0C |
| +55 | 9F | 61 |
| +93 | 132 → 33 | F4 |
| +E5 | 118 → 19 | F4+E5 = 1D9 → DA |
| 反転 | **E6** | **25** |

Classicの途中経過は MC-UART の計算例と一致します。

### 手計算 2: PID

| ID | P0 | P1 | PID |
|---|---|---|---|
| 0x01(000001) | 1^0^0^0 = 1 | !(0^0^0^0) = 1 | 0x01 + 0x40 + 0x80 = **0xC1** |
| 0x3C(111100) | 0^0^1^1 = 0 | !(0^1^1^1) = 0 | **0x3C** |
| 0x3D(111101) | 1^0^1^1 = 1 | !(0^1^1^1) = 0 | 0x3D + 0x40 = **0x7D** |

## 送信側の要件

- Break 13bit以上、デリミタ1bit以上。
- 送信レベル: ドミナントは電源電圧の20%まで下げ、リセッシブは80%まで上げる(TI 3.3)。
- ヘッダーの標準は34bit、レスポンスの標準は 10 × (データ数 + 1) bit。それぞれ最大で標準の1.4倍(NI、AT)。
- マスターのビットレートのずれは、公称値の±0.5%未満。Syncを使わないスレーブは±1.5%未満(AN5300 Table 1)。

## 受信側の要件

- 電源電圧の40%以下をドミナント、60%以上をリセッシブとする(TI、TLIN、MCP)。
- Breakの検出: スレーブから見て11bit以上(MC-UART、TI-F。11と10を選べる製品もある: RM)。スレーブの時計がずれていると、13bitのBreakが11〜15bitに見えるためです(AN729)。
- Sync(0x55)の立ち下がりエッジの間隔から、1bitの長さを測り直す(TI 3.5)。±14%のずれまで許す(TI 3.4、AN5300、RM)。
- ビットは、始まりから 7/16〜10/16 の間で読む(TI 3.5)。

## エラーと復帰

| エラー | 条件 | 根拠 |
|---|---|---|
| Sync | 0x55でない、または速さが範囲の外 | RM |
| パリティ | P0、P1が計算と合わない | CSS、AN729 |
| 応答なし、途中で終わる | 決めた時間までに必要なbyteがそろわない | CSS、AN729 |
| フレーミング | ストップビットが0 | CSS、AN729 |
| チェックサム | 計算と合わない | CSS、AN729 |

エラーがあったフレームは無視し、次のBreakとSyncを待ちます(NI、AN729)。CANのような自動の再送はありません。

## 版による違い、製品ごとに決める値

- LIN 1.x は Classic、LIN 2.x は Enhanced が標準です(NI、CSS)。
- 製品ごとに決める値: IDの割り付け、データ数、チェックサムの方式、送信の順番と間隔(スケジュール)。

## 学習用に決めた値

- 電源は12V。リセッシブ12V、ドミナント1Vの矩形波。傾きはありません。
- 受信側はビットの真ん中(8/16)を1回だけ読みます。
- 応答待ちの限界は、標準のレスポンス長の1.4倍です。
- 短絡は、標準の最長フレーム(124bit)の1.4倍より長くドミナントが続いたら検出します。
- ウェイクアップ、スリープ、スケジュール表は扱いません。

## 資料間の食い違い

| 項目 | 食い違い | 扱い |
|---|---|---|
| 常にClassicのID | CSS、Microchipは60〜61、NIとTI-Fは60〜63 | 60〜61。62、63は予約のIDで、このアプリはClassicに固定しない |
| デリミタとヘッダー | RMは2bitと35bit、他は1bitと34bit | 1bitと34bit |
| 同期した後のスレーブのずれ | ATは±2%の範囲に調整、AN5300は±1.5%未満を求める | 数値を載せず、未確認とする |
| データ数 | TI、NIは1〜8、CSSは2〜8 | 1〜8 |
| ヘッダーの最大 | NIの本文に「14倍」とある | 前後の式から1.4倍の誤記とみる |
| チェックサム | AN729は桁上がりを足さない「modulo-256」 | 桁上がりを足す(MC-UARTの計算例で確認)。AN729はLIN 1.0の時代の資料 |
| クロックのずれ | TIは±14%、AN729は15% | ±14%。AN729はLIN 1.xの時代の資料 |
| P1の反転 | NIの表は、文字にすると反転の記号が見えない | 反転する(MC-UART、CSS) |

## 確認できなかった点

- 同期した後の、スレーブのビットレートの精度(資料で値が分かれる)。
- デリミタの最大、byteの間と、ヘッダーとレスポンスの間の細かい制限。
- 規格原本の章番号。
