import type { RefObject } from 'react';

const OPERATIONS: [string, string][] = [
  ['はじめて学ぶ', '「基礎」から始めます。波形、2進数と16進数、誤りの見つけ方、測定の道具を、触りながら確かめられます。'],
  ['はじめる', '「見本」を選びます。データを変えると、波形と受信結果がすぐに変わります。'],
  ['区間の意味を見る', '波形の色の付いた場所か、その下の区間の名前を選びます。値と計算の過程が出ます。'],
  ['波形を動かす', '左右にドラッグ。「−」「＋」で縮小と拡大、「全体」で元に戻します。'],
  ['長さを測る', '「時間を測る」を押し、波形の上で2か所を選びます。近くのエッジに合わせます。'],
  ['異常を起こす', '異常の名前を押します。点線は、正常なときの波形です。もう一度押すと戻ります。'],
  ['連続送信', 'フレームの一覧が出ます。フレームの間の差や、複数フレームで分かることを見られます。'],
  ['テスト体験', '架空のECUを相手に、テストの設計、実行、合否の判定、不具合の報告、答え合わせまでを行います(SENT、LIN、CAN)。'],
  ['準拠チェック', '項目を選ぶと、波形の該当する場所が明るくなり、根拠と確認状態が出ます。'],
];

export function HelpDialog({ ref, notice }: { ref: RefObject<HTMLDialogElement | null>; notice: string }) {
  const close = () => ref.current?.close();
  return (
    <dialog ref={ref} className="help" aria-labelledby="help-title" onClick={(e) => e.target === ref.current && close()}>
      <div>
        <header>
          <h2 id="help-title">使い方</h2>
          <button onClick={close}>閉じる</button>
        </header>
        <dl>{OPERATIONS.map(([what, how]) => <div key={what}><dt>{what}</dt><dd>{how}</dd></div>)}</dl>
        <h3>「判定不可」の意味</h3>
        <p>その波形では測れないか、根拠の資料を確認できていない要件です。適合しているという意味ではありません。</p>
        <h3>確認状態</h3>
        <p>「公開資料で確認」は、独立した2つ以上の資料を読んで一致したものです。規格の原本をお持ちなら、照合した項目に印を付けられます。</p>
        <h3>データの保存先</h3>
        <p>学習の進み具合と照合の記録は、このブラウザの中にだけ保存され、外部には送信されません。別の端末で使うときは、メニューの「記録をファイルに保存」を使います。</p>
        <p><strong>{notice}</strong></p>
      </div>
    </dialog>
  );
}
