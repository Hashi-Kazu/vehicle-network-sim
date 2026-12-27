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
| SENT-08 | 送信側 | 各パルスのLow時間は5 tick以上 | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-09 | 送信側 | CRCは推奨方式で計算する(初期値5、最後にゼロ4bitを処理、対象はデータのみ) | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-10 | 送信側 | ポーズの長さは12〜768 tick | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-11 | 受信側 | 同期パルスは、公称56 tickの±25%まで受け入れる | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-12 | 受信側 | 直前の同期パルスとの差が1.5625%(1/64)を超えたら異常とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-13 | 受信側 | 12〜27 tickを外れたニブルを異常とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-14 | 受信側 | CRCが合わないフレームのデータを使わない | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-15 | 受信側 | ニブル数の過不足を異常とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-16 | 送信側 | Shortメッセージは16フレーム。bit3は先頭だけ1、CRC4で守る | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-17 | 送信側 | Enhancedメッセージは18フレーム。bit3は1が6個、続いて0 | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-18 | 送信側 | EnhancedのCRC6は、フレーム7〜18のbit2、bit3を交互に並べた24bitから計算する | 規格 | 資料1件のみ | tests/sent.test.ts |
| SENT-19 | 受信側 | Slow Channelは、必要な数のフレームを続けて正しく受け取ったときだけ完了とする | 規格 | 公開資料で確認 | tests/sent.test.ts |
| SENT-20 | 受信側 | 電圧のしきい値(Lowとみなす電圧、Highとみなす電圧) | 学習用 | 未確認 | tests/sent.test.ts |
| SENT-21 | 送信側 | データの割り付け、ニブル数、ポーズの有無、送信周期の選び方 | 製品ごと | 未確認 | **なし** |

## テストのない要件

- SENT-21: データの割り付け、ニブル数、ポーズの有無、送信周期の選び方
