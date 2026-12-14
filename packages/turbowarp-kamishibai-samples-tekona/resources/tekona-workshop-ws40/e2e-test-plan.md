# 40分WSポータル E2Eテスト設計（#63）

対象：#62の専用UI（`site/ws40/`、hashで工程を切り替える：`#/portal`・`#/suitor`・`#/draw`・`#/copilot`・`#/import`・`#/tm`・`#/build`）。
前提の契約：stick-figure-draw埋め込みpostMessage v1、SB3生成アダプター`buildWorkSb3({suitorId, kimePng, modelUrl, mode, signal})`、
求婚者設定`stories/tekona/ws40/suitors.json`（共通契約、オーケストレーター決定・初版）。

雛形：[`/scripts/ws40-e2e.test.ts`](../../../../scripts/ws40-e2e.test.ts)（`node:test`＋`playwright`。既存の`scripts/*.test.ts`・`verify-tekona.mjs`と同じ構成）。

```sh
# ポータルを配信して実行（例）
WS40_BASE_URL=http://127.0.0.1:4173/ws40/ node --test scripts/ws40-e2e.test.ts
# 選択可能な求婚者を指定（既定は仮の ryoshi,utabito,gunji,sakimori。#61確定後はsuitors.jsonから読む）
WS40_SUITORS=ryoshi,utabito WS40_BASE_URL=... node --test scripts/ws40-e2e.test.ts
```

`WS40_BASE_URL`が無ければ全件skipする。CIの既定の`node --test`対象には入れない（ブラウザと配信が必要なため）。
#62完成後、Pages workflowに組み込むか、別の手動workflowにするかを決める。

## 1. 方針

* **外部サービスに依存しない**：TMのモデルURL（`https://teachablemachine.withgoogle.com/models/**`）は`context.route`で固定フィクスチャに差し替える。
  Copilotは自動操作しない（リンクとコピーだけ検証）。実サービスとの結合は[リハーサル](rehearsal-plan.md)で確認する。
* **カメラ**：Chromiumの疑似カメラ（`--use-fake-device-for-media-stream`、`--use-fake-ui-for-media-stream`）。
  疑似映像ではポーズ認識の成否を判定できないため、「認識で場面が進む」は手動・リハーサルで確認する。
* **時間計測**：生成・試演開始の所要をログに出す。#62の暫定目標（画像・URL登録1分以内、SB3生成と試演開始各15秒以内）の閾値判定は、
  リハーサル実測で目標を確定してから入れる。
* **退行**：旧参加者追加型教材（`resources/tekona-workshop/`、`stories/tekona/workshop.config.json`）は本テストの対象外。既存の検証を変えない。

## 2. テストケース

| ID | 区分 | ケース | 期待結果 | 雛形の状態 |
| --- | --- | --- | --- | --- |
| E01 | 環境確認 | カメラ・音声・通信のチェック表示 | 3項目の状態が出る。確認後カメラが止まる | 骨格＋TODO |
| E02 | 各求婚者 | 選択可能な全求婚者で、選択→画像登録→URL登録→SB3生成→試演開始 | 停止・例外なし。所要をログ出力 | 実装（selector案） |
| E03 | 画像誤入力 | PNG/JPEG/WebPは受付、偽PNG・GIF・上限超過は拒否 | 受付はプレビュー表示、拒否は日本語エラー | 実装＋D&D・調整はtodo |
| E04 | URL誤入力 | 空欄、非URL、http、許可外ホスト、TM以外のパス、404、画像モデル、クラス名違い、空白・`model.json`付き | 各々日本語エラー。最後は正規化して受付 | 実装＋通信断はtodo |
| E05 | 2クラスモデル | `stand`/`kime`で生成・試演。3クラスの扱い | 2クラスで動く。3クラスは確定方針どおり | 実装（3クラスは方針待ち） |
| E06 | 状態復元 | 再読込後に求婚者・画像・URLが戻る。やり直しで消える。壊れた保存値でも起動 | 復元・消去・起動 | 実装＋破損はtodo |
| E07 | SB3再読込 | ダウンロードしたSB3を展開し、`project.json`にモデルURL。選択人物の`kime`差替え・他人物とrejectedの認識無効を照合。ポータル/Web版で再読込し試演 | 一致・再生できる | 一部実装＋TODO（#1394/#61） |
| E08 | 試演 | 選択シーン試演→停止→本編。再生成で前の再生が止まる | 停止せず開始 | 実装＋再生成はtodo |
| E09 | カメラ解放 | 試演停止・工程移動・タブ非表示でカメラ停止。TM使用中の競合案内 | アクティブなトラック0。日本語案内 | 実装（計数手段はTODO）＋競合はtodo |
| E10 | 外部送信なし | 一連の操作でGET以外の通信がない | 送信なし | 実装 |
| E11 | Copilot | 依頼文のコピー、別タブリンク（`target=_blank`、`rel=noopener`） | クリップボードに依頼文 | todo |
| E12 | 棒人間 | 契約v1：`ready`→`confirm`でPNG（720×720）、不正originを無視 | PNG取得、偽メッセージ無視 | todo |

手動・リハーサルで確認するもの（自動化しない）：実カメラでの`kime`認識、TMとポータルのカメラ競合、Copilotの実生成、
Windows/macOS/Chromebook各ブラウザ、ゲストWi-Fiでの同時接続。

## 3. `data-testid`の提案（#62へ）

雛形は次の`data-testid`を前提にしている。#62で別名にする場合は、テスト側の`T`を合わせる。

| testid | 要素 |
| --- | --- |
| `env-camera-status`・`env-audio-status`・`env-network-status` | 環境確認の各状態 |
| `suitor-option-<id>` | 求婚者の選択肢（`<id>`は`suitors.json`の`id`） |
| `suitor-source-image` | 選択人物の元画像 |
| `stick-figure-frame` | 棒人間エディタのiframe |
| `copilot-copy-prompt`・`copilot-open` | 依頼文コピー、Copilotを開く |
| `save-source-image`・`save-stick-png` | 元画像・棒人間の保存 |
| `kime-file-input`・`kime-drop-zone`・`kime-preview`・`kime-error`・`kime-confirm` | 画像取り込み |
| `model-url-input`・`model-url-verify`・`model-url-error`・`model-url-ok` | モデルURL（エラー要素に`data-code`＝`ModelUrlError.code`があると照合が確実） |
| `build-sb3`・`build-error` | SB3生成 |
| `play-scene`・`play-full`・`play-stage`・`play-stop` | 試演・本編・舞台・停止 |
| `download-sb3` | SB3保存 |
| `reset-all` | 最初からやり直す（保存データ消去） |

カメラ解放の検査用に、開発ビルドで`window.__ws40.activeMediaCount()`（`js/media.js`の`activeMediaCount`）を公開するか、
DOMにカメラ使用中の表示を出すかを#62で決める。

## 4. フィクスチャ

* TMモデル：`ws40-e2e-ok`（stand/kime）、`-three`（stand/kime/rejected）、`-wrongclass`（Class 1/2）、`-image`（画像モデル）、`-missing`（404）。
  `metadata.json`の形は最小限の推定。**実モデルの`metadata.json`を1つ取得して項目を合わせる**（TODO）。
* 画像：ページ内のcanvasで生成（PNG/JPEG/WebP、緑背景）。偽PNG・GIF・上限超過（10 MiB＋1、#62の`MAX_IMAGE_BYTES`）。
* 棒人間：iframe内の操作が必要。`copilot`工程の前提（`stickPng`）を満たす方法（テスト用に描画操作を自動化するか、状態を注入するか）を#62と決める。

## 5. #62完成後の作業

1. `data-testid`とテストの`T`を一致させ、全ケースを通す。TODO・todoを実装する。
2. `suitors.json`（#61）から選択可能な求婚者を読み、E02を全員分回す。
3. SB3の中身照合（E07）を#1394のアダプター出力と#61の設定に合わせる。
4. 目標時間の閾値をリハーサル実測で決め、E02/E08にアサーションを入れる。
5. 実行場所（Pages workflowのPR時、または手動workflow）を決める。
