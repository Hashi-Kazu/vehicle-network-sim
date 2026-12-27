# CAN FD(ISO版)規格メモ

対象は ISO 11898-1:2015(プロトコル)と ISO 11898-2:2016(物理層)。**ISOの原本は読んでいません。** 下の公開資料を実際に開いて読み、照合した結果です。
2012年のBosch版(non-ISO)とは、CRCの区間が違います。混同しないように、違いを最後に書きます。CANと同じ点は [spec-can.md](spec-can.md) に書いてあり、ここでは繰り返しません。

## 根拠にした資料

| 記号 | 資料 | 読んだ箇所 |
|---|---|---|
| MCAN | [Bosch M_CAN User's Manual 3.3.1](https://www.bosch-semiconductors.com/media/ip_modules/pdf_2/m_can/mcan_users_manual_v331.pdf) | 3.1.3 CAN FD Operation、3.1.4、Table 54、PSR |
| FRM | [Microchip DS70005340B CAN FD Protocol Module](https://ww1.microchip.com/downloads/en/DeviceDoc/dsPIC33-PIC24-FRM,-CAN-Flexible-Data-Rate-(FD)-Protocol-Module-DS70005340B.pdf) | 2章(Figure 2-1〜2-6、Table 2-1) |
| MCP | [Microchip MCP2517FD データシート](https://ww1.microchip.com/downloads/en/DeviceDoc/MCP2517FD-External-CAN-FD-Controller-with-SPI-Interface-20005688B.pdf) | Features、CiTREC |
| ST | [ST RM0440](https://www.st.com/resource/en/reference_manual/rm0440-stm32g4-series-advanced-armbased-32bit-mcus-stmicroelectronics.pdf) | 44章 FDCAN、FDCAN_PSR |
| TCAN | [TI TCAN1042-Q1 データシート](https://www.ti.com/lit/ds/symlink/tcan1042-q1.pdf) | 1章 Features、Electrical Characteristics |
| CIA | [CiA CRC in CAN frames](https://www.can-cia.org/can-knowledge/cyclic-redundancy-check-crc-in-can-frames) | CRC-17、CRC-21、Stuff Count |
| CTU | [CTU CAN FD IP core](https://github.com/Blebowski/CTU-CAN-FD)(チェコ工科大学の公開実装) | mac_crc_top.vhd、mac_bit_stuffing.vhd |
| PAT | [US10083149B2](https://patents.google.com/patent/US10083149B2/en)、[US10334089B2](https://patents.google.com/patent/US10334089B2/en)(Boschの特許) | Stuff Countと固定スタッフビットの説明 |
| MOL | [pierremolinaro/codes-can](https://github.com/pierremolinaro/codes-can)(公開実装) | 実フレームの例64件との比較 |

MCAN と PAT は同じBoschなので、2つで1件と数えます。STのFDCANはM_CANを使っているため、MCANとは独立と数えません。

## フレーム構造

| 区間 | bit | 意味 |
|---|---|---|
| SOF、ID | 1 + 11(拡張は 1 + 11 + SRR + IDE + 18) | CANと同じ |
| RRS | 1(0) | CANのRTRの位置。CAN FDに**リモートフレームはない** |
| IDE | 1 | 標準IDはRRSの次 |
| FDF | 1(**1**) | 1ならCAN FD。CANでは予約ビット(0)だった場所 |
| res | 1(0) | 将来のための予約 |
| BRS | 1 | 1なら、ここからデータ区間の速さに切り替える |
| ESI | 1 | 送信側がエラーアクティブなら0、エラーパッシブなら1 |
| DLC | 4 | 下の表 |
| データ | 0〜64byte | |
| Stuff Count | 4 | 動的スタッフビットの数(mod 8)のグレイコード3bit + 偶数パリティ1bit |
| CRC | 17 または 21 | |
| CRCデリミタ以後 | CANと同じ | |

根拠: MCAN 3.1.3、FRM Figure 2-1〜2-4。CRCの区間は、FRM Figure 2-4 では固定スタッフビットを除いて 22 / 26bit(4 + 17 / 21 + 1)です。

| DLC | 0〜8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|
| byte | 0〜8 | 12 | 16 | 20 | 24 | 32 | 48 | 64 |

根拠: MCAN Table 54、FRM Table 2-1。

## 速度の切り替え

- BRSが1なら、**BRSのサンプル点**からデータ区間の速さになる。**CRCデリミタのサンプル点**か、エラーを見つけた時点で、元の速さに戻る(MCAN 3.1.3、3.1.4.1、FRM 2.0の注)。
- だからBRSとCRCデリミタの1bitは、前半と後半で速さが違う長さになります。例: 500kbit/s と 2Mbit/s、サンプル点80%なら、BRSは 2us×0.8 + 0.5us×0.2 = 1.7us。CRCデリミタは 0.5us×0.8 + 2us×0.2 = 0.8us。
- エラーフラグは必ず、アービトレーション区間の速さで送る(FRM 2.0の注)。
- データ区間の速さの上限は、トランシーバとコントローラで決まる。TCAN1042は2Mbit/s(G付きは5Mbit/s)、MCP2517FDのコントローラは8Mbit/s。**製品ごとに決める値**として扱う。

## スタッフビット

- **動的スタッフビット**: SOFから**データの終わりまで**。5bit続いたら反対の値を1bit入れる。
- データの最後でちょうど5bitになっても、動的スタッフビットは入れない。すぐ次の固定スタッフビットが、必ず反対の値になるため(CTU、MOL)。
- **固定スタッフビット**: Stuff Countの前に1個。その後、4bitごとに1個。値は**直前のビットの反対**。CRC17なら6個、CRC21なら7個。
  - 位置: `F SC(4) F c c c c F c c c c F c c c c F c c c c F c`(CRC17)。CRC21は、さらに `c c c F c`。
- 固定スタッフビットが直前のビットと同じなら、**スタッフエラーではなくフォームエラー**(ST FDCAN_PSR、MCAN PSR、CTU mac_pc_err_detector.vhd)。

## CRC

| | CRC17 | CRC21 |
|---|---|---|
| 使う場面 | データ16byte以下 | データ20byte以上 |
| 多項式(最上位の項を含む) | 0x3685B | 0x302899 |
| 初期値(ISO版) | 0x10000(最上位だけ1) | 0x100000(最上位だけ1) |
| 根拠 | CIA、CTU、PAT | CIA、CTU、PAT |

- 計算対象: SOFからデータの終わりまで(**動的スタッフビットを含む**)と、Stuff Countの4bit。**固定スタッフビットは含まない**。
- CANのCRC15は、スタッフビットを**除いて**計算する。ここが大きな違い。

| 動的スタッフビットの数 mod 8 | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|---|
| グレイコード | 000 | 001 | 011 | 010 | 110 | 111 | 101 | 100 |
| パリティ | 0 | 1 | 0 | 1 | 0 | 1 | 0 | 1 |

受信側は、数えた数とStuff Countが合わないとき、CRCエラーとして扱います。

### 手計算 1: 標準ID 0x001、BRSあり、データなし

並べるビット: `0`(SOF) `00000000001`(ID) `0`(RRS) `0`(IDE) `1`(FDF) `0`(res) `1`(BRS) `0`(ESI) `0000`(DLC)

1. 動的スタッフビットを入れる: `00000[1]00000[1]010010100000`。先頭の0が11個続くので2個。最後のESIとDLCの0は5個ちょうどだが、データの終わりなので入れない。
2. Stuff Count = 2 → グレイコード 011、パリティ 0 → `0110`。
3. CRC17。初期値 0x10000 から1bitずつ `次 = 入力 XOR 最上位`、左へ1つ動かし、次が1なら 0x1685B をXORする。
   - 1bit目(0): 最上位1 → 0x00000 ^ 0x1685B = 0x1685B
   - 2bit目(0): 最上位1 → 0x0D0B6 ^ 0x1685B = 0x1B8ED
   - 3bit目(0): 最上位1 → 0x171DA ^ 0x1685B = 0x01981
   - 4、5bit目(0): 最上位0 → 0x03302、0x06604
   - 6bit目(スタッフの1): 最上位0、次=1 → 0x0CC08 ^ 0x1685B = 0x1A453
   - 同じように24bit目(DLCの終わり)まで: 0x19481
   - Stuff Count 0、1、1、0: 0x04159 → 0x1EAE9 → 0x1D5D2 → **0x0C3FF**
4. 線に出るCRC部: 直前が0なので固定スタッフビットは1。`1 0110 1 0110 1 0001 0 1111 0 1111 0 1`(CRC 0x0C3FF = 0 1100 0011 1111 1111)。

### 手計算 2: 標準ID 0x123、BRSあり、データ 00 00 00

1. DLC 0011。DLCの後ろにデータの0が24個続く。動的スタッフビットは、5個ごとに1が4個: `…0011 00000[1]00000[1]00000[1]00000[1]0000`。
2. Stuff Count = 4 → グレイコード 110、パリティ 0 → `1100`。
3. CRC17 = **0x1D3C2**。

2つとも、アプリとは別に書いた計算で確かめ、`tests/canfd.test.ts` の期待値にしました。

### ほかの確認

- 多項式だけの確認: "123456789" を初期値0で計算すると、CRC17 = 0x04F03、CRC21 = 0x0ED841。**実フレームの値ではありません。**
- 公開実装 MOL の64フレーム(0〜64byte、BRSとESIの組み合わせ)と、線の上のビット列が一致(`tests/fixtures/canfd-molinaro.json`)。

## 送信側の要件 / 受信側の要件

- 送信側: FDF=1、res=0、RRS=0。エラーパッシブなら必ずESI=1(エラーアクティブでも1を送ることは許される。MCAN)。Stuff CountとCRCは上の規則。
- 受信側: データの長さから17か21を選び、Stuff CountとCRCの両方が合えばACKを返す。

## エラー

検出する種類、エラーフラグ、TEC / REC、バスオフはCANと同じです(FRM Figure 2-6「変わらない」)。違いは次の3つです。

- 固定スタッフビットの誤りは、フォームエラー。
- Stuff Countの不一致は、CRCエラー。
- エラーを見つけたら、元の速さに戻してからエラーフラグを送る。

resが1のとき: 製品の設定により、「プロトコル例外」として受信をやめて線が空くのを待つか、フォームエラーにします(MCAN 3.1.3)。このアプリはフォームエラーにします。

**CANだけに対応したノードが混ざると**、CAN FDのフレームを読めず、エラーフラグで壊します(MCAN 3.1.3)。

## ISO版とBosch版(non-ISO)の違い

| | ISO版(このアプリ) | Bosch版(2012) |
|---|---|---|
| Stuff Count | あり | なし |
| CRCの初期値 | 最上位だけ1 | 0 |

根拠: FRM 2.1、CIA、CTU。2つの間では通信できません。

## 学習用に決めた値

- トランシーバの遅れはなく、遅れの補正(TDC)も扱いません。実物では、データ区間が速いほど重要になります。
- CAN FDでは、位相のずれを許すために、ACKとCRCデリミタを2bitまで受け付けます(Bosch CAN FD Specification 1.0 の3.2.1、CTU。ISO版の章番号は未確認)。このアプリは遅れがないので1bitで判定します。
- 電圧と、合わせ直しの簡略化はCANと同じです。

## 資料間の食い違い

| 項目 | 食い違い | 扱い |
|---|---|---|
| CRC17の多項式 | CIAのページの式には x^3 がない | 0x3685B には x^3 が含まれる。CTU、MOL、計算例と合うほうを使う。誤記とみる |
| Stuff Countのグレイコード | 大学の講義資料は、000、001、010、011…と、ただの2進数を載せている | CIA、CTU、MOLはグレイコード(000、001、011、010…)で一致。こちらを使う |
| データの最後で5bit続いたとき | テストの記録を作ったときの canhack は、動的と固定の両方を入れる。2026年12月27日時点の版は、データが1byte以上なら固定だけ | CTUとMOLは、固定だけ。こちらを使う |

## 確認できなかった点

- ISO 11898-1:2015 と ISO 11898-2:2016 の章番号。
- データ区間の速さの、規格としての上限と、電圧の時間対称性の規定値。
