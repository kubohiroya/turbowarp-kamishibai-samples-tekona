# 作品紹介用サムネイル

2026-12-15のApp 4.0.100で生成したオフラインWeb版から、タイトルと従来と同じ静止3構図を再撮影した。`manifest.json`に撮影に使ったHTML・対応する配布SB3、構図、入力と画像のSHA-256を記録する。ローカルHTTPで生成済みHTMLをChromiumに読み込み、Stageと衣装のロード後に960×720で撮影した。カメラとポーズ認識は使わない。鑑賞用の別のリモート再生版（App 4.0.99固定元）はこの撮影に使用していない。

`node --test scripts/thumbnail-gallery.test.ts`で配信と鮮度検査を検証する。Pages生成時に元の絵・配置・App参照の変更を検出した場合は画像を再撮影し、manifestを更新する。ハッシュだけを更新して再撮影済みとして扱わない。

`capture-dsl4-artifacts.lock.json` は撮影時の生成記録。現行の生成記録と差がある場合は、撮影時のハッシュを照合した上で、App・生成ツール・再生用SB3・Web版の記録が一致することを確認する。再撮影時は新しい生成記録を保存する。

画像はmanifestの内容ハッシュを含む`media/card-scenes-<hash>/`へ配信し、作品詳細ページから参照する。版付きSB3・Web・既存のcard-scenes URLは保持する。一覧側は同じmedia URLへ追従する。

切戻しは本変更をrevertし、以前の画像参照とPages生成へ戻す。App・npm公開は不要。
