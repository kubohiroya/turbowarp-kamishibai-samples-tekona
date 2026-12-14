// 40分WSポータル（#62）のE2Eテスト雛形（#63）。設計は
// packages/turbowarp-kamishibai-samples-tekona/resources/tekona-workshop-ws40/e2e-test-plan.md を参照。
//
// 実行: WS40_BASE_URL=http://127.0.0.1:4173/ws40/ node --test scripts/ws40-e2e.test.ts
// WS40_BASE_URL が無いときは全件 skip する（CIの既定の node --test には含めない）。
// セレクターは e2e-test-plan.md の data-testid 案。#62 の画面確定後に合わせる（TODO(#62)）。

import assert from 'node:assert/strict';
import test, {after, before, describe} from 'node:test';

const BASE_URL = process.env.WS40_BASE_URL ?? '';
const SKIP = BASE_URL ? false : 'WS40_BASE_URL が未設定（#62 のポータルを起動して指定する）';

/** テストIDの案（e2e-test-plan.md 3節）。TODO(#62): 実装の属性名に合わせる。 */
const T = {
  envCamera: 'env-camera-status',
  envAudio: 'env-audio-status',
  envNetwork: 'env-network-status',
  suitorOption: (id: string) => `suitor-option-${id}`,
  sourceImage: 'suitor-source-image',
  stickFrame: 'stick-figure-frame',
  copyPrompt: 'copilot-copy-prompt',
  openCopilot: 'copilot-open',
  saveSource: 'save-source-image',
  saveStick: 'save-stick-png',
  imageInput: 'kime-file-input',
  imageDrop: 'kime-drop-zone',
  imagePreview: 'kime-preview',
  imageError: 'kime-error',
  imageConfirm: 'kime-confirm',
  modelUrlInput: 'model-url-input',
  modelUrlVerify: 'model-url-verify',
  modelUrlError: 'model-url-error',
  modelUrlOk: 'model-url-ok',
  buildButton: 'build-sb3',
  buildError: 'build-error',
  tryScene: 'play-scene',
  playFull: 'play-full',
  stage: 'play-stage',
  stopPlay: 'play-stop',
  downloadSb3: 'download-sb3',
  resetAll: 'reset-all',
} as const;

const TM_ORIGIN = 'https://teachablemachine.withgoogle.com';
const MODEL_OK = `${TM_ORIGIN}/models/ws40-e2e-ok/`;
const MODEL_THREE = `${TM_ORIGIN}/models/ws40-e2e-three/`;
const MODEL_WRONG_CLASS = `${TM_ORIGIN}/models/ws40-e2e-wrongclass/`;
const MODEL_IMAGE_KIND = `${TM_ORIGIN}/models/ws40-e2e-image/`;
const MODEL_404 = `${TM_ORIGIN}/models/ws40-e2e-missing/`;

/** TMのポーズモデル metadata.json の最小形。TODO(#63): 実モデルの metadata.json を1つ取得して項目を合わせる。 */
function poseMetadata(labels: string[], packageName = '@teachablemachine/pose') {
  return {tfjsVersion: '1.3.1', tmVersion: '2.4.0', packageVersion: '0.8.6', packageName, modelName: 'ws40-e2e', labels};
}
const MODEL_JSON = {modelTopology: {}, weightsManifest: [], format: 'layers-model'};

const MODEL_FIXTURES: Record<string, {status: number; metadata?: unknown}> = {
  'ws40-e2e-ok': {status: 200, metadata: poseMetadata(['stand', 'kime'])},
  'ws40-e2e-three': {status: 200, metadata: poseMetadata(['stand', 'kime', 'rejected'])},
  'ws40-e2e-wrongclass': {status: 200, metadata: poseMetadata(['Class 1', 'Class 2'])},
  'ws40-e2e-image': {status: 200, metadata: poseMetadata(['stand', 'kime'], '@teachablemachine/image')},
  'ws40-e2e-missing': {status: 404},
};

/** 選択可能な求婚者。TODO(#61): stories/tekona/ws40/suitors.json の selectable から読む。 */
const SUITOR_IDS = (process.env.WS40_SUITORS ?? 'ryoshi,utabito,gunji,sakimori').split(',').filter(Boolean);

type Pw = typeof import('playwright');
type Browser = import('playwright').Browser;
type BrowserContext = import('playwright').BrowserContext;
type Page = import('playwright').Page;

let pw: Pw;
let browser: Browser;

before(async () => {
  if (SKIP) return;
  pw = await import('playwright');
  browser = await pw.chromium.launch({
    // 実カメラの代わりに Chromium の疑似カメラを使い、許可ダイアログを自動で許可する。
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
});

after(async () => {
  await browser?.close();
});

async function newContext(): Promise<BrowserContext> {
  const context = await browser.newContext({locale: 'ja-JP', acceptDownloads: true, permissions: ['camera']});
  // 外部のTMモデルは固定のフィクスチャに差し替える（実サービスへ送信しない）。
  await context.route(`${TM_ORIGIN}/models/**`, async (route) => {
    const url = new URL(route.request().url());
    const [, , id, file] = url.pathname.split('/');
    const fixture = MODEL_FIXTURES[id ?? ''];
    if (!fixture || fixture.status !== 200) return route.fulfill({status: fixture?.status ?? 404, body: 'not found'});
    const body = file === 'model.json' ? MODEL_JSON : file === 'metadata.json' ? fixture.metadata : null;
    if (!body) return route.fulfill({status: 404, body: 'not found'});
    return route.fulfill({status: 200, contentType: 'application/json', headers: {'access-control-allow-origin': '*'}, body: JSON.stringify(body)});
  });
  return context;
}

async function openPortal(context: BrowserContext, step = 'portal'): Promise<Page> {
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  (page as Page & {ws40Errors?: string[]}).ws40Errors = errors;
  await page.goto(new URL(`#/${step}`, BASE_URL).href);
  return page;
}

const byId = (page: Page, id: string) => page.getByTestId(id);

/** ページ内のcanvasで指定形式の画像を作る（外部ファイルに依存しない）。 */
async function makeImage(page: Page, type: 'image/png' | 'image/jpeg' | 'image/webp', size = 480): Promise<Buffer> {
  const dataUrl = await page.evaluate(([mime, edge]) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = edge as number;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#00ff00';
    ctx.fillRect(0, 0, edge as number, edge as number);
    ctx.fillStyle = '#333';
    ctx.fillRect((edge as number) * 0.4, (edge as number) * 0.1, (edge as number) * 0.2, (edge as number) * 0.8);
    return canvas.toDataURL(mime as string);
  }, [type, size] as const);
  return Buffer.from(dataUrl.split(',')[1]!, 'base64');
}

async function selectSuitor(page: Page, suitorId: string) {
  await page.goto(new URL('#/suitor', BASE_URL).href);
  await byId(page, T.suitorOption(suitorId)).click();
  await assert.doesNotReject(byId(page, T.sourceImage).waitFor());
}

async function importKime(page: Page, image: Buffer, name = 'kime.png', mimeType = 'image/png') {
  await page.goto(new URL('#/import', BASE_URL).href);
  await byId(page, T.imageInput).setInputFiles({name, mimeType, buffer: image});
}

async function verifyModel(page: Page, url: string) {
  await page.goto(new URL('#/tm', BASE_URL).href);
  await byId(page, T.modelUrlInput).fill(url);
  await byId(page, T.modelUrlVerify).click();
}

/** 求婚者を選び、絵とモデルを登録し、SB3生成まで進める共通手順。 */
async function prepareWork(page: Page, suitorId: string) {
  await selectSuitor(page, suitorId);
  // TODO(#62/stick-figure-draw#1): 棒人間は iframe 内の操作が必要。copilot 工程の前提（stickPng）を満たす方法を決める。
  await importKime(page, await makeImage(page, 'image/png'));
  await byId(page, T.imageConfirm).click();
  await verifyModel(page, MODEL_OK);
  await byId(page, T.modelUrlOk).waitFor();
  await page.goto(new URL('#/build', BASE_URL).href);
  await byId(page, T.buildButton).click();
}

async function activeCameraTracks(page: Page): Promise<number> {
  // TODO(#62): ポータルが window.__ws40?.activeMediaCount() を開発用に公開するか、DOM上の表示で判定するかを決める。
  return page.evaluate(() => (window as unknown as {__ws40?: {activeMediaCount(): number}}).__ws40?.activeMediaCount() ?? -1);
}

describe('ws40 E2E', {skip: SKIP}, () => {
  describe('E01 環境確認', () => {
    test('カメラ・音声・通信のチェックが表示され、終了後にカメラが止まる', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await byId(page, T.envCamera).waitFor();
      await byId(page, T.envAudio).waitFor();
      await byId(page, T.envNetwork).waitFor();
      // TODO(#62): チェック完了の操作と、完了後に activeCameraTracks が 0 になることを確認する。
      await context.close();
    });
  });

  describe('E02 各求婚者で生成・試演できる', () => {
    for (const suitorId of SUITOR_IDS) {
      test(`求婚者 ${suitorId}: 登録→SB3生成→試演開始`, async () => {
        const context = await newContext();
        const page = await openPortal(context);
        const started = performance.now();
        await prepareWork(page, suitorId);
        await byId(page, T.tryScene).waitFor({timeout: 15_000});
        const buildMs = performance.now() - started;
        // #62 の暫定目標：SB3生成・試演開始 各15秒以内（ここでは計測を出力し、閾値判定はリハーサル後に確定）。
        console.log(`[ws40-e2e] ${suitorId} build-ready ms=${Math.round(buildMs)}`);
        await byId(page, T.tryScene).click();
        await byId(page, T.stage).waitFor({timeout: 15_000});
        assert.deepEqual((page as Page & {ws40Errors?: string[]}).ws40Errors, []);
        await context.close();
      });
    }
  });

  describe('E03 画像の誤入力', () => {
    const cases: Array<[string, (page: Page) => Promise<{name: string; mimeType: string; buffer: Buffer}>, boolean]> = [
      ['PNGは受け付ける', async (page) => ({name: 'kime.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')}), true],
      ['JPEGは受け付ける', async (page) => ({name: 'kime.jpg', mimeType: 'image/jpeg', buffer: await makeImage(page, 'image/jpeg')}), true],
      ['WebPは受け付ける', async (page) => ({name: 'kime.webp', mimeType: 'image/webp', buffer: await makeImage(page, 'image/webp')}), true],
      ['拡張子だけPNGのテキストは拒否', async () => ({name: 'kime.png', mimeType: 'image/png', buffer: Buffer.from('not an image')}), false],
      ['GIFは拒否', async () => ({name: 'kime.gif', mimeType: 'image/gif', buffer: Buffer.from('474946383961010001000000002c00000000010001000002', 'hex')}), false],
      ['上限超過は拒否', async () => ({name: 'big.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1)}), false],
    ];
    for (const [title, make, ok] of cases) {
      test(title, async () => {
        const context = await newContext();
        const page = await openPortal(context);
        await selectSuitor(page, SUITOR_IDS[0]!);
        await page.goto(new URL('#/import', BASE_URL).href);
        await byId(page, T.imageInput).setInputFiles(await make(page));
        if (ok) {
          await byId(page, T.imagePreview).waitFor();
        } else {
          const message = await byId(page, T.imageError).textContent();
          assert.ok(message && /[ぁ-んァ-ン一-龥]/u.test(message), '日本語のエラーが表示される');
        }
        await context.close();
      });
    }
    test.todo('D&Dで取り込める（dataTransfer を使う dispatchEvent。TODO(#62)）');
    test.todo('位置・余白・回転中心の調整が書き出しPNGに反映される（TODO(#62)）');
  });

  describe('E04 モデルURLの誤入力', () => {
    const cases: Array<[string, string, string | null]> = [
      ['空欄', '', 'empty'],
      ['URLでない文字列', 'teachable machine', 'invalid'],
      ['http（非HTTPS）', 'http://teachablemachine.withgoogle.com/models/abc/', 'not-https'],
      ['許可外ホスト', 'https://example.com/models/abc/', 'host'],
      ['TMのモデル以外のパス', `${TM_ORIGIN}/train/pose`, 'path'],
      ['存在しないモデル（404）', MODEL_404, 'not-found'],
      ['画像モデル', MODEL_IMAGE_KIND, 'model-type'],
      ['クラス名違い', MODEL_WRONG_CLASS, 'classes'],
      ['前後の空白・model.json付きは正規化して受け付ける', `  ${MODEL_OK}model.json  `, null],
    ];
    for (const [title, input, code] of cases) {
      test(title, async () => {
        const context = await newContext();
        const page = await openPortal(context);
        await selectSuitor(page, SUITOR_IDS[0]!);
        await verifyModel(page, input);
        if (code === null) {
          await byId(page, T.modelUrlOk).waitFor();
        } else {
          const error = byId(page, T.modelUrlError);
          await error.waitFor();
          // TODO(#62): エラー要素に data-code を付けるか決める。付ける場合は code を照合する。
          assert.ok(((await error.textContent()) ?? '').length > 0);
        }
        await context.close();
      });
    }
    test.todo('通信断・タイムアウトで日本語エラーが出て、再試行できる（context.setOffline / route.abort）');
  });

  describe('E05 2クラスモデル', () => {
    test('stand/kime の2クラスで生成・試演できる', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await prepareWork(page, SUITOR_IDS[0]!);
      await byId(page, T.tryScene).waitFor({timeout: 15_000});
      await context.close();
    });
    test('3クラス（rejected 付き）も受け付ける', async () => {
      // TODO(#61/#62): 2クラス案の確定後、3クラスを許すか拒否するかを決めてアサーションを直す。
      const context = await newContext();
      const page = await openPortal(context);
      await selectSuitor(page, SUITOR_IDS[0]!);
      await verifyModel(page, MODEL_THREE);
      await byId(page, T.modelUrlOk).waitFor();
      await context.close();
    });
    test.todo('実モデル（運営の予備モデル）で kime を認識すると場面が進む（疑似カメラ映像では判定できないため手動/リハーサルで確認）');
  });

  describe('E06 状態復元', () => {
    test('再読込しても求婚者・画像・モデルURLが戻る', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await prepareWork(page, SUITOR_IDS[0]!);
      await page.reload();
      await page.goto(new URL('#/build', BASE_URL).href);
      // build 工程の前提（求婚者・kimePng・検証済みURL）が復元されていれば build 画面に留まる。
      await byId(page, T.buildButton).waitFor();
      assert.match(page.url(), /#\/build/u);
      await context.close();
    });
    test('「最初からやり直す」で保存データが消える', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await prepareWork(page, SUITOR_IDS[0]!);
      await byId(page, T.resetAll).click();
      await page.goto(new URL('#/build', BASE_URL).href);
      assert.doesNotMatch(page.url(), /#\/build/u, '前提が無いので別工程へ戻される');
      await context.close();
    });
    test.todo('壊れた保存値（IndexedDB を直接書き換え）でも起動できる（normalizeState）');
  });

  describe('E07 SB3再読込', () => {
    test('ダウンロードしたSB3に選択人物の kime とモデルURLが入り、再読込で再生できる', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await prepareWork(page, SUITOR_IDS[0]!);
      const [download] = await Promise.all([page.waitForEvent('download'), byId(page, T.downloadSb3).click()]);
      const path = await download.path();
      assert.ok(path);
      const {unzipSync, strFromU8} = await import('fflate');
      const {readFile} = await import('node:fs/promises');
      const files = unzipSync(new Uint8Array(await readFile(path)));
      assert.ok(files['project.json'], 'project.json がある');
      const project = strFromU8(files['project.json']!);
      assert.ok(project.includes(MODEL_OK), 'モデルURLが含まれる');
      // TODO(#1394/#61): 選択人物の sprite の kime コスチュームが差し替わり、他人物・rejected の認識が無効であることを照合する。
      // TODO(#62): ダウンロードしたSB3をポータル（または既存Web版プレイヤー）へ読み込み直し、試演が始まることを確認する。
      await context.close();
    });
  });

  describe('E08 試演・本編', () => {
    test('選択シーンだけの試演と本編再生が停止せず開始する', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await prepareWork(page, SUITOR_IDS[0]!);
      await byId(page, T.tryScene).click();
      await byId(page, T.stage).waitFor({timeout: 15_000});
      await byId(page, T.stopPlay).click();
      await byId(page, T.playFull).click();
      await byId(page, T.stage).waitFor({timeout: 15_000});
      await context.close();
    });
    test.todo('再生成（画像・URLの変更後）で前の再生が止まり、新しいSB3で再生される');
  });

  describe('E09 カメラ解放', () => {
    test('試演を止める・工程を移る・タブを隠すとカメラが止まる', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      await prepareWork(page, SUITOR_IDS[0]!);
      await byId(page, T.tryScene).click();
      await byId(page, T.stage).waitFor({timeout: 15_000});
      await byId(page, T.stopPlay).click();
      assert.equal(await activeCameraTracks(page), 0);
      // 別タブ（TMを想定）を前面にしたとき visibilitychange で止まる。
      const other = await context.newPage();
      await other.goto('about:blank');
      await other.bringToFront();
      assert.equal(await activeCameraTracks(page), 0);
      await context.close();
    });
    test.todo('Teachable Machine タブがカメラ使用中のとき、ポータルが NotReadableError を日本語で案内する（実機で確認）');
  });

  describe('E10 外部送信なし', () => {
    test('ポータルから許可先以外へ画像・映像を送らない', async () => {
      const context = await newContext();
      const page = await openPortal(context);
      const posts: string[] = [];
      page.on('request', (request) => {
        if (request.method() !== 'GET') posts.push(`${request.method()} ${request.url()}`);
      });
      await prepareWork(page, SUITOR_IDS[0]!);
      assert.deepEqual(posts, [], 'GET 以外の通信が無い');
      await context.close();
    });
  });

  test.todo('E11 Copilot：依頼文のコピーと別タブで開くリンク（clipboard 権限、target=_blank, rel=noopener）');
  test.todo('E12 棒人間エディタ（stick-figure-draw#1 契約 v1）：ready→confirm で PNG が渡る、不正 origin を無視する');
});
