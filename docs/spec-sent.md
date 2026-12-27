# SENT 規格メモ

対象は SAE J2716(2016年4月版)。**原本は読んでいません。** 下の公開資料を実際に開いて読み、照合した結果です。
章番号は、資料の中で引用されているものだけを書いています。それ以外は「未確認」です。

## 根拠にした資料

| 記号 | 資料 | 読んだ箇所 |
|---|---|---|
| MCHP | [Microchip DS70005145B SENT Module](https://ww1.microchip.com/downloads/en/DeviceDoc/70005145b.pdf) | 3章(p.8)、3.1、4章(p.10 Example 4-1)、5章(p.15〜17) |
| ST | [ST TN1233 SENT demo driver](https://www.st.com/resource/en/technical_note/tn1233-sent-demo-driver-for-the-spc57xxspc58xx-microcontroller-families-stmicroelectronics.pdf) | 1章、設定項目の表 |
| TI | [TI SPRAB22 SENT Decoder Using NHET](https://www.ti.com/lit/pdf/sprab22) | 1章、2.1、2.7.1 |
| IFX | [Infineon AURIX TC3xx SENT Feature list](https://documentation.infineon.com/aurixtc3xx/docs/lid1710387960909) | Feature list |
| IFX-TX | [Infineon PSoC SENT_TX データシート](https://www.infineon.com/dgdl/Infineon-PSOC_Creator_Component_Datasheet_Single_Edge_Nibble_Transmission_(SENT_TX)1.0-Software-Module-Datasheets-v01_00-EN.pdf?fileId=8ac78c8c7d0d8da4017d0ebb4bf62e06) | 特徴、設定項目 |
| REN | [Renesas R01AN7195 RH850 SENT Emulation](https://www.renesas.com/en/document/apn/rh850-family-sent-emulation-application-note) | 1.2〜1.3、Figure 3 |
| MLX | [Melexis MLX90377](https://media.melexis.com/-/media/files/documents/datasheets/mlx90377-datasheet-melexis.pdf) / [MLX90513](https://media.melexis.com/-/media/files/documents/datasheets/mlx90513-datasheet-melexis.pdf) | 90377: 7.5、11.3。90513: 11.2 |
| TI-F29 | [TI F29H85x Technical Reference Manual](https://www.ti.com/lit/pdf/spruj79) | 38章 |
| NXP | [NXP AN4856](https://www.nxp.com/docs/en/application-note/AN4856.pdf) | フレーム構造 |
| ALG | [Allegro AN296177 CRC Algorithms](https://www.allegromicro.com/-/media/files/application-notes/an296177-crc-algorithms-in-sensor-communication.pdf) | Table 18、20、28、29 |
| MDPI | [Designs 2024, 8(6), 124](https://www.mdpi.com/2411-9660/8/6/124) | 2.2、Table 3、Table 4 |
| PAT | [US9054851B2](https://patents.google.com/patent/US9054851B2/en) / [US10951327B2](https://patents.google.com/patent/US10951327B2/en) | 明細書 |

検索では、規格書そのものの転載と思われるPDFが見つかりましたが、使っていません。

## フレーム構造

3線(5V、GND、信号)、センサーからECUへの単方向。値は**立ち下がりエッジの間隔**で表します。

| 区間 | 長さ(tick) | 根拠 |
|---|---|---|
| 同期(Sync / Calibration) | 56 | MCHP、ST、REN、MLX、TI |
| ステータス(Status and Communication) | 12〜27 | MCHP、ST、REN |
| データ 1〜6 個 | 12〜27 | MCHP、ST、REN |
| CRC | 12〜27 | MCHP、ST、REN |
| ポーズ(Pause、任意) | 12〜768 | MCHP、ST、PAT |

- ニブルの長さ = 12 + 値。MSBが先(上位ビットから数えた4bitの値)。
- 各パルスのLow時間: NXP(AN4856 2.1.1)は同期パルスについて「5以上」と書いています。送信回路の例は5 tick固定(MCHP、MLX)。STは「4 tickより長い」と書いています。下限をはっきり書いた資料は1件だけなので、「資料1件のみ」とします。
- 1 tick = 3〜90us(MCHP、IFX、IFX-TX)。これより速い1.5usなどは製品独自です(MLX)。
- 最後のニブルの終わりは、次のフレームの同期(またはポーズ)の立ち下がりです。

## CRC4(高速チャネル)

- 多項式 x^4+x^3+x^2+1、初期値5(0101)。対象は**データニブルだけ**で、ステータスは含めません(MCHP、REN、ST)。
- **推奨方式**(2010年版以降): 最後にゼロ4bit分をもう一度処理します。表引きでは `crc = data ^ 表[crc]` を繰り返し、最後に `crc = 表[crc]`(MCHP Example 4-1、ALG)。
- **旧方式**(legacy、2008年版まで): 最後のゼロ4bitを処理しません。選択できる製品があります(IFX-TX、ST)。

### 手計算 1: データ [1,2,3,4,5,6]、推奨方式

表 = [0,13,7,10,14,3,9,4,1,12,6,11,15,2,8,5]

| 手順 | 計算 | crc |
|---|---|---|
| 初期値 | | 5 |
| 1 | 1 ^ 表[5]=3 | 2 |
| 2 | 2 ^ 表[2]=7 | 5 |
| 3 | 3 ^ 表[5]=3 | 0 |
| 4 | 4 ^ 表[0]=0 | 4 |
| 5 | 5 ^ 表[4]=14 | 11 |
| 6 | 6 ^ 表[11]=11 | 13 |
| 最後 | 表[13] | **2** |

旧方式なら、最後の手順がないので 13。全長は 56 + (12+0) + (12×6+21) + (12+2) = **175 tick**。

### 手計算 2: データ [0,0,0,0,0,0]、推奨方式

5 → 3 → 10 → 6 → 9 → 12 → 15 → 最後に 表[15] = **5**。全長は 56 + 12 + 72 + 17 = **157 tick**(3usで471us)。

### 別の資料による裏付け

- ALG Table 18 と Table 28 の計算例が、すべて一致。
- MDPI Table 3 の高速チャネルの例が一致。
- 6ニブルのフレーム長を全データ(1677万通り)で計算すると 154〜270 tick。MLXのデータシートの値と一致。

## Slow Channel(シリアルメッセージ)

ステータスニブルの bit3 と bit2 を1フレームに1bitずつ使い、複数フレームで1つのメッセージを送ります。bit1、bit0 は状態の表示などに使います。

| 形式 | フレーム数 | bit3 | bit2 |
|---|---|---|---|
| Short | 16 | 1、0×15 | ID 4bit → データ8bit → CRC4 |
| Enhanced(12bit) | 18 | 1×6、0、C=0、ID上位4、0、ID下位4、0 | CRC6 → データ12bit |
| Enhanced(16bit) | 18 | 1×6、0、C=1、ID 4、0、データ上位4、0 | CRC6 → データ下位12bit |

- 根拠: REN Figure 3、MLX 11.3.7、PAT(US10951327B2)。
- **完了条件**: 16個または18個のフレームを**続けて正しく受信**すること。途中に1つでもエラーがあれば、最初からやり直しです(MLX 11.3.7、REN 1.2.2)。
- Shortの CRC4 は、ID、データ上位、データ下位の3ニブルに、高速チャネルと同じ計算をします(REN `calc4BitCrc`、MDPI Table 4)。

### CRC6

- 多項式 x^6+x^4+x^3+1、初期値 010101、最後にゼロ6bitを処理(ALG Table 20、29 と一致)。
- 対象は、フレーム7〜18の24bit。並べる順は、**フレームごとに bit2、bit3**。

順序は、TI-F29 の 38.3.5 Figure 38-7 に示されています。はじめはこの資料を見つけられず、MDPI Table 4 にある、市販のHIL装置(dSPACE)と照合済みの2例を、4通りの順序で計算して決めました。結果は図と一致します。

| 順序 | 16bit形式の例(正解35) | 12bit形式の例(正解7) |
|---|---|---|
| **フレームごとに bit2、bit3** | **35** | **7** |
| フレームごとに bit3、bit2 | 25 | 14 |
| bit2を全部、bit3を全部 | 49 | 28 |
| bit3を全部、bit2を全部 | 19 | 14 |

2例とも合うのは1通りだけです。

### 手計算 3: Short、ID 10、データ 211(0xD3)

5 →(A ^ 表[5]=3)9 →(D ^ 表[9]=12)1 →(3 ^ 表[1]=13)14 → 最後に 表[14] = **8**(MDPIの例と一致)。

## 時間の許容差

**次の3つは別のものです。**

| 許容差 | 値 | だれの要件か | 根拠 |
|---|---|---|---|
| 送信側のtick精度 | 公称値の±20% | 送信側 | MCHP、ST、IFX-TX、PAT |
| 送信側(ポーズあり、1ms以内) | -20%〜+18% | 送信側 | **未確認**(正規の公開資料では見つからず) |
| 同期パルスの受信範囲 | 公称56 tickの±25% | 受信側 | IFX、ST、TI-F29。MCHPは±20% |
| 連続する同期パルスの差 | ±1.5625%(1/64) | 受信側が検出 | MCHP、IFX、TI、PAT |

- 受信側は、同期パルスの実測値 ÷ 56 を1 tickとして、残りの区間を読みます。だから送信側が±20%ずれていても読めます。
- 282 tick × 3us × 1.18 = 998us なので、「ポーズあり、1ms以内」の +18% は計算上つじつまが合います。ただし計算は根拠の代わりにならないため、未確認のままにします。

## 受信側の異常検出

| 異常 | 根拠 |
|---|---|
| 同期パルスが±25%を外れた | IFX、ST |
| 連続する同期パルスの差が1.5625%を超えた | IFX、TI、MCHP |
| ニブルが12 tick未満、または27 tickを超えた | MCHP 5.5、IFX |
| ニブル数の過不足 | IFX、ST |
| CRC不一致 | IFX、ST、MCHP |

- **検出後と復帰**: 異常のあったフレームのデータは使わず、次の正しい同期パルスから受信をやり直します(MCHP 5.5)。
- **ポーズと同期が近いとき**: ポーズは12〜768 tickなので、56 tick付近にもなります。MCHP 5.5 は、ポーズを同期と取り違える可能性を注意しています。このアプリの受信側は、同期を待っている間に「同期に見える区間」が2つ続いたら、後のほうを同期とします。2つ目が同期なら、直後のニブル(27 tick以下)ではありえないからです。受信中は、CRCの次がポーズと分かっているので迷いません。

## 製品ごとに決める値

tickの公称値、データニブル数、CRC方式、ポーズの有無と長さ、Slow Channelの有無と形式、データの割り付け、断線と短絡の判定時間、1/64を超えた後にどの同期を次の基準にするか。

## 学習用に決めた値

- 信号はLow 0V、High 5V の矩形波。立ち上がりと立ち下がりの傾きはありません。
- 受信側のしきい値は、下がるとき1.5V、上がるとき3.5V。規格のしきい値ではありません。
- 断線は「受信側のプルアップでHighのまま」、短絡は「GNDへの短絡でLowのまま」としています。
- 1/64を超えた同期は採用せず、次の同期と1/64以内でそろったら、新しい基準として採用します。

## 資料間の食い違い

| 項目 | 食い違い | 扱い |
|---|---|---|
| 送信側のクロック許容差 | TIは本文で±20%、2.1章で±25% | ±20%。±25%は受信側の範囲(IFX、ST)と区別 |
| CRC4の対象 | TIは「ヘッダーも含む」、他の3資料は「データのみ」 | データのみ。ステータスを含める製品設定はある(IFX、MLX) |
| tickの上限 | 特許(PAT)は3〜10us、他は3〜90us | 3〜90us |
| tickの単位 | STの1か所に「3〜90 ms」 | 誤記とみて us |
| Low時間 | STは「4 tickより長い」、NXPは「5 tick以上」。3 tickの製品もある | 5 tick以上 |
| 同期パルスの受信範囲 | IFX、ST、TI-F29は±25%、MCHP 5.1は±20%(STは選択できる) | ±25%。原本で確かめる |
| 固定したフレーム長 | 282 tick以上(IFX-TX、MLX、REN)、284 tick以上(MCHP) | 長さの下限は判定に使わない |

## 確認できなかった点

- 送信側の -20%〜+18% の条件。
- 規格原本の章番号の大半。
- 送受信の電圧のしきい値、ニブルごとの時間のぶれ(ジッター)の上限。
