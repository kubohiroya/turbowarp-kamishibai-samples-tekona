// 40分WSポータルの設定。依存先（stick-figure-draw#1・App#1394・#61）の確定後に値を差し替える。
// 差替え箇所は「TODO(依存先)」で検索できる。

/** 求婚者設定。#61 が samples-tekona の stories/tekona/ws40/suitors.json として作成し、ビルドで data/suitors.json へ配置する。 */
export const SUITORS_URL = 'data/suitors.json';
/** TODO(#61): #61 の suitors.json 確定後、仮データへの退避を削除する。 */
export const SUITORS_FIXTURE_URL = 'data/suitors.fixture.json';
/** suitors.json の画像パス（sourceImage・standImage・rejectedImage。パッケージからの相対）を解決する基準。ビルドで story-assets/ へ複製する。 */
export const STORY_ASSETS_BASE = 'story-assets/';

/**
 * 同梱した stick-figure-draw（固定コミット。取得元とsha256は vendor/stick-figure-draw/SOURCE.json）。
 * ポータルと同一オリジンで配信し、parentOrigin には location.origin を渡す。
 */
export const STICK_FIGURE_DRAW_URL = 'vendor/stick-figure-draw/index.html';
/** 埋め込み時にlocalStorageキーを分けるためのワークショップID（契約1の ws）。 */
export const WORKSHOP_ID = 'tekona-ws40';
/** 同梱エディタが ws 指定時に使う保存キー。「保存したデータを消す」で一緒に消す。 */
export const STICK_FIGURE_STORAGE_KEY = `stick-figure-draw:${WORKSHOP_ID}:state`;

/** TODO(#63): 当日利用するCopilotの入口（個人用/Microsoft 365）を教材改訂で確定する。 */
export const COPILOT_URL = 'https://copilot.microsoft.com/';
export const TEACHABLE_MACHINE_POSE_URL = 'https://teachablemachine.withgoogle.com/train/pose';

/** Teachable MachineモデルURLの許可ホスト。workshop.config.json の見本モデルの配信元も含める。 */
export const ALLOWED_MODEL_HOSTS = Object.freeze([
  'teachablemachine.withgoogle.com',
  'sqs.prof.cuc.ac.jp',
]);
/** TODO(#1394/#61): stand/kime の2クラス案はPoCで確定する。 */
export const REQUIRED_MODEL_CLASSES = Object.freeze(['stand', 'kime']);
// 作品をつくる直前にモデルを確かめ直すときの待ち時間。超えたらモデルなしでつくる。
export const MODEL_RECHECK_TIMEOUT_MS = 5000;

/** 取り込む生成画像の上限。 */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** kimeコスチュームとして書き出すPNGの大きさ（正方形）。TODO(#1394): App側のコスチューム寸法に合わせる。 */
export const KIME_CANVAS_SIZE = 480;

/** 体験・鑑賞リンク。TODO(#61/#63): 浦島太郎・まんじゅうこわいの当日用URLを確定する。 */
export const EXPERIENCE_LINKS = Object.freeze([
  {id: 'urashima', title: '浦島太郎', href: 'https://kubohiroya.github.io/turbowarp-kamishibai-samples/'},
  {id: 'manju-kowai', title: 'まんじゅうこわい', href: 'https://kubohiroya.github.io/turbowarp-kamishibai-samples/'},
]);
export const TEKONA_VIEWING_HREF = '../';

/**
 * 作品の生成と試演（sb3-adapter.js）。ポータルからの相対パス。
 * 材料の一覧は公開時に scripts/ws40-portal.ts の stageWs40Builder が置く（ws40.lock.json と照合済み）。
 * 一覧がなければ（Appのブラウザ向けエントリーを同梱する前）、作品はつくれないと案内する。
 */
export const SB3_MATERIALS_URL = 'build/materials.json';
/** 生成を動かす Web Worker。中止するときは terminate する。 */
export const SB3_WORKER_URL = 'js/sb3-worker.js';
/** 試演の再生ページ（Packagerで作った空の再生ページ。作品は Scratch.vm.loadProject で読み込ませる）。 */
export const SB3_PLAYER_URL = 'player/index.html';
/** 再生ページの読み込みを待つ上限。 */
export const SB3_PLAYER_TIMEOUT_MS = 60000;
