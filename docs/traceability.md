# 要件とテストの対応表

`npm run trace` で作り直します。テストの名前に付けた要件IDを集めたものです。

## SENT

| ID | 対象 | 要件 | 種類 | 確認状態 | テスト |
|---|---|---|---|---|---|
| SENT-01 | 送信側 | 1 tickの公称値は3〜90us | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-02 | 送信側 | 送信側のtickのずれは、公称値の±20%以内 | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-03 | 送信側 | ポーズありで1ms以内に送る場合、tickのずれは-20%〜+18% | 規格 | 未確認 | tests/sent.test.ts |
| SENT-04 | 送信側 | 同期パルスの長さは56 tick(送信側のtickで数える) | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-05 | 送信側 | ステータスニブルの長さは12〜27 tick | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-06 | 送信側 | データニブルの長さは12〜27 tick(12 + 値) | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-07 | 送信側 | データニブルの数は1〜6個 | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-08 | 送信側 | 各パルスのLow時間は5 tick以上 | 規格 | 資料1件のみ | tests/sent.test.ts |
| SENT-09 | 送信側 | CRCは推奨方式で計算する(初期値5、最後にゼロ4bitを処理、対象はデータのみ) | 規格 | 公開資料で確認 | tests/review.test.ts、tests/sent.test.ts |
| SENT-10 | 送信側 | ポーズの長さは12〜768 tick | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-11 | 受信側 | 同期パルスは、公称56 tickの±25%まで受け入れる | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-12 | 受信側 | 直前の同期パルスとの差が1.5625%(1/64)を超えたら異常とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-13 | 受信側 | 12〜27 tickを外れたニブルを異常とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-14 | 受信側 | CRCが合わないフレームのデータを使わない | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-15 | 受信側 | ニブル数の過不足を異常とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-16 | 送信側 | Shortメッセージは16フレーム。bit3は先頭だけ1、CRC4で守る | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-17 | 送信側 | Enhancedメッセージは18フレーム。bit3は1が6個、続いて0 | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-18 | 送信側 | EnhancedのCRC6は、フレーム7〜18のbit2、bit3を交互に並べた24bitから計算する | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-19 | 受信側 | Slow Channelは、必要な数のフレームを続けて正しく受け取ったときだけ完了とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-20 | 受信側 | 電圧のしきい値(Lowとみなす電圧、Highとみなす電圧) | 学習用 | 未確認 | tests/sent.test.ts |
| SENT-21 | 送信側 | データの割り付け、ニブル数、ポーズの有無、送信周期の選び方 | 製品ごと | 未確認 | **なし** |

## LIN

| ID | 対象 | 要件 | 種類 | 確認状態 | テスト |
|---|---|---|---|---|---|
| LIN-01 | 送信側 | 通信の速さは1～20kbit/s | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-02 | 送信側 | Breakは、ドミナントが13bit以上 | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-03 | 送信側 | Breakの後のデリミタは、リセッシブが1bit以上 | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-04 | 送信側 | Syncの値は0x55 | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-05 | 送信側 | PIDのパリティは P0 = ID0^ID1^ID2^ID4、P1 = !(ID1^ID3^ID4^ID5) | 規格 | 公開資料で確認 | tests/lin.test.ts、tests/review.test.ts |
| LIN-06 | 送信側 | データは1～8byte | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-07 | 送信側 | 1byteは、スタート(0)、データ8bit、ストップ(1)の順に送る | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-08 | 送信側 | チェックサムは、桁上がりを加えながら足して反転する。EnhancedはPIDも含める | 規格 | 公開資料で確認 | tests/lin.test.ts、tests/review.test.ts |
| LIN-09 | 送信側 | ID 0x3Cと0x3Dのチェックサムは、常にClassic | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-10 | 送信側 | ヘッダーの長さは、標準34bit、最大はその1.4倍 | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-11 | 送信側 | レスポンスの長さは、最大で標準 10 ×(データ数 + 1)bitの1.4倍 | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-12 | 送信側 | 送信するとき、ドミナントは電源電圧の20%以下 | 規格 | 資料1件のみ | tests/lin.test.ts |
| LIN-13 | 送信側 | 送信するとき、リセッシブは電源電圧の80%以上 | 規格 | 資料1件のみ | tests/lin.test.ts |
| LIN-14 | 送信側 | マスターのビットレートのずれは、公称値の±0.5%以内 | 規格 | 資料1件のみ | tests/lin.test.ts |
| LIN-15 | 受信側 | 電源電圧の40%以下をドミナントとして受信する | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-16 | 受信側 | 電源電圧の60%以上をリセッシブとして受信する | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-17 | 受信側 | 受信側の時計で11bit以上のドミナントをBreakとする | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-18 | 受信側 | Syncから測った速さが、公称値の±14%以内なら受け入れる | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-19 | 受信側 | Syncが0x55でないフレームを使わない | 規格 | 資料1件のみ | tests/lin.test.ts |
| LIN-20 | 受信側 | パリティが合わないヘッダーを無視する | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-21 | 受信側 | チェックサムが合わないデータを使わない | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-22 | 受信側 | 応答がない、または途中で終わったことを検出する | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-23 | 受信側 | ストップビットが0のbyteを異常とする | 規格 | 公開資料で確認 | tests/lin.test.ts |
| LIN-24 | 受信側 | ビットは、始まりから7/16～10/16の間で読む | 規格 | 資料1件のみ | tests/lin.test.ts |
| LIN-25 | 送信側 | IDの割り付け、データ数、チェックサムの方式、送信の順番と間隔 | 製品ごと | 未確認 | tests/lin.test.ts |
| LIN-26 | 受信側 | ドミナントが続いたとき、短絡とみなすまでの長さ | 学習用 | 未確認 | tests/lin.test.ts |

## CAN

| ID | 対象 | 要件 | 種類 | 確認状態 | テスト |
|---|---|---|---|---|---|
| CAN-01 | 送信側 | 通信の速さは最大1Mbit/s | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-02 | 送信側 | ドミナントの差動電圧(CANH − CANL)は1.5～3V | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-03 | 送信側 | ドミナントのCANHは2.75～4.5V | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-04 | 送信側 | ドミナントのCANLは0.5～2.25V | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-05 | 送信側 | リセッシブの差動電圧(出力)は-0.5～0.05V | 規格 | 資料1件のみ | tests/can.test.ts |
| CAN-06 | 送信側 | SOFからCRCの値まで、同じ値が5bit続いたら反対の値を1bit入れる | 規格 | 公開資料で確認 | tests/can.test.ts、tests/review.test.ts |
| CAN-07 | 送信側 | CRC15は、多項式0x4599、初期値0。スタッフビットを除いたSOFからデータまでを計算する | 規格 | 公開資料で確認 | tests/can.test.ts、tests/review.test.ts |
| CAN-08 | 送信側 | CRCデリミタ、ACKデリミタ、EOF(7bit)はリセッシブ | 規格 | 公開資料で確認 | tests/can.test.ts、tests/review.test.ts |
| CAN-09 | 送信側 | フレームの間に、リセッシブを3bit以上あける | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-10 | 送信側 | エラーフラグが重なったドミナントは6～12bit | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-11 | 送信側 | エラーフラグの後に、リセッシブ8bitのエラーデリミタを送る | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-12 | 送信側 | データは0～8byte | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-13 | 受信側 | 差動電圧0.9V以上をドミナントとして受信する | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-14 | 受信側 | 差動電圧0.5V以下をリセッシブとして受信する | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-15 | 受信側 | スタッフの対象で、同じ値が6bit続いたらスタッフエラーとする | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-16 | 受信側 | CRCが合わないフレームを使わない | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-17 | 受信側 | 正しく受信したノードは、ACKスロットでドミナントを返す | 規格 | 公開資料で確認 | tests/can.test.ts、tests/review.test.ts |
| CAN-18 | 受信側 | RECが127を超えた後で受信に成功したら、119～127に戻す | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-19 | 受信側 | 固定の区間の値が違ったらフォームエラーとする | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-20 | 送信側 | TECかRECが128以上になったノードは、エラーパッシブになる | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-21 | 送信側 | TECが256以上になったノードは、バスオフになる | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-22 | 送信側 | バスオフのノードは、リセッシブ11bitの並びを128回見たら復帰してよい | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-23 | 送信側 | 送信の誤りでTECを8増やし、成功で1減らす。受信の誤りでRECを1か8増やし、成功で1減らす | 規格 | 公開資料で確認 | tests/can.test.ts |
| CAN-24 | 送信側 | IDの割り付け、ビットレート、サンプル点、送信の間隔 | 製品ごと | 未確認 | **なし** |
| CAN-25 | 受信側 | リセッシブからドミナントへの変化のたびに、ビットの始まりを合わせ直す | 学習用 | 未確認 | **なし** |

## FD

| ID | 対象 | 要件 | 種類 | 確認状態 | テスト |
|---|---|---|---|---|---|
| FD-01 | 送信側 | はじめと終わりの区間の速さは最大1Mbit/s | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-02 | 送信側 | データ区間の速さの上限 | 製品ごと | 公開資料で確認 | tests/canfd.test.ts |
| FD-03 | 送信側 | ドミナントの差動電圧(CANH − CANL)は1.5～3V | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-04 | 送信側 | ドミナントのCANHは2.75～4.5V | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-05 | 送信側 | ドミナントのCANLは0.5～2.25V | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-06 | 送信側 | リセッシブの差動電圧(出力)は-0.5～0.05V | 規格 | 資料1件のみ | tests/canfd.test.ts |
| FD-07 | 送信側 | SOFからデータの終わりまで、同じ値が5bit続いたら反対の値を1bit入れる | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-08 | 送信側 | CRCの前に、動的スタッフビットの数(mod 8)をグレイコードとパリティの4bitで送る | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-09 | 送信側 | Stuff Countの前と、その後の4bitごとに、直前のビットの反対を入れる | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-10 | 送信側 | 16byte以下はCRC17(0x3685B)、20byte以上はCRC21(0x302899)。初期値は最上位だけ1で、動的スタッフビットとStuff Countを含めて計算する | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-11 | 送信側 | CRCデリミタ、ACKデリミタ、EOF(7bit)はリセッシブ | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-12 | 送信側 | RRSとresは0を送る | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-13 | 送信側 | DLC 9～15は、12、16、20、24、32、48、64byteを表す | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-14 | 送信側 | 送信側がエラーパッシブなら、ESIを1にする | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-15 | 送信側 | BRSのサンプル点で速さを切り替え、CRCデリミタのサンプル点かエラーで元に戻す | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-16 | 送信側 | フレームの間に、リセッシブを3bit以上あける | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-17 | 送信側 | エラーフラグは元の速さで送る。重なったドミナントは6～12bit | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-18 | 送信側 | エラーフラグの後に、リセッシブ8bitのエラーデリミタを送る | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-19 | 受信側 | 差動電圧0.9V以上をドミナントとして受信する | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-20 | 受信側 | 差動電圧0.5V以下をリセッシブとして受信する | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-21 | 受信側 | 動的スタッフの区間で、同じ値が6bit続いたらスタッフエラーとする | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-22 | 受信側 | 固定スタッフビットが直前のビットと同じなら、フォームエラーとする | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-23 | 受信側 | Stuff CountかCRCが合わないフレームを使わない | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-24 | 受信側 | 正しく受信したノードは、ACKスロットでドミナントを返す | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-25 | 受信側 | 固定の区間の値が違ったらフォームエラーとする | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-26 | 送信側 | TECかRECが128以上でエラーパッシブ、TECが256以上でバスオフになる | 規格 | 公開資料で確認 | tests/canfd.test.ts |
| FD-27 | 送信側 | IDの割り付け、2つの速さ、サンプル点、送信側の遅れの補正(TDC) | 製品ごと | 未確認 | **なし** |
| FD-28 | 受信側 | トランシーバの遅れはなく、ACKは1bitだけで判定する。ずれは全部合わせ直す | 学習用 | 未確認 | **なし** |

## テストのない要件

- SENT-21: データの割り付け、ニブル数、ポーズの有無、送信周期の選び方
- CAN-24: IDの割り付け、ビットレート、サンプル点、送信の間隔
- CAN-25: リセッシブからドミナントへの変化のたびに、ビットの始まりを合わせ直す
- FD-27: IDの割り付け、2つの速さ、サンプル点、送信側の遅れの補正(TDC)
- FD-28: トランシーバの遅れはなく、ACKは1bitだけで判定する。ずれは全部合わせ直す
