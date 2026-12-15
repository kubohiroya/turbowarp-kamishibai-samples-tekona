# 真間の手児奈　40分で求婚者の決めポーズを描きかえる

高校生が自分のノートPCで、8人の求婚者から1人を選ぶ。ポーズを棒人間で設計し、決めポーズの絵と認識モデルを差し替える。自分で試演し、紙芝居全体をSB3ファイルで持ち帰る。

**実施前に確認**　[ポータル](https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/)の試演・保存にはブラウザ用APIを含む公開版が必要です。使用中のApp版は配布先の[生成情報](https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/build/materials.json)の `app.version` で確認してください。[元の絵とクリックで試演・保存](fallback.md)できることを事前に確かめ、生成機能がない場合は設計・実演を中心とする代替授業に切り替えます。

| 使う人 | 資料 | 使い方 |
| --- | --- | --- |
| 参加者 | [手順](participant.md)・[振り返りシート](reflection-worksheet.md) | 事前配布または印刷。終了時は必須3問だけでよい |
| 参加者・保護者・学校 | [写真とデータの扱い](privacy.md) | 参加方法、撮影・公開する範囲を事前に選ぶ |
| 運営 | [事前確認](preflight-checklist.md)・[リハーサル記録](rehearsal-plan.md) | 本番の端末・回線で検証。時間割は35分＋予備5分の計画 |
| 当日スタッフ | [進行表](staff.md)・[代替策](fallback.md) | 鑑賞は抜粋。絵の生成中にポーズ学習を進める |
| 進行役 | [考証メモ](../tekona-workshop/research-notes.md) | 時代背景や登場人物について話し合うときの参考資料 |
| 開発 | [E2Eテスト](e2e-test-plan.md) | ブラウザでの自動検証と現地での検証を区別する |

## この教材で変更する範囲

[求婚者設定](../../stories/tekona/ws40/suitors.json)と[台本アダプター](../../ws40.js)を使う。選べる人物は入江の漁師、里の若者、歌の上手な若者、機織りの名人の若者、国府の役人、郡司の息子、都の貴族、防人に出る若者。

- **基本：作る絵は1枚。** 選んだ人物の決めポーズ（`kime`）だけを描きかえる。立ち姿と断られたときのポーズの絵は元のまま使う。
- **基本：認識モデルは2クラス。** ⑤で上から1番目「気をつけ」、2番目「決めポーズ」を学習する。クラス名は変えない。選んだ人物の決めポーズの場面だけで認識を待つ。
- **発展（任意）**　③で「B. 発展」を選び、2つの姿勢を確定する。④で2枚を別々に依頼する。認識も使う場合は⑤で3番目に「断られたときのポーズ」を加えて学習する。⑥で2枚を登録し、⑦で進め方を選ぶ。最大8人を個別に登録し、本編・保存時に1つのSB3にまとめる。
- 「選んだ求婚者の場面を試す」は1人分の試演。「本編を通して見る」と「作品を保存（SB3）」には選択中の人物と他の登録済みの人物が入る。「クリックで進める」はその人物だけに適用される。鑑賞版は全員の場面でポーズを待たない。
- [旧教材（新しい求婚者を追加する授業）](../tekona-workshop/README.md)は、参加者を新しい求婚者として共有作品に追加する別の授業。旧教材の3クラス・3枚の絵・共有作品への提出はこの40分版では不要。

関連する作業は [#61 台本](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/61)、[#62 ポータル](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/62)、[#63 教材・検証](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/63)、[Epic #64](https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/issues/64) で管理する。
