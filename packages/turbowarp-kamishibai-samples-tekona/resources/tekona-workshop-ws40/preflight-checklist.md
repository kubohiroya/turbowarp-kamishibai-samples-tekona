# 実施前の確認表

実施日＿＿＿＿　会場＿＿＿＿　学校＿＿＿＿　責任者＿＿＿＿　同時利用予定＿＿台

空欄は未確認。各行に担当・日付と「可／不可／代替」を記入する。学校の規程や利用条件が未確認の機能は使わず、[代替策](fallback.md)を案内する。個別の年齢、アカウント、パスワード、モデルURLはこの表に書かない。

## 1. 教材と回線

[配布先の専用ページ](https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/)・[QRコード](https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/portal-qr.svg)・学校指定の短縮URL＿＿＿＿＿＿＿＿

| 確認すること | 方法 | 担当・日付 | 結果 |
| --- | --- | --- | --- |
| 本番の教材 | 参加者用手順と振り返りシートを事前配布。実際の配布先から開き、ダウンロードしてオフラインで読めるか確認。印刷も用意 | | |
| 短縮URLとQR | 教室後方から読み、両方が同じ専用ページに到達するか確認。短縮URLが使えない場合は上記フルURLとQRを掲示 | | |
| Wi-Fi | SSID・認証方式・登録手順・同時接続上限・学校指定の予備回線を確認。本番相当の台数で一斉に開く | | |
| 外部サービス | 学校のゲスト回線で `kubohiroya.github.io`、学校指定のCopilot、サインイン先、`teachablemachine.withgoogle.com`、モデル配信元を開く。棒人間は専用ページと同じ配信元 | | |
| 実際の読み込み | 「通信を確認」は接続の目安。学校のフィルタ、CDN、CORS、モデルの重みの取得可否は、配布先で実際に撮影・認識・試演まで動かして確認 | | |
| 鑑賞と保存 | 入口の「ポーズ待ちなしで鑑賞する」、[鑑賞版SB3](https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/appreciation.sb3)、予備の絵＋モデルなしで生成した作品を開く。公開版で生成できるかを必ず確認 | | |

## 2. 利用条件と学校の判断

以下は2026年12月15日に公式資料を確認した内容。実施前に再確認し、[データの扱い](privacy.md)を本人・学校・保護者に案内する。

| 確認すること | 根拠と判断 | 担当・日付 | 結果 |
| --- | --- | --- | --- |
| 個人用Copilot | [個人用規約](https://www.microsoft.com/en-us/copilot/termsofuse)では、Microsoftアカウントでのサインインが必要で、最低年齢は原則13歳、地域で異なる。[地域別のアカウント管理条件](https://support.microsoft.com/en-us/accounts-billing/manage/list-of-countries-or-regions-that-have-statutory-age-limits-for-children)では日本の16歳未満は保護者管理。これだけで個別の利用可否は決まらない。学校が許可した範囲で、該当の本人アカウントで確認 | | |
| 学校用Copilot Chat | [Microsoft 365 Educationの年齢属性](https://learn.microsoft.com/en-us/microsoft-365/education/guide/2-baseline/setup/baseline-setup-set-student-age-group)はK–12で `NotAdult`（通常13〜17歳）・`Adult` が対象。`Minor` は不可。学校管理者にライセンス、入口、画像添付・生成可否を確認 | | |
| 画像生成 | [保護者による制限](https://support.microsoft.com/en-us/privacy/microsoft-copilot/young-people)や契約で機能が変わる。全員共通の生成回数は保証しない。使用予定のアカウント種別で、許可済みの資料2枚を添付し1回の生成と保存を試す | | |
| 画像の権利 | 教材画像の送信・生成物の利用が可能か確認。個人用規約では生成元を示す印やコンテンツ資格情報の削除・変更等を禁止。画像変換を含む利用条件を確認できない場合は予備の絵を使う | | |
| Teachable Machine | [Googleの利用規約](https://policies.google.com/terms?hl=ja)と[アカウント年齢条件](https://support.google.com/accounts/answer/1350409?hl=ja)では、日本で個人のGoogleアカウントを自分で管理できるのは原則13歳から。TM固有の最低年齢や公開時のログイン要否は[FAQ](https://teachablemachine.withgoogle.com/faq)で確定できず、当日の画面と学校の利用許可を確認 | | |
| 撮影と公開 | 私物PCでの生成AI利用、カメラ撮影、クラウド公開、必要な保護者同意、作品持ち帰りを別々に確認。公開モデルの保持期間と削除方法が不明でも公開できるか学校が判断 | | |

## 3. 端末ごとの通し操作

各欄に担当・日付・結果を記入。学校の端末管理（MDM）の制限を変えずに試す。

| 操作 | Windows | macOS | Chromebook |
| --- | --- | --- | --- |
| OS、使用ブラウザ名と版、ブラウザの保存領域を確認 | | | |
| カメラの許可後に自分だけが映り、確認後に止まる。拒否した場合はモデルなしで進める | | | |
| 「音を確認」でテスト音が聞こえ、鑑賞中の音声も届く | | | |
| 棒人間の編集・コピーまたは保存、画像の選択とドロップができる | | | |
| 許可された範囲でTM撮影、学習、公開、リンク確認、タブを閉じて試演できる | | | |
| 再読み込みで画像・URLが戻り、消去後は残らない | | | |
| SB3がダウンロードでき、保存先が分かり、対応プレイヤーで再読込できる | | | |

## 4. 予備と実施判断

- [ ] 全員分の元の絵を表示し、選んだ人物の「予備の絵を使う」を試した。
- [ ] 「モデルなしで進む」で、撮影・公開なしの試演と保存を確認した。
- [ ] 予備モデルを使う場合は、撮影者の同意、公開範囲と期限、対応するポーズの見本、1番目「気をつけ」、2番目「決めポーズ」の順番、会場での実認識を確認した。
- [ ] 回線停止時に使える手元の鑑賞素材と紙の教材を用意した。
- [ ] [リハーサル](rehearsal-plan.md)で初心者の完了時刻、予備への切替、未完了工程を記録した。

実施判断（通常／一部代替／代替授業／延期）＿＿＿＿　未解決事項と担当＿＿＿＿
