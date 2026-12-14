// 40分WSポータルの画面テスト。ブラウザが要るためCIの単体テストとは分けて実行する。
//   NODE_PATH="$(npm root -g)" node --test scripts/ws40-portal.e2e.test.ts
// pnpm install 済みなら NODE_PATH は不要（playwright はdevDependencies）。ブラウザの導入は各自の環境で済ませておく。
import assert from 'node:assert/strict';
import {createServer, type Server} from 'node:http';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';

import {stageWs40Portal} from './ws40-portal.ts';

const require = createRequire(import.meta.url);
const {chromium} = require('playwright');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.join(projectRoot, 'packages/turbowarp-kamishibai-samples-tekona');
const mockEditor = await readFile(path.join(projectRoot, 'scripts/fixtures/ws40/stick-figure-mock.html'), 'utf8');
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

let root: string;
let server: Server;
let origin: string;
let browser: any;

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'ws40-e2e-'));
  await stageWs40Portal({projectRoot, packageRoot, outputDirectory: path.join(root, 'ws40')});
  server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url!, 'http://x').pathname);
    const file = path.join(root, pathname.endsWith('/') ? pathname + 'index.html' : pathname);
    if (!file.startsWith(root)) return response.writeHead(403).end();
    try {
      const body = await readFile(file);
      response.writeHead(200, {'content-type': types[path.extname(file)] ?? 'application/octet-stream'});
      response.end(request.method === 'HEAD' ? undefined : body);
    } catch {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
  browser = await chromium.launch({args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
});

after(async () => {
  await browser?.close();
  server?.close();
  await rm(root, {recursive: true, force: true});
});

const MODEL = 'https://teachablemachine.withgoogle.com/models/Good123/';
const BAD_CLASSES = 'https://teachablemachine.withgoogle.com/models/Wrong123/';

/** editor: mock＝契約1の模擬、real＝同梱した実エディタ、none＝未同梱（404） */
async function newPage({editor = 'mock'}: {editor?: 'mock' | 'real' | 'none'} = {}) {
  const context = await browser.newContext({permissions: ['camera', 'clipboard-read', 'clipboard-write'], acceptDownloads: true});
  await context.addInitScript(() => {
    const streams: MediaStream[] = [];
    (window as any).__streams = streams;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await original(constraints);
      streams.push(stream);
      return stream;
    };
  });
  // 外部への通信はすべて模擬する（学習映像・画像を外へ送らない）。
  await context.route(/^https:\/\//u, async (route: any) => {
    const url: string = route.request().url();
    const model = {modelTopology: {}, weightsManifest: []};
    if (url === MODEL + 'model.json' || url === BAD_CLASSES + 'model.json') return route.fulfill({json: model});
    if (url === MODEL + 'metadata.json') return route.fulfill({json: {packageName: '@teachablemachine/pose', labels: ['stand', 'kime']}});
    if (url === BAD_CLASSES + 'metadata.json') return route.fulfill({json: {packageName: '@teachablemachine/pose', labels: ['Class 1', 'Class 2']}});
    if (url.includes('/models/')) return route.fulfill({status: 404, body: 'not found'});
    return route.fulfill({status: 200, body: 'ok'});
  });
  if (editor !== 'real') {
    await context.route('**/ws40/vendor/stick-figure-draw/index.html*', (route: any) =>
      editor === 'mock'
        ? route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: mockEditor})
        : route.fulfill({status: 404, body: 'not found'}));
  }
  await context.route('**/ws40/js/sb3-adapter.js', async (route: any) => {
    const source = await (await route.fetch()).text();
    route.fulfill({
      contentType: 'text/javascript',
      body: source.replace('validateBuildRequest(request);\n  await delay', "validateBuildRequest(request);\n  if (sessionStorage.getItem('ws40-fail')) { sessionStorage.removeItem('ws40-fail'); throw new Error('テスト用の失敗'); }\n  await delay"),
    });
  });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error: Error) => errors.push(error.message));
  return {context, page, errors};
}

async function open(page: any, hash = '') {
  await page.goto(`${origin}/ws40/${hash}`);
  await page.waitForSelector('html[data-ready="true"]');
}

const order = ['portal', 'suitor', 'draw', 'copilot', 'import', 'tm', 'build'];
async function next(page: any, from: string) {
  await page.click(`#step-${from} [data-next]`);
  await page.waitForSelector(`#step-${order[order.indexOf(from) + 1]}:not([hidden])`);
}

async function makeImage(page: any, mime: string) {
  const base64: string = await page.evaluate(async (type: string) => {
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 400;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#00ff00';
    context.fillRect(0, 0, 300, 400);
    context.fillStyle = '#7a3b1d';
    context.fillRect(110, 60, 80, 300);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), type));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let text = '';
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, mime);
  return Buffer.from(base64, 'base64');
}

test('入口：環境確認のカメラは確認後と画面移動時に必ず止まる', async () => {
  const {context, page, errors} = await newPage();
  await open(page);
  assert.equal(await page.locator('#fixture-notice').isVisible(), false, '#61 の suitors.json を使うので仮データの表示は出ない');
  assert.equal(await page.locator('#experience-links a').count(), 2);
  await page.click('#check-camera');
  await page.waitForSelector('li[data-check="カメラ"][data-ok="true"]');
  assert.equal(await page.locator('#camera-preview').isVisible(), true);
  await page.waitForSelector('text=確認を終えてカメラを止めました', {timeout: 6000});
  assert.equal(await page.evaluate(() => (window as any).__streams.flatMap((s: MediaStream) => s.getTracks()).every((t: MediaStreamTrack) => t.readyState === 'ended')), true);
  // 確認中に次の画面へ進んでも止まる
  await page.click('#check-camera');
  await page.waitForFunction(() => (window as any).__streams.length === 2);
  await page.click('a[href="#/suitor"].ws40-button');
  await page.waitForFunction(() => (window as any).__streams.every((s: MediaStream) => s.getTracks().every((t) => t.readyState === 'ended')));
  assert.equal(await page.evaluate(() => (window as any).__ws40.activeMediaCount()), 0);
  assert.equal(await page.evaluate(() => (document.querySelector('#camera-preview') as HTMLVideoElement).srcObject), null);
  await page.goto(`${origin}/ws40/#/portal`);
  await page.waitForSelector('html[data-ready="true"]');
  await page.click('#check-audio');
  await page.click('#check-network');
  await page.waitForSelector('[data-testid="env-network-status"][data-ok="true"]');
  await page.waitForSelector('[data-testid="env-audio-status"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('前提の欠けた工程を開くと日本語の案内とともに戻る', async () => {
  const {context, page} = await newPage();
  await open(page, '#/build');
  await page.waitForFunction(() => location.hash === '#/suitor');
  assert.equal(await page.textContent('#global-message'), '先に求婚者を選んでください。');
  for (const id of ['ryoshi', 'sato', 'utabito', 'hataori', 'kokufu', 'gunji', 'miyako', 'sakimori']) {
    assert.equal(await page.locator(`input[value="${id}"]`).isEnabled(), true, id);
  }
  assert.equal(await page.locator('#step-suitor small').count(), 0, '制作者向けのメモは表示しない');
  // 8人は4列×2行に並ぶ
  const boxes = await page.locator('#suitor-list .ws40-suitor').evaluateAll((elements) =>
    elements.map((element) => { const r = element.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)]; }));
  assert.equal(new Set(boxes.map(([left]) => left)).size, 4, '4列');
  assert.equal(new Set(boxes.map(([, top]) => top)).size, 2, '2行');
  await context.close();
});

test('棒人間エディタが同梱されていなければPNGの選択に切り替える', async () => {
  const {context, page} = await newPage({editor: 'none'});
  await open(page, '#/suitor');
  await page.check('input[value="ryoshi"]');
  await next(page, 'suitor');
  await page.waitForSelector('#stick-editor-fallback:not([hidden])');
  await page.setInputFiles('#stick-file', {name: 'stick.png', mimeType: 'image/png', buffer: Buffer.from('not png')});
  await page.waitForSelector('#global-message:has-text("PNG・JPEG・WebP")');
  await page.setInputFiles('#stick-file', {name: 'stick.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  await context.close();
});

test('全工程：選択→棒人間→Copilot→取り込み→TM→試演・保存、再読み込みで復元', async () => {
  const {context, page, errors} = await newPage();
  await open(page, '#/suitor');
  await page.check('input[value="ryoshi"]');
  await next(page, 'suitor');

  // 棒人間（契約1の模擬エディタ）
  const frame = page.frameLocator('#stick-editor-host iframe');
  await frame.locator('#c').waitFor();
  const src = await page.getAttribute('#stick-editor-host iframe', 'src');
  const params = new URL(src).searchParams;
  assert.equal(params.get('embed'), '1');
  assert.equal(params.get('parentOrigin'), origin);
  assert.equal(params.get('ws'), 'tekona-ws40');
  await page.click('#stick-export');
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  await page.evaluate(() => delete (document.querySelector('#stick-preview') as HTMLElement).dataset.accepted);
  await frame.locator('#confirm').click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  await next(page, 'draw');

  // Copilot
  assert.match(await page.textContent('#copilot-prompt'), /人物：入江の漁師。〔/u);
  await page.fill('#description', '網を肩にかけた若者。');
  assert.match(await page.textContent('#copilot-prompt'), /人物：入江の漁師。網を肩にかけた若者。/u);
  assert.equal(await page.getAttribute('#copilot-open', 'target'), '_blank');
  await page.click('#copy-prompt');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /#00FF00/u);
  const download = page.waitForEvent('download');
  await page.click('[data-save="stick"]');
  assert.equal((await download).suggestedFilename(), 'bouningen.png');
  await next(page, 'copilot');

  // 取り込み：不正なファイル→日本語エラー、D&DでJPEG、ファイル選択でPNG
  await page.setInputFiles('#generated-file', {name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<svg></svg>')});
  await page.waitForSelector('#import-error:has-text("PNG・JPEG・WebPの画像ではありません")');
  const jpeg = (await makeImage(page, 'image/jpeg')).toString('base64');
  await page.evaluate((data: string) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], 'copilot.jpg', {type: 'image/jpeg'}));
    document.querySelector('#dropzone')!.dispatchEvent(new DragEvent('drop', {dataTransfer: transfer, bubbles: true, cancelable: true}));
  }, jpeg);
  await page.waitForSelector('#adjust-panel[data-source-type="image/jpeg"]');
  assert.equal(await page.locator('#import-error').isHidden(), true);
  await page.setInputFiles('#generated-file', {name: 'copilot.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  await page.check('[data-adjust="chromaKey"]');
  await page.locator('[data-adjust="pivotY"]').fill('400');
  const cornerAlpha = await page.evaluate(() => {
    const canvas = document.querySelector('#kime-preview') as HTMLCanvasElement;
    return canvas.getContext('2d')!.getImageData(100, 120, 1, 1).data[3];
  });
  assert.equal(cornerAlpha, 0, '緑の背景が透明になる');
  await page.click('#kime-confirm');
  await page.waitForSelector('text=この絵で決定しました');

  // 再読み込みで復元
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.evaluate(() => location.hash), '#/import');
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  assert.equal(await page.locator('[data-adjust="chromaKey"]').isChecked(), true);
  assert.equal(await page.inputValue('[data-adjust="pivotY"]'), '400');
  assert.equal(await page.locator('#step-nav a[data-done="true"]').count(), 4);
  await next(page, 'import');

  // TM：不正入力は日本語エラー
  for (const [input, pattern] of [
    ['http://teachablemachine.withgoogle.com/models/A/', /https:\/\/ で始まる/u],
    ['https://example.com/models/A/', /配信元（example\.com）は使えません/u],
    ['https://teachablemachine.withgoogle.com/models/Missing1/', /model\.json が見つかりません|metadata\.json が見つかりません/u],
    [BAD_CLASSES, /クラス名「stand」「kime」が見つかりません/u],
  ] as const) {
    await page.fill('#model-url', input);
    await page.click('#model-verify');
    await page.waitForFunction(() => document.querySelector('#model-status')!.getAttribute('data-ok') === 'false');
    assert.match(await page.textContent('#model-status'), pattern, input);
    assert.equal(await page.getAttribute('[data-testid="model-url-error"]', 'data-code') !== '', true);
  }
  await page.goto(`${origin}/ws40/#/build`);
  await page.waitForFunction(() => location.hash === '#/tm');
  assert.match(await page.textContent('#global-message'), /モデルのURLを確認/u);
  await page.fill('#model-url', MODEL + 'model.json');
  await page.click('#model-verify');
  await page.waitForSelector('#model-status[data-ok="true"]:has-text("確認できました")');
  assert.equal(await page.inputValue('#model-url'), MODEL);
  await next(page, 'tm');

  // 試演・保存・エラー復帰
  await page.click('#play-scene');
  await page.waitForSelector('#player :text("選んだ求婚者の場面")');
  assert.match(await page.textContent('#build-status'), /できました（\d+\.\d秒）/u);
  await page.click('#play-full');
  await page.waitForSelector('#player :text("本編")');
  const sb3 = page.waitForEvent('download');
  await page.click('#download-sb3');
  assert.equal((await sb3).suggestedFilename(), 'tekona-ryoshi.sb3');
  await page.evaluate(() => sessionStorage.setItem('ws40-fail', '1'));
  await page.click('#rebuild');
  await page.waitForSelector('#build-error:not([hidden])');
  assert.match(await page.textContent('#build-error-text'), /作品をつくれませんでした：テスト用の失敗/u);
  await page.click('#build-retry');
  await page.waitForSelector('#build-status:has-text("できました")');
  assert.equal(await page.locator('#build-error').isHidden(), true);

  // 確認済みのモデルが作る直前に読めない（公開が消えた・回線が止まった）→ 認識なしでつくる
  await context.route(MODEL + 'metadata.json', (route: any) => route.fulfill({status: 503, body: 'unavailable'}));
  await page.click('#rebuild');
  await page.waitForSelector('#build-status:has-text("決めポーズの認識はしない作品にしました")');
  await context.unroute(MODEL + 'metadata.json');

  // 「モデルなしで進む」：確認済みURLを外して試演へ。URLを確認し直せばモデルありに戻る
  await page.goto(`${origin}/ws40/#/tm`);
  await page.click('#model-skip');
  await page.waitForSelector('#step-build:not([hidden])');
  assert.match(await page.textContent('#build-summary'), /なし（決めポーズの認識はしない）/u);
  await page.click('#play-scene');
  await page.waitForSelector('#build-status:has-text("できました")');
  assert.doesNotMatch(await page.textContent('#build-status'), /読み込めなかった/u);
  await page.reload();
  await page.waitForSelector('#step-build:not([hidden])');
  await page.goto(`${origin}/ws40/#/tm`);
  await page.click('#model-verify');
  await page.waitForSelector('#model-status[data-ok="true"]:has-text("確認できました")');
  await next(page, 'tm');
  assert.match(await page.textContent('#build-summary'), /Good123/u);
  assert.deepEqual(errors, []);
  await context.close();
});

test('同梱した実エディタ（契約1 v1）：export・確定でPNGを受け取り、再読込後もポーズが残り、消去で消える', async () => {
  const {context, page, errors} = await newPage({editor: 'real'});
  await open(page, '#/suitor');
  await page.check('[data-testid="suitor-option-ryoshi"]');
  await next(page, 'suitor');
  const iframe = page.locator('[data-testid="stick-figure-frame"]');
  await iframe.waitFor();
  assert.equal(await iframe.getAttribute('allow'), 'clipboard-write');
  const params = new URL(await iframe.getAttribute('src')).searchParams;
  assert.deepEqual([params.get('embed'), params.get('slots'), params.get('ws'), params.get('parentOrigin')], ['1', '1', 'tekona-ws40', origin]);
  const frame = page.frameLocator('[data-testid="stick-figure-frame"]');
  await frame.locator('#canvas').waitFor();
  await frame.locator('#confirm').waitFor({state: 'visible'});
  // iframe の高さが中身に合い、中でスクロールしない（キャンバス上端＝棒人間の頭が切れない）
  await page.waitForFunction(() => {
    const element = document.querySelector('[data-testid="stick-figure-frame"]') as HTMLIFrameElement;
    const inner = element.contentDocument!.documentElement;
    return inner.scrollHeight <= inner.clientHeight + 1 && element.contentDocument!.querySelector('canvas')!.getBoundingClientRect().top >= 0;
  });

  // export 要求への応答（exported）
  await page.click('#stick-export');
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  const size = await page.evaluate(async () => {
    const image = document.querySelector('#stick-preview') as HTMLImageElement;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  assert.deepEqual(size, [720, 720]);

  // ポーズを動かしてから「このポーズでけってい」（confirm）
  const before = await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40:state'));
  await frame.locator('#canvas').scrollIntoViewIfNeeded();
  const box = await frame.locator('#canvas').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5, {steps: 5});
  await page.mouse.up();
  await page.evaluate(() => delete (document.querySelector('#stick-preview') as HTMLElement).dataset.accepted);
  await frame.locator('#confirm').click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  const saved = await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40:state'));
  assert(saved, 'ws で分けたキーに保存される');
  assert.notEqual(saved, before);
  assert.equal(await page.evaluate(() => localStorage.getItem('stickman-pose-maker-v1')), null, '単独利用のキーは使わない');

  // 再読込：棒人間PNGはポータル側、ポーズはエディタ側に残る
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('#stick-preview:not([hidden])');
  await page.frameLocator('[data-testid="stick-figure-frame"]').locator('#canvas').waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40:state')), saved);
  await next(page, 'draw');

  // 保存データの消去でエディタの保存も消える
  await page.goto(`${origin}/ws40/#/portal`);
  await page.waitForSelector('html[data-ready="true"]');
  page.once('dialog', (dialog: any) => dialog.accept());
  await page.click('#data-notice summary');
  await Promise.all([page.waitForEvent('load'), page.click('[data-testid="reset-all"]')]);
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => localStorage.getItem('stick-figure-draw:tekona-ws40:state') === null);
  await page.goto(`${origin}/ws40/#/draw`);
  await page.waitForFunction(() => location.hash === '#/suitor');
  assert.deepEqual(errors, []);
  await context.close();
});
