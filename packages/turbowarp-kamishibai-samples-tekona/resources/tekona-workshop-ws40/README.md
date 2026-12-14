# 手児奈 40分BYOD 個人改変型ワークショップ（新版・資料案）

高校生が自分のノートPC（BYOD）とゲストWi-Fiで、短縮URL/QRから専用ページ（ポータル）を開き、
用意済みの求婚者を1人選んで、その「決めポーズ（`kime`）」の絵とポーズ認識モデルを自分で作ったものに差し替え、
自分だけの手児奈の紙芝居を試演・保存する40分版の教材案です（Issue #63、親Epic #64）。

> **この版は資料案です。** 時間・所要はすべて**実測前の案**です。実測値は[`rehearsal-plan.md`](rehearsal-plan.md)の記録表に記入し、
> その結果で進行を調整します。専用UI（#62）が未完成のため、画面の名前・ボタン名は仮です。

## 旧版との関係

| | 旧版（参加者追加型） | 新版（個人改変型、この版） |
| --- | --- | --- |
| 資料の場所 | [`../tekona-workshop/`](../tekona-workshop/README.md)（**変更せず保持**） | このディレクトリ |
| 機材 | 会場PC＋USBカメラ、LAN内掲示板、スタッフが共有作品へ組み込む | 参加者自身のノートPC、ゲストWi-Fi、短縮URL/QR、ブラウザのみ |
| 参加者が作るもの | 新しい求婚者1人（絵3枚・モデル3クラス・セリフ）を共有作品へ提出 | 既存の求婚者1人を選び、`kime`の絵とモデルだけを差し替えた**自分の作品** |
| 編集 | TurboWarp Plus Editorで枠を書き換える | 専用UIで画像とモデルURLを登録し、既存のSB3生成APIで作品を生成（エディタ操作なし） |
| ポーズのクラス | `stand`・`kime`・`rejected`の3つ | `stand`・`kime`の2つ（**暫定**。#61/#62のPoCで確定） |
| 上演 | 全員の求婚者を前方カメラで上演 | 各自のPCで「選択シーンの試演」と「本編」を再生 |

## ファイル

| ファイル | 対象 | 内容 |
| --- | --- | --- |
| [`participant.md`](participant.md) | 参加者（高校生） | 当日の手順、困ったとき |
| [`staff.md`](staff.md) | 進行役・スタッフ | 進行表（0–40分案）、並行化、役割、声かけ |
| [`preflight-checklist.md`](preflight-checklist.md) | 運営 | 事前確認（Wi-Fi、短縮URL/QR、ダウンロード、アカウント・年齢/学校ポリシー、カメラ、音声） |
| [`fallback.md`](fallback.md) | スタッフ | 失敗時の代替策（撮影・公開失敗、画像生成失敗、回線混雑） |
| [`privacy.md`](privacy.md) | 参加者・保護者・学校・スタッフ | 外部サービスに渡るデータ、モデル公開範囲・保持期間、撮影データの扱い |
| [`reflection-worksheet.md`](reflection-worksheet.md) | 参加者 | 振り返りワークシート |
| [`e2e-test-plan.md`](e2e-test-plan.md) | 開発 | E2Eテスト設計と`data-testid`の提案 |
| [`rehearsal-plan.md`](rehearsal-plan.md) | 運営・開発 | リハーサル計画と計測記録表 |

E2Eテストの雛形は[`/scripts/ws40-e2e.test.ts`](../../../../scripts/ws40-e2e.test.ts)です（`WS40_BASE_URL`未設定なら全件skip）。

## 関連Issue・前提

* #61 台本・求婚者設定（`stories/tekona/ws40/suitors.json`）・鑑賞／試演モード
* #62 専用UI（求婚者選択・棒人間エディタ・Copilot・TM・SB3生成の統合）
* kubohiroya/stick-figure-draw#1 埋め込み・PNG連携、kubohiroya/turbowarp-kamishibai-app#1394 SB3生成APIのブラウザ接続
* 最終E2Eと実機リハーサルは#62完成後に行う。

## 未確定事項（〔要確認〕の一覧）

各ファイル中の〔要確認〕を集めたものです。

1. 短縮URL・QRの実URL、ポータルの公開先（#62）。
2. 選択可能な求婚者の一覧（#61の`suitors.json`の`selectable`）。
3. TMのクラス数（`stand`/`kime`の2クラス案）と、各求婚者の`stand`素材の扱い（#61/#62）。
4. Copilotの利用条件：年齢要件（日本での最低年齢）、サインインの要否、画像生成の回数上限、学校アカウント（Microsoft 365 Education）での可否（[`preflight-checklist.md`](preflight-checklist.md) 3節）。
5. Teachable Machineの利用条件・年齢要件、アップロードしたモデルの保持期間・削除方法（[`privacy.md`](privacy.md)）。
6. 会場のゲストWi-Fiで外部サービス（Copilot、TM、モデル配信、CDN）が遮断されていないか。
7. 対象ブラウザ（Windows/macOS/Chromebook）でのカメラ・音声・ダウンロードの挙動。
