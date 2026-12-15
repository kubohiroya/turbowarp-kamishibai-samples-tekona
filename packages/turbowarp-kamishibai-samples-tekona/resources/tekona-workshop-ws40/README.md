# 真間の手児奈　40分で求婚者の決めポーズを描きかえる

高校生が自分のノートPCで、8人の求婚者から1人を選ぶ。ポーズを棒人間で設計し、決めポーズの絵と認識モデルを差し替える。自分で試演し、紙芝居全体をSB3ファイルで持ち帰る。

**実施前に確認**　[ポータル](https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/)の試演・保存には、App 4.0.96 のブラウザ用APIを含む公開版を使ってポータルを構築・配信する必要がある。生成機能を含まない公開状態ではSB3の生成・試演・保存はできない。担当者は配布先で[予備の絵とモデルなしの通し操作](fallback.md)を先に行い、未提供時は設計・実演を中心とする代替授業に切り替える。

| 使う人 | 資料 | 使い方 |
| --- | --- | --- |
| 参加者 | [手順](participant.md)・[振り返りシート](reflection-worksheet.md) | 事前配布または印刷。終了時は必須3問だけでよい |
| 参加者・保護者・学校 | [写真とデータの扱い](privacy.md) | 参加方法、撮影・公開する範囲を事前に選ぶ |
| 運営 | [事前確認](preflight-checklist.md)・[リハーサル記録](rehearsal-plan.md) | 本番の端末・回線で検証。時間割は35分＋予備5分の計画 |
| 当日スタッフ | [進行表](staff.md)・[代替策](fallback.md) | 鑑賞は抜粋。絵の生成中にポーズ学習を進める |
| 開発 | [E2Eテスト](e2e-test-plan.md) | ブラウザでの自動検証と現地での検証を区別する |

## この教材で変更する範囲

[求婚者設定](../../stories/tekona/ws40/suitors.json)と[台本アダプター](../../ws40.js)を使う。選べる人物は入江の漁師、里の若者、歌の上手な若者、機織りの名人の若者、国府の役人、郡司の息子、都の貴族、防人に出る若者。

- **基本：作る絵は1枚。** 選んだ人物の決めポーズ（`kime`）だけを描きかえる。立ち姿と断られたときの絵は元のまま使う。
- **基本：認識モデルは2クラス。** `stand`（気をつけ）と `kime`（決めポーズ）だけを学習する。`rejected` は学習しない。選んだ人物の決めポーズの場面だけで認識を待つ。
- **発展（任意）：** ⑥で `rejected` の絵を1枚追加する。認識を使う場合は `stand`・`kime`・`rejected` の3クラスで学習する。絵だけ足すこともできる。最大8人を個別に登録し、本編・保存時に1つのSB3にまとめる。
- 試演は選んだ人物の場面だけ。ダウンロードは本編。鑑賞版と「クリックで進める」では、どの場面でもポーズを待たない。
- [旧教材](../tekona-workshop/README.md)は、参加者を新しい求婚者として共有作品に追加する別の授業。旧教材の3クラス・3枚の絵・共有作品への提出はこの40分版では不要。

関連する作業は [#61 台本](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/61)、[#62 ポータル](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/62)、[#63 教材・検証](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/63)、[Epic #64](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/64) で管理する。
