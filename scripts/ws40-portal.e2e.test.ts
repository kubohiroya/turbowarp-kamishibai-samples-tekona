// 40分WSポータルの画面テスト。ブラウザが要るためCIの単体テストとは分けて実行する。
//   NODE_PATH="$(npm root -g)" node --test scripts/ws40-portal.e2e.test.ts
// pnpm install 済みなら NODE_PATH は不要（playwright はdevDependencies）。ブラウザの導入は各自の環境で済ませておく。
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {makeImage, modelJson, modelMetadata, modelWeights, next, servePortal} from './ws40-e2e-helpers.ts';
import type {Server} from 'node:http';
import {cp, mkdtemp, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {after, before, test} from 'node:test';
import {fileURLToPath} from 'node:url';

import {strFromU8, unzipSync, zipSync} from 'fflate';
import type {Browser, Page} from 'playwright';

import {stageWs40Builder, stageWs40Portal, type StagedWs40Builder} from './ws40-portal.ts';

const require = createRequire(import.meta.url);
const {chromium, webkit} = require('playwright');

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.join(projectRoot, 'packages/turbowarp-kamishibai-samples-tekona');
const mockEditor = await readFile(path.join(projectRoot, 'scripts/fixtures/ws40/stick-figure-mock.html'), 'utf8');
let root: string;
let server: Server;
let origin: string;
let browser: any;
let builder: StagedWs40Builder = {available: false};
let builderSkip = '';

before(async () => {
  root = await mkdtemp(path.join(os.tmpdir(), 'ws40-e2e-'));
  const staging = {projectRoot, packageRoot, outputDirectory: path.join(root, 'ws40')};
  await stageWs40Portal(staging);
  // 実際の生成・再生は、公開版の App ./browser を同梱し、pnpm fetch:inputs で土台SB3を取得してあるときに確かめる。
  try {
    builder = await stageWs40Builder(staging);
    if (!builder.available) builderSkip = 'App のブラウザ向けエントリーをまだ同梱していない';
  } catch (error) {
    if (!/fetch:inputs|ENOENT/u.test(String(error))) throw error;
    builderSkip = `材料がそろっていない（${(error as Error).message.split('\n')[0]}）`;
  }
  ({server, origin} = await servePortal(root));
  browser = await chromium.launch({executablePath: process.env.WS40_TEST_CHROMIUM || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
});

after(async () => {
  await browser?.close();
  server?.close();
  await rm(root, {recursive: true, force: true});
});

const MODEL = 'https://teachablemachine.withgoogle.com/models/Good123/';
const BAD_CLASSES = 'https://teachablemachine.withgoogle.com/models/Wrong123/';
const DEFAULT_CLASSES = 'https://teachablemachine.withgoogle.com/models/Default123/';

/** 生成を失敗させる（模擬の生成で、次の1回だけ）。 */
const fakeControl: {fail: boolean | string} = {fail: false};
const fakeBytes = new TextEncoder().encode('{}');
const fakeProject = (model: string) => zipSync({'project.json': Buffer.from(JSON.stringify({
  extensions: ['kubohiroyakamishibai4'],
  extensionURLs: {kubohiroyakamishibai4: 'data:text/javascript;base64,' + Buffer.from(fakeBytes).toString('base64')},
  model
}))}, {level: 0});
const withModel = fakeProject('test-model');
const withoutModel = fakeProject('');

/**
 * 画面の流れを確かめるテストでは、16MBの生成と再生の代わりに模擬を使う（生成・再生そのものは下の実物のテスト）。
 * 材料の一覧・Worker・再生ページを差し替えるだけで、sb3-adapter.js（材料の照合・Workerの起動・中止・
 * エラーの日本語化・iframe への引き渡し）は本物が動く。
 */
async function fakeSb3Backend(context: any) {
  const fake = {path: 'build/fake.json', size: fakeBytes.length, sha256: createHash('sha256').update(fakeBytes).digest('hex')};
  await context.route('**/ws40/build/materials.json', (route: any) => route.fulfill({json: {
    formatVersion: 1, app: {package: '@kubohiroya/turbowarp-kamishibai-app', version: '4.0.0', bundle: 'build/fake.json', runtimeExtension: fake},
    base: fake, story: fake, suitors: fake, workshop: fake, storyAdapter: 'build/fake.json', storyFiles: {},
  }}));
  await context.route('**/ws40/build/fake.json', (route: any) => route.fulfill({contentType: 'application/json', body: '{}'}));
  await context.route('**/ws40/__test/control', (route: any) => {
    const body = JSON.stringify(fakeControl);
    fakeControl.fail = false;
    route.fulfill({contentType: 'application/json', headers: {'cache-control': 'no-store'}, body});
  });
  await context.route('**/ws40/js/sb3-worker.js', (route: any) => route.fulfill({
    contentType: 'text/javascript',
    headers: {'cache-control': 'no-store'},
    body: `self.onmessage = async ({data}) => {
      const control = await (await fetch('/ws40/__test/control', {cache: 'no-store'})).json();
      await new Promise((resolve) => setTimeout(resolve, 300));
      if (control.fail) return self.postMessage({ok: false, error: {name: 'Error', message: 'テスト用の失敗', code: typeof control.fail === 'string' ? control.fail : null, stage: null, diagnostics: null}});
      const bytes = new Uint8Array(data.request.modelUrl === '' ? ${JSON.stringify([...withoutModel])} : ${JSON.stringify([...withModel])});
      self.postMessage({ok: true, bytes, summary: {}, milliseconds: 300}, [bytes.buffer]);
    };`,
  }));
  await context.route('**/ws40/player/index.html', (route: any) => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!DOCTYPE html><div id="loading" hidden></div><div id="error" hidden></div><script>
      window.vm = {loadProject: async (buffer) => { document.body.dataset.loaded = String(buffer.byteLength); document.body.dataset.noModel = String(Number(buffer.byteLength === ${withoutModel.length})); },
        greenFlag() { document.body.dataset.playing = 'true'; }, stopAll() {}, runtime: {}};
      window.Scratch = {vm: window.vm};
    </script>`,
  }));
}

/** editor: mock＝契約1の模擬、real＝同梱した実エディタ、none＝未同梱（404）。backend: fake＝模擬の生成・再生、real＝実物 */
async function newPage({editor = 'mock', backend = 'fake', otherBrowser}: {editor?: 'mock' | 'real' | 'none'; backend?: 'fake' | 'real'; otherBrowser?: Browser} = {}) {
  const context = await (otherBrowser ?? browser).newContext({
    // Exercise the drawer by default. Layout tests also cover the pinned outline.
    viewport: {width: 1023, height: 720},
    permissions: otherBrowser ? [] : ['camera', 'clipboard-read', 'clipboard-write'], locale: 'ja-JP', acceptDownloads: true,
  });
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
    if (url === MODEL + 'model.json' || url === BAD_CLASSES + 'model.json' || url === DEFAULT_CLASSES + 'model.json') return route.fulfill({json: modelJson});
    if (url === MODEL + 'weights.bin' || url === BAD_CLASSES + 'weights.bin' || url === DEFAULT_CLASSES + 'weights.bin') return route.fulfill({body: modelWeights});
    if (url === MODEL + 'metadata.json') return route.fulfill({json: modelMetadata});
    if (url === BAD_CLASSES + 'metadata.json') return route.fulfill({json: {packageName: '@teachablemachine/pose', labels: ['Class 1']}});
    if (url === DEFAULT_CLASSES + 'metadata.json') return route.fulfill({json: {packageName: '@teachablemachine/pose', labels: ['Class 1', 'Class 2']}});
    if (url.includes('/models/')) return route.fulfill({status: 404, body: 'not found'});
    return route.fulfill({status: 200, body: 'ok'});
  });
  if (editor !== 'real') {
    await context.route('**/ws40/vendor/stick-figure-draw/index.html*', (route: any) =>
      editor === 'mock'
        ? route.fulfill({status: 200, contentType: 'text/html; charset=utf-8', body: mockEditor})
        : route.fulfill({status: 404, body: 'not found'}));
  }
  if (backend === 'fake') await fakeSb3Backend(context);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error: Error) => errors.push(error.message));
  return {context, page, errors};
}

async function open(page: any, hash = '') {
  await page.goto(`${origin}/ws40/${hash}`);
  await page.waitForSelector('html[data-ready="true"]');
}
async function chooseOutlineStep(page: Page, selector: string) {
  await page.locator('#step-nav-toggle').click();
  await page.locator(selector).click();
  await page.locator('#step-nav-panel').waitFor({state: 'hidden'});
}
async function checkLearningTip(page: any, id: string, copy: RegExp) {
  const note = page.locator('#learning-' + id);
  const summary = note.locator('summary');
  const explanation = note.locator('p');
  assert(await summary.isVisible());
  assert(await explanation.isHidden());
  await summary.focus();
  await summary.press('Enter');
  await explanation.waitFor({state: 'visible'});
  assert.match(await explanation.innerText(), copy);
  assert.equal(await summary.evaluate((node: Element) => node === document.activeElement), true);
  await summary.press('Space');
  await explanation.waitFor({state: 'hidden'});
}

async function checkConnectedTabs(section: any) {
  const geometry = await section.locator('.ws40-tabs').evaluate((tabs: HTMLElement) => {
    const active = tabs.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
    const inactive = tabs.querySelector<HTMLElement>('[role="tab"][aria-selected="false"]:not([aria-controls="' + active.getAttribute('aria-controls') + '"])')!;
    const body = tabs.querySelector<HTMLElement>('.ws40-tab-body')!;
    const activePanel = document.getElementById(active.getAttribute('aria-controls')!)!;
    const inactivePanel = document.getElementById(inactive.getAttribute('aria-controls')!)!;
    return {
      distinct: activePanel !== inactivePanel,
      onePanel: !activePanel.hidden && inactivePanel.hidden,
      attached: Math.abs(active.getBoundingClientRect().bottom - body.getBoundingClientRect().top) <= 1.5,
      matchingBackground: getComputedStyle(active).backgroundColor === getComputedStyle(body).backgroundColor,
    };
  });
  assert.deepEqual(geometry, {distinct: true, onePanel: true, attached: true, matchingBackground: true});
}

async function openTraining(page: any) {
  await chooseOutlineStep(page, '#step-nav a[href="#/train"]');
  const step = page.locator('#step-train:not([hidden])');
  await step.waitFor();
  return step;
}

async function useClickMode(page: any) {
  await page.locator('#model-skip').check();
  assert.equal(await page.locator('#step-nav-build').getAttribute('href'), '#/build');
  assert(await page.locator('#tm-learn').isHidden());
  assert(await page.locator('#step-tm').isVisible(), '進め方を選んだだけでは遷移しない');
  await page.click('#tm-continue');
  await page.locator('#step-build:not([hidden])').waitFor();
}

async function checkStickDownload(page: Page, testId: string, filename: string) {
  const iframe = page.getByTestId(testId);
  await iframe.waitFor();
  const src = await iframe.getAttribute('src');
  assert(src);
  assert.equal(new URL(src).searchParams.get('filename'), filename);
  const editor = iframe.contentFrame();
  const [download] = await Promise.all([page.waitForEvent('download'), editor.locator('#save').click()]);
  assert.equal(download.suggestedFilename(), filename);
  return editor;
}

test('② 8人の考証メモが選択と再読み込みに追従する', async t => {
  const {context, page} = await newPage();
  t.after(() => context.close());
  await open(page, '#/suitor');
  const profile = page.locator('#suitor-profile');
  assert(await profile.isHidden());
  const histories = new Set();
  for (const option of await page.locator('#suitor-list label').all()) {
    const name = await option.locator('strong').innerText();
    await option.locator('input').check();
    await page.locator('#step-suitor [data-next][aria-disabled="false"]').waitFor();
    assert.equal(await profile.locator('h3').innerText(), name);
    assert((await profile.locator('#profile-character').innerText()).length > 10);
    histories.add(await profile.locator('#profile-history').innerText());
  }
  assert.equal(histories.size, 8);
  const last = await profile.innerText();
  await page.reload();
  await profile.waitFor();
  assert.equal(await profile.innerText(), last);
  assert.equal(await profile.locator('a').getAttribute('href'), 'handouts/research-notes.html#section-4');
});

test('③ 基本と発展のタブで決めポーズを保持し、発展だけ断られたときのポーズを描く', async () => {
  const {context, page, errors} = await newPage({editor: 'real'});
  try {
    await open(page, '#/suitor');
    await page.getByTestId('suitor-option-ryoshi').check();
    await next(page, 'suitor');
    const basic = page.getByRole('tab', {name: 'A. 基本'});
    const advanced = page.getByRole('tab', {name: 'B. 発展'});
    const kime = await checkStickDownload(page, 'stick-figure-frame', 'kime.png');
    await kime.locator('#copy').click();
    await page.locator('#stick-preview:not([hidden])').waitFor();
    const firstImage = await page.locator('#stick-preview').getAttribute('src');
    await checkConnectedTabs(page.locator('#step-draw'));
    assert.equal(await basic.getAttribute('aria-selected'), 'true');
    const titles = page.getByRole('tabpanel').locator('h3:visible');
    assert.deepEqual(await titles.allTextContents(), ['決めポーズ（kime）']);
    assert(await page.locator('#draw-rejected').isHidden());
    await basic.focus();
    await page.keyboard.press('ArrowRight');
    assert.equal(await advanced.getAttribute('aria-selected'), 'true');
    assert.deepEqual(await titles.allTextContents(), ['決めポーズ（kime）', '断られたときのポーズ（rejected）']);
    assert.equal(await advanced.evaluate(button => document.activeElement === button), true);
    assert.equal(await page.locator('#stick-preview').getAttribute('src'), firstImage);
    assert(await page.locator('#stick-export').isDisabled());
    await checkLearningTip(page, 'rejected', /肩や顔、手の向き/u);
    const rejected = await checkStickDownload(page, 'stick-rejected-frame', 'rejected.png');
    await rejected.locator('#copy').click();
    await page.locator('#stick-rejected-preview:not([hidden])').waitFor();
    const secondImage = await page.locator('#stick-rejected-preview').getAttribute('src');
    assert.notEqual(secondImage, firstImage);
    await basic.click();
    assert(await page.locator('#draw-rejected').isHidden());
    await advanced.click();
    assert.equal(await page.locator('#stick-preview').getAttribute('src'), firstImage);
    assert.equal(await page.locator('#stick-rejected-preview').getAttribute('src'), secondImage);
    await page.waitForFunction(async () => (await (await import('./js/store.js')).store.get('state'))?.advanced === true);
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    assert.equal(await advanced.getAttribute('aria-selected'), 'true');
    assert(await page.locator('#stick-rejected-preview').isVisible());
    await page.click('#stick-export');
    await page.locator('#step-copilot:not([hidden])').waitFor();
    await chooseOutlineStep(page, '#step-nav a[href="#/train"]');
    await page.locator('#train-rejected-class').waitFor({state: 'visible'});
    await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
    await page.getByTestId('rejected-drop-zone').waitFor();
    assert.equal(await page.locator('#step-import iframe').count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('発展モードで2人を登録し、再読込しても絵と認識の設定が混ざらない', {timeout: 30000}, async () => {
  const {context, page, errors} = await newPage();
  page.setDefaultTimeout(6500);
  const advancedModel = 'https://teachablemachine.withgoogle.com/models/Advanced123/';
  await context.route(advancedModel + '**', (route: any) => {
    const url = route.request().url();
    if (url.endsWith('metadata.json')) return route.fulfill({json: {...modelMetadata, labels: ['Class 1', 'Class 2', 'Class 3']}});
    if (url.endsWith('model.json')) return route.fulfill({json: modelJson});
    return route.fulfill({body: modelWeights});
  });
  async function choose(id: string) {
    await page.getByTestId('suitor-option-' + id).check();
    await page.locator('#step-suitor [data-next][aria-disabled="false"]').waitFor();
    await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
    await page.getByTestId('kime-file-input').setInputFiles({name: 'kime.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
    await page.locator('#adjust-panel').waitFor({state: 'visible'});
  }
  async function upload() {
    await page.locator('#rejected-file').setInputFiles({name: 'rejected.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
    await page.locator('#rejected-preview').waitFor({state: 'visible'});
  }
  try {
    await open(page, '#/suitor');
    await choose('ryoshi');
    assert(await page.getByRole('tab', {name: 'A. 基本', selected: true}).isVisible());
    assert(await page.locator('#advanced-inputs').isHidden());
    const train = await openTraining(page);
    assert(await train.getByRole('tab', {name: 'A. 基本', selected: true}).isEnabled());
    assert(await train.getByRole('tab', {name: 'B. 発展'}).isDisabled());
    assert(await train.locator('#train-rejected-class').isHidden());
    await checkLearningTip(page, 'model', /背景を手がかり/u);
    await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
    await page.locator('#step-draw:not([hidden])').getByRole('tab', {name: 'B. 発展', selected: false}).click();
    await page.locator('#step-draw:not([hidden])').getByRole('tab', {name: 'B. 発展', selected: true}).waitFor();
    await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
    await page.locator('#import-mode-advanced[aria-selected="true"]').waitFor();
    await upload();
    await page.click('#kime-confirm');
    await page.click('#import-next');
    await page.locator('#step-tm:not([hidden])').waitFor();
    assert(await page.locator('#model-recognize').isDisabled(), 'モデル未確認なら認識を選べない');
    await openTraining(page);
    assert(await train.getByRole('tab', {name: 'B. 発展', selected: true}).isEnabled());
    await checkConnectedTabs(train);
    assert(await train.getByRole('tab', {name: 'A. 基本'}).isDisabled());
    await train.locator('#train-rejected-class').waitFor({state: 'visible'});
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.fill('#model-url', MODEL);
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.click('#model-verify');
    await page.getByTestId('model-url-error').waitFor();
    assert.match(await page.textContent('#model-status'), /3番目に断られたときのポーズ/u);
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.fill('#model-url', advancedModel);
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.click('#model-verify');
    await page.getByTestId('model-url-ok').waitFor();
    await chooseOutlineStep(page, '#step-nav a[href="#/tm"]');
    assert(await page.locator('#step-tm #model-url').count() === 0);
    await page.click('#tm-continue');
    await page.locator('#step-build:not([hidden])').waitFor();
    await page.click('#build-add-suitor');
    await page.locator('#step-suitor:not([hidden])').waitFor();
    await choose('sato');
    assert(await page.locator('#rejected-preview').isHidden(), 'one suitor must not inherit another’s rejected image');
    assert(await page.locator('#import-mode-advanced').isDisabled());
    await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
    await page.click('#draw-mode-advanced');
    await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
    await page.locator('#import-mode-advanced[aria-selected="true"]').waitFor();
    await page.getByTestId('kime-file-input').setInputFiles({name: 'kime.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
    await page.locator('#adjust-panel').waitFor({state: 'visible'});
    await upload();
    await page.click('#kime-confirm');
    await page.click('#import-next');
    await useClickMode(page);
    await page.click('#build-register');
    await page.waitForFunction(() => document.querySelector('#build-roster-status')?.textContent === '2人を登録しました（最大8人）。');
    await page.reload();
    await page.waitForSelector('html[data-ready="true"]');
    assert.match(await page.textContent('#build-summary'), /入江の漁師/u);
    assert.match(await page.textContent('#build-summary'), /里の若者/u);
    await page.click('#build-add-suitor');
    await page.locator('#step-suitor:not([hidden])').waitFor();
    await page.getByTestId('suitor-option-ryoshi').check();
    await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
    await page.locator('#rejected-preview').waitFor({state: 'visible'});
    await openTraining(page);
    await page.waitForFunction(url => document.querySelector<HTMLInputElement>('#model-url')?.value === url, advancedModel);
    assert.equal(await page.inputValue('#model-url'), advancedModel);
    await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
    await page.locator('#step-draw:not([hidden])').getByRole('tab', {name: 'A. 基本'}).click();
    await chooseOutlineStep(page, '#step-nav a[href="#/tm"]');
    await useClickMode(page);
    assert.match(await page.textContent('#build-summary'), /里の若者/u);
    for (const name of ['里の若者', '入江の漁師']) {
      page.once('dialog', dialog => dialog.accept());
      await page.getByRole('button', {name: name + 'の登録を外す'}).click();
      await page.locator('#build-roster-status:has-text("登録を外しました")').waitFor();
      assert.equal(await page.locator('#build-summary dt:has-text("本編に入る求婚者") + dd').innerText(), '入江の漁師');
    }
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('④のA/Bタブは③に連動し、発展だけ2組の資料を区別し、生成中止は両方で選べる', {timeout: 30000}, async () => {
  const {context, page, errors} = await newPage({editor:'real'});
  const endpoint = 'https://ws40-broker.example.test/api/ws40/image';
  let calls = 0;
  let output: Buffer;
  await context.route('**/ws40/image-broker.json', (route: any) => route.fulfill({json: {endpoint}}));
  await context.route(endpoint, (route: any) => {
    calls++;
    const payload = route.request().postDataJSON();
    assert.equal(payload.pose, 'rejected');
    assert.match(payload.reference, /^iVBORw0KGgo/u);
    assert.equal(payload.stick, undefined, '現在の中継は rejected の棒人間を受け付けない');
    return route.fulfill({status: 200, contentType: 'image/png', body: output});
  });
  try {
    await open(page, '?openai=1#/suitor');
    await page.getByTestId('suitor-option-ryoshi').check();
    await next(page, 'suitor');
    const draw = page.locator('#step-draw:not([hidden])');
    await draw.getByRole('tab', {name: 'B. 発展'}).click();
    await page.frameLocator('#stick-rejected-editor-host iframe').locator('#copy').click();
    await page.locator('#stick-rejected-preview:not([hidden])').waitFor();
    await page.click('#stick-export');
    const step = page.locator('#step-copilot:not([hidden])');
    await step.waitFor();
    const basic = step.getByRole('tab', {name: 'A. 基本'});
    const advanced = step.getByRole('tab', {name: 'B. 発展', selected: true});
    await advanced.waitFor();
    await checkConnectedTabs(step);
    const kime = page.locator('#copilot-panel');
    const rejected = page.locator('#image-rejected-materials');
    const kimeSource = await kime.locator('#copilot-source').getAttribute('src');
    assert.match(kimeSource, /\/ryoshi-stand\.svg$/u);
    assert.match(await rejected.locator('#copilot-rejected-source').getAttribute('src'), /\/ryoshi-rejected\.svg$/u);
    assert.notEqual(await rejected.locator('#copilot-rejected-stick').getAttribute('src'), await kime.locator('#copilot-stick').getAttribute('src'));
    const [rejectedDownload] = await Promise.all([
      page.waitForEvent('download'),
      rejected.getByRole('button', {name: '棒人間の絵（断られたときのポーズ）をダウンロード'}).click(),
    ]);
    assert.equal(rejectedDownload.suggestedFilename(), 'rejected.png');
    assert.match(await kime.locator('#copilot-prompt').innerText(), /人物：入江の漁師。[^]*手児奈に求婚するとき/u);
    assert.match(await rejected.locator('#copilot-rejected-prompt').innerText(), /人物：入江の漁師。[^]*白黒の棒人間[^]*求婚を断られたとき/u);
    assert(await step.getByRole('tab', {name: 'やめる', exact: true}).isEnabled());
    assert(await basic.isDisabled());
    assert.equal(await step.getByRole('button', {name: 'Copilotを開く', exact: true}).count(), 2);
    await page.fill('#description', '手を振って笑う');
    await page.fill('#rejected-description', '目を伏せて首をかしげる');
    await page.reload();
    await step.waitFor();
    assert.equal(await page.inputValue('#description'), '手を振って笑う');
    assert.equal(await page.inputValue('#rejected-description'), '目を伏せて首をかしげる');
    await rejected.locator('#copy-rejected-prompt').click();
    const copy = await page.evaluate(() => navigator.clipboard.readText());
    assert.match(copy, /表情や動作：目を伏せて首をかしげる/u);
    assert.doesNotMatch(copy, /手を振って笑う|がっかりした表情にしてください/u);
    assert.doesNotMatch(await kime.locator('#copilot-prompt').innerText(), /目を伏せて/u);
    await advanced.press('ArrowRight');
    assert(await rejected.isHidden());
    await step.locator('#image-mode-fallback').press('Home');
    await advanced.waitFor();
    assert.equal(await page.inputValue('#rejected-description'), '目を伏せて首をかしげる');
    assert.equal(await kime.locator('#copilot-source').getAttribute('src'), kimeSource);
    assert(await step.locator('#generate-next').isEnabled());
    assert.equal(calls, 0, 'タブ切り替えでは生成を依頼しない');
    const ai = step.locator('#openai-rejected-panel');
    await ai.locator('summary').click();
    await ai.locator('#openai-rejected-code').fill('ws40_' + 'x'.repeat(32));
    output = await makeImage(page, 'image/png');
    await ai.locator('#openai-rejected').click();
    await ai.locator('#openai-rejected-status:has-text("取り込みました")').waitFor();
    assert.equal(calls, 1);
    await step.locator('#generate-next').click();
    await next(page, 'train');
    await page.locator('#step-import:not([hidden]) #rejected-preview').waitFor({state:'visible'});
    await chooseOutlineStep(page, '#step-nav a[href="#/copilot"]');
    await step.getByRole('tab', {name: 'やめる', exact: true}).click();
    await step.locator('#image-mode-fallback[aria-selected="true"]').waitFor();
    await checkConnectedTabs(step);
    assert.equal(await step.getByRole('tabpanel').innerText(), 'この求婚者は元の絵とクリックで進めます。⑤と⑥も「やめる」のまま「次へ」を押し、⑦で「次へ」を押します。');
    assert(await step.locator('#image-generation-workspace').isHidden());
    assert.equal(await step.getByRole('tabpanel').getByRole('button').count(), 0);
    await page.setViewportSize({width: 360, height: 820});
    const tablist = step.getByRole('tablist');
    assert(await tablist.evaluate((row: HTMLElement) => row.scrollWidth <= row.clientWidth + 1));
    await checkConnectedTabs(step);
    assert.equal(await step.getByRole('heading', {name: /選択肢[12]/u}).count(), 0);
    await next(page, 'copilot');
    await page.locator('#step-train:not([hidden]) #train-mode-fallback[aria-selected="true"]').waitFor();
    await next(page, 'train');
    await page.locator('#import-prepared-note').waitFor({state: 'visible'});
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('入口：環境確認のカメラは確認後と画面移動時に必ず止まる', async () => {
  const {context, page, errors} = await newPage();
  await open(page);
  assert.equal(await page.locator('#step-portal .ws40-button--primary:not([data-next])').innerText(), '求婚者を選んで始める');
  assert(await page.locator('#workshop-materials a[download]').isHidden());
  assert(await page.locator('#tekona-viewing').isVisible());
  for (const [title, slug, duration] of [['浦島太郎', 'urashima', '6分3秒'], ['まんじゅうこわい', 'manju-kowai', '4分35秒']] as const) {
    const link = page.locator('#experience-links').getByRole('link', {name: title + 'を体験する（約' + duration + '）', exact: true});
    assert(await link.evaluate(el => el.classList.contains('ws40-button')));
    assert.equal(await link.getAttribute('href'), 'https://kubohiroya.github.io/turbowarp-kamishibai-samples-' + slug + '/latest/web-4.0/');
  }
  assert.match(await page.innerText('#step-portal'), /ポーズ認識1回を15秒/u);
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
  assert.match(await page.getByTestId('env-network-status').innerText(), /外部サービスの利用可否は実際の操作で確認/u);
  await page.waitForSelector('[data-testid="env-audio-status"]');
  assert.deepEqual(errors, []);
  await context.close();
});

test('破損した保存値から復旧し、カメラ競合時は別タブの終了を案内する', async (t) => {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  await open(page);
  await page.evaluate(async () => {
    const {store} = await import('./js/store.js');
    await store.set('state', {version: 1, step: 'build', suitorId: 7, modelUrl: [], adjust: null});
  });
  await page.goto(`${origin}/ws40/`);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.locator('#step-build').isHidden(), true);
  await page.goto(`${origin}/ws40/#/portal`);
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('busy', 'NotReadableError'); };
  });
  await page.click('#check-camera');
  await page.waitForSelector('[data-testid="env-camera-status"][data-ok="false"]:has-text("Teachable Machine")');
  assert.equal(await page.evaluate(() => (window as any).__ws40.activeMediaCount()), 0);
  assert.deepEqual(errors, []);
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
  assert(await page.locator('#stick-export').isDisabled());
  await page.setInputFiles('#stick-file', {name: 'stick.png', mimeType: 'image/png', buffer: Buffer.from('not png')});
  await page.waitForSelector('#global-message:has-text("PNG・JPEG・WebP")');
  await page.setInputFiles('#stick-file', {name: 'stick.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.locator('#stick-file-selected:not([hidden])').waitFor();
  await page.click('#stick-export');
  await page.locator('#step-copilot:not([hidden])').waitFor();
  assert(await page.locator('#copilot-stick').getAttribute('src'));
  await context.close();
});

test('A. 基本では決めポーズの絵を720pxで保存し模擬Workerにモデルなしで試演を依頼する', async (t) => {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  await open(page, '#/suitor');
  await page.getByTestId('suitor-option-sato').check();
  await page.goto(`${origin}/ws40/#/import`);
  const choices = page.locator('#step-import');
  assert(await page.locator('#adjust-panel').isHidden());
  assert(await choices.getByRole('tab', {name: 'A. 基本', selected: true}).isVisible());
  assert(await choices.getByRole('tabpanel').getByTestId('kime-file-input').isVisible());
  assert(await page.locator('#kime-confirm').isDisabled());
  const done = page.locator('#step-nav a[href="#/import"][data-done="true"]');
  assert.equal(await done.count(), 0);
  await page.getByTestId('kime-file-input').setInputFiles({name: 'kime.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  assert.equal(await done.count(), 0, '画像を選んだだけでは確定しない');
  await page.reload();
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  assert.equal(await done.count(), 0);
  await page.locator('[data-adjust="offsetX"]').fill('20');
  await page.click('#adjust-reset');
  await page.locator('#save-kime-options > summary').click();
  assert.equal(await done.count(), 0);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#save-kime')]);
  assert.equal(download.suggestedFilename(), 'sato-kime-art.png');
  const bytes = await readFile(await download.path());
  assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.deepEqual([bytes.readUint32BE(16), bytes.readUint32BE(20)], [720, 720]);
  assert.equal(await done.count(), 0, 'PNG保存は工程の確定をしない');
  await page.click('#kime-confirm');
  await page.click('#import-next');
  await done.waitFor({state: 'attached'});
  assert.match(await done.evaluate((link: Element) => getComputedStyle(link, '::after').content), /✅/u);
  await page.locator('#step-tm:not([hidden])').waitFor();
  assert(await page.locator('#tm-continue').isDisabled());
  await useClickMode(page);
  await page.getByTestId('play-scene').click();
  await page.waitForSelector('#player[data-state="playing"]');
  assert.equal(await page.frameLocator('#player iframe').locator('body').getAttribute('data-no-model'), '1');
  await page.getByTestId('play-stop').click();
  assert.deepEqual(errors, []);
});

test('⑤と⑧でTeachable Machineの転送先から同じモデルの3ファイルを読み込む', {timeout: 30000}, async t => {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  const base = 'https://teachablemachine.withgoogle.com/models/Pose_1-a/';
  const storage = 'https://storage.googleapis.com/tm-model/Pose_1-a/';
  const files: string[] = [];
  await context.route(base + '*', route => route.fulfill({
    status: 302, headers: {location: route.request().url().replace(base, storage), 'access-control-allow-origin': '*'},
  }));
  await context.route(storage + '*', route => {
    const name = route.request().url().slice(storage.length);
    files.push(name);
    if (name === 'model.json') return route.fulfill({json: {...modelJson, weightsManifest: [{paths: ['./model.weights.bin']}]}});
    if (name === 'metadata.json') return route.fulfill({json: modelMetadata});
    if (name === 'model.weights.bin') return route.fulfill({body: modelWeights});
    return route.abort();
  });
  await open(page, '#/suitor');
  await page.getByTestId('suitor-option-ryoshi').check();
  await openTraining(page);
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.fill('#model-url', base);
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.click('#model-verify');
  await page.getByTestId('model-url-ok').waitFor();
  assert.equal(await page.inputValue('#model-url'), base);
  const expected = ['metadata.json', 'model.json', 'model.weights.bin'];
  assert.deepEqual(files.splice(0).sort(), expected);
  await chooseOutlineStep(page, '#step-nav-import');
  await page.setInputFiles('#generated-file', {name: 'pose.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.click('#kime-confirm');
  await page.click('#import-next');
  await page.check('#model-recognize');
  await page.click('#tm-continue');
  await page.click('#play-scene');
  await page.waitForSelector('#player[data-state="playing"]');
  assert.deepEqual(files.sort(), expected);
  assert.equal(await page.frameLocator('#player iframe').locator('body').getAttribute('data-no-model'), '0');
  assert.deepEqual(errors, []);
});

test('全工程：選択→棒人間→Copilot→取り込み→TM→試演・保存、再読み込みで復元', async () => {
  const {context, page, errors} = await newPage();
  await open(page, '#/suitor');
  const options = page.locator('#step-suitor .ws40-suitor');
  assert.equal(await options.count(), 8);
  for (const option of await options.all()) {
    const id = await option.locator('input').inputValue();
    assert((await option.locator('img').getAttribute('src')).endsWith('/' + id + '-stand.svg'));
  }
  await page.check('input[value="ryoshi"]');
  await next(page, 'suitor');
  await checkLearningTip(page, 'pose', /腕や体の傾き/u);

  // 棒人間（契約1の模擬エディタ）
  const frame = page.frameLocator('#stick-editor-host iframe');
  await frame.locator('#c').waitFor();
  const src = await page.getAttribute('#stick-editor-host iframe', 'src');
  const params = new URL(src).searchParams;
  assert.equal(params.get('embed'), '1');
  assert.equal(params.get('parentOrigin'), origin);
  assert.equal(params.get('ws'), 'tekona-ws40-kime-ryoshi');
  await frame.locator('#confirm').click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  assert(await page.locator('#step-draw').isVisible(), 'エディタ内の確認はPNGを保ち、遷移しない');
  await page.click('#stick-export');
  await page.locator('#step-copilot:not([hidden])').waitFor();
  await checkLearningTip(page, 'reference', /「誰を描くか」/u);

  // Copilot
  assert.doesNotMatch(await page.textContent('#copilot-prompt'), /表情や動作：|〔/u);
  const description = page.locator('#copilot-panel').getByLabel('人物の表情や動作についての補足説明', {exact: true});
  const prompt = page.locator('#copilot-prompt');
  await description.fill('笑顔で手を開く。');
  assert.equal(await prompt.locator('mark').innerText(), '表情や動作：笑顔で手を開く。');
  await description.fill('');
  assert.doesNotMatch(await prompt.innerText(), /表情や動作：|笑顔で手を開く/u);
  const details = '照れた笑顔で、\n右手を上げる。';
  await description.fill(details);
  assert.equal(await prompt.locator('mark').innerText(), '表情や動作：' + details);
  const step1 = page.locator('#copilot-panel ol > li:first-child');
  assert.match(await step1.innerText(), /学校から指定された入口.*Copilotを別のタブで開きます。/u);
  const [copilotTab] = await Promise.all([
    page.waitForEvent('popup'),
    step1.getByRole('button', {name: 'Copilotを開く', exact: true}).click(),
  ]);
  assert.equal(copilotTab.url(), 'https://copilot.microsoft.com/');
  assert.equal(await copilotTab.evaluate(() => window.opener === null), true);
  await copilotTab.close();
  await page.click('#copy-prompt');
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await prompt.innerText());
  // Simulate a restored form value without an input event.
  await description.evaluate((field: HTMLTextAreaElement) => { field.value = '左手で<花>を持つ。'; });
  await page.click('#copy-prompt');
  assert.equal(await prompt.locator('mark').innerText(), '表情や動作：左手で<花>を持つ。');
  assert.doesNotMatch(await prompt.innerText(), /右手を上げる/u);
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), await prompt.innerText());
  assert.match(await page.locator('#copilot-panel').innerText(), /「オリジナルの絵」をコピーしてCopilotに貼り付け.*「棒人間の絵」もコピーして同じ入力欄に貼り付け/u);
  for (const label of ['オリジナルの絵', '棒人間の絵']) {
    // Each click starts an async read/PNG conversion. Reset the clipboard so
    // the second copy cannot accidentally pass by observing the first image.
    await page.evaluate(() => navigator.clipboard.writeText('waiting for the new PNG'));
    await page.getByRole('button', {name: label + 'をコピー', exact: true}).click();
    await page.waitForFunction(async () => (await navigator.clipboard.read()).some((item) => item.types.includes('image/png')), undefined, {timeout: 8000}).catch(async (error) => {
      throw new Error(label + 'のコピー: ' + await page.locator('#global-message').innerText(), {cause: error});
    });
  }
  const originalDownload = page.waitForEvent('download');
  await page.getByRole('button', {name: 'オリジナルの絵をダウンロード', exact: true}).click();
  assert.match((await originalDownload).suggestedFilename(), /^motono-e-.+\.png$/u);
  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: '棒人間の絵をダウンロード', exact: true}).click();
  assert.equal((await download).suggestedFilename(), 'kime.png');
  async function installLocalTrainer() {
    await page.route('**/teachable-machine-training/pose.html**', async route => {
      if (route.request().method() === 'HEAD') return route.fulfill({status: 200});
      const url = new URL(route.request().url());
      assert.equal(url.pathname, '/teachable-machine-training/pose.html');
      assert.equal(url.searchParams.get('profile'), 'kyozai');
      assert.equal(url.searchParams.get('classes'), 'stand,kime');
      const session = url.searchParams.get('session')!;
      assert.match(session, /^ws40-.*-2$/u);
      const data = new TextEncoder();
      const bundle = zipSync({
        [`${session}/project.json`]: data.encode('private training sample should not be copied'),
        [`${session}/model.json`]: data.encode(JSON.stringify({modelTopology: {}, weightsManifest: [{paths: ['weights.bin']}]})),
        [`${session}/metadata.json`]: data.encode(JSON.stringify({labels: ['stand', 'kime']})),
        [`${session}/weights.bin`]: Uint8Array.of(1, 2, 3),
      });
      await route.fulfill({contentType: 'text/html', body: `<!doctype html><html data-theme="dark">
      <style>:root[data-theme=dark] { color-scheme: dark; background: black; }
      :root[data-theme=light] { color-scheme: light; background: white; }</style>
      <button id="themeBtn">テーマを切り替える</button>
      <button id="savedBtn" style="display:block">保存済みモデルを開く</button>
      <button id="exportBtn" disabled>書き出し</button>
      <div style="height:810px">カメラと学習</div><details id="sample-panel">
        <summary>撮影した画像を開く</summary><div style="height:360px">撮影した画像</div>
      </details><button id="bottom-control">下端の操作</button><script>
        const session = ${JSON.stringify(session)};
        window.poseModelStore = {save(name) { if(name !== session) throw Error('wrong session'); },
          exportSessions(names) { if(names.length !== 1 || names[0] !== session) throw Error('wrong session');
            return new Blob([Uint8Array.from(${JSON.stringify([...bundle])})]); }};
      </script>`});
    });
    await page.emulateMedia({colorScheme: 'dark'});
    await page.evaluate(() => localStorage.setItem('webkit-pose-teach-theme', 'dark'));
  }
  async function checkLocalTrainer() {
    const iframe = page.locator('#local-pose-trainer iframe:not([data-loading])');
    await iframe.waitFor();
    const originalFrame = await iframe.elementHandle();
    const frame = page.frameLocator('#local-pose-trainer iframe');
    assert.deepEqual(await frame.locator('html').evaluate(document => [
      document.dataset.theme, getComputedStyle(document).backgroundColor,
      localStorage.getItem('webkit-pose-teach-theme'),
    ]), ['light', 'rgb(255, 255, 255)', 'dark']);
    assert(await frame.locator('#themeBtn').isHidden());
    assert(await frame.locator('#themeBtn').isDisabled());
    assert(await frame.locator('#savedBtn').isHidden());
    assert(await frame.locator('#savedBtn').isDisabled());
    assert.equal(await frame.locator('html').evaluate(() => (window as any).__streams.length), 0);
    const metrics = () => frame.locator('#bottom-control').evaluate(el => ({
      height: window.innerHeight,
      scrollHeight: document.documentElement.scrollHeight,
      bottom: el.getBoundingClientRect().bottom,
    }));
    const initial = await metrics();
    assert(initial.height > 810 && initial.scrollHeight <= initial.height + 1 && initial.bottom <= initial.height);
    await frame.locator('#sample-panel summary').click();
    await page.waitForFunction(() => {
      const el = document.querySelector<HTMLIFrameElement>('#local-pose-trainer iframe')!;
      return el.clientHeight > 1150 && el.contentDocument!.documentElement.scrollHeight <= el.clientHeight + 1;
    });
    assert((await metrics()).height >= initial.height + 350);
    const size = page.viewportSize()!;
    await page.setViewportSize({width: 390, height: 844});
    await frame.locator('#sample-panel summary').click();
    await page.waitForFunction(() => {
      const el = document.querySelector<HTMLIFrameElement>('#local-pose-trainer iframe')!;
      const bottom = el.contentDocument!.getElementById('bottom-control')!.getBoundingClientRect().bottom;
      return el.clientHeight < 1050 && bottom <= el.clientHeight && el.contentDocument!.documentElement.scrollHeight <= el.clientHeight + 1;
    });
    await page.setViewportSize(size);
    assert(await page.locator('#local-pose-register').isDisabled());
    await frame.locator('#exportBtn').evaluate((el: HTMLButtonElement) => { el.disabled = false; });
    await page.locator('#local-pose-register').click();
    await page.locator('#local-pose-status').filter({hasText: 'のモデルを登録しました'}).waitFor();
    await page.waitForFunction(frame => frame && !frame.isConnected, originalFrame);
    await iframe.waitFor();
  }
  assert.equal(await page.locator('#local-pose-trainer iframe').count(), 0, '学習は独立した工程⑤');
  await installLocalTrainer();
  await next(page, 'copilot');
  await page.locator('#step-train:not([hidden])').waitFor();
  const step5 = page.locator('#tm-early-steps > li');
  const instructions = await step5.innerText();
  assert.match(instructions, /1番目「気をつけ」/u);
  assert.match(instructions, /上から順に見て、自分で同じポーズをとり.*カメラ撮影/u);
  const references = step5.locator('.ws40-training-poses li:not([hidden])');
  assert.deepEqual(await references.locator('figcaption').allTextContents(),
    ['1番目「気をつけ」（stand）', '2番目「決めポーズ」（kime）']);
  const referenceImages = references.locator('img');
  assert.match(await referenceImages.nth(0).getAttribute('src') ?? '', /stand-pose\.svg$/u);
  assert.match(await referenceImages.nth(1).getAttribute('src') ?? '', /^blob:/u);
  assert.match(instructions, /モデルを学習/u);
  assert.equal(await step5.getByRole('button', {name: 'この教材でポーズを学習する', exact: true}).count(), 0);
  await checkLocalTrainer();
  await next(page, 'train');
  await page.locator('#local-pose-trainer iframe').waitFor({state: 'detached'});

  // 取り込み：不正なファイル→日本語エラー、D&DでJPEG、ファイル選択でPNG
  await page.setInputFiles('#generated-file', {name: 'fake.png', mimeType: 'image/png', buffer: Buffer.from('<svg></svg>')});
  await page.waitForSelector('#import-error:has-text("PNG・JPEG・WebPの画像ではありません")');
  await page.setInputFiles('#generated-file', {name: 'image.gif', mimeType: 'image/gif', buffer: Buffer.from('GIF89a')});
  await page.waitForSelector('#import-error:has-text("PNG・JPEG・WebPの画像ではありません")');
  await page.setInputFiles('#generated-file', {name: 'large.png', mimeType: 'image/png', buffer: Buffer.alloc(10 * 1024 * 1024 + 1)});
  await page.waitForSelector('#import-error:has-text("10MBまで")');
  await page.setInputFiles('#generated-file', {name: 'copilot.webp', mimeType: 'image/webp', buffer: await makeImage(page, 'image/webp')});
  await page.waitForSelector('#adjust-panel[data-source-type="image/webp"]');
  assert.equal(await page.locator('#step-nav a[href="#/import"][data-done="true"]').count(), 0);
  const paste = page.getByRole('textbox', {name: '画像を貼り付け'});
  await page.evaluate(() => navigator.clipboard.writeText('https://example.test/image.png'));
  await paste.focus();
  await paste.press('ControlOrMeta+v');
  await page.waitForSelector('#import-error:has-text("画像が貼り付けられませんでした")');
  assert.equal(await paste.inputValue(), '');
  assert.equal(await page.locator('#adjust-panel').getAttribute('data-source-type'), 'image/webp');

  const png = (await makeImage(page, 'image/png')).toString('base64');
  await page.evaluate((data: string) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return navigator.clipboard.write([new ClipboardItem({'image/png': new Blob([bytes], {type: 'image/png'})})]);
  }, png);
  await paste.press('ControlOrMeta+v');
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  assert.equal(await page.locator('#import-error').isHidden(), true);
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-adjust="chromaKey"]')?.checked === true);
  assert.equal(await page.locator('#kime-preview').evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(100, 120, 1, 1).data[3]), 0, '貼り付け直後に透過する');
  await page.uncheck('[data-adjust="chromaKey"]');
  assert.equal(await page.locator('#kime-preview').evaluate((canvas: HTMLCanvasElement) => canvas.getContext('2d')!.getImageData(100, 120, 1, 1).data[3]), 255, '手動OFFで元の緑背景に戻る');
  await page.check('[data-adjust="chromaKey"]');
  assert.equal(await page.locator('#step-nav a[href="#/import"][data-done="true"]').count(), 0);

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
  await page.waitForFunction(() => document.querySelector<HTMLInputElement>('[data-adjust="chromaKey"]')?.checked === true);
  assert.equal(await page.locator('[data-adjust="chromaKey"]').isChecked(), true, '取り込み時に緑背景の透過を自動で有効化する');
  await page.locator('[data-adjust="pivotY"]').fill('400');
  const cornerAlpha = await page.evaluate(() => {
    const canvas = document.querySelector('#kime-preview') as HTMLCanvasElement;
    return canvas.getContext('2d')!.getImageData(100, 120, 1, 1).data[3];
  });
  assert.equal(cornerAlpha, 0, '緑の背景が透明になる');
  await page.click('#kime-confirm');
  await page.click('#import-next');
  await page.locator('#step-tm:not([hidden])').waitFor();
  // 決めポーズの絵は suitors.json の kimeImage どおり 720×720 で保存される（調整は480単位の画面で行う）
  const kimeSize = await page.evaluate(() => new Promise<number[]>((resolve, reject) => {
    const request = indexedDB.open('tekona-ws40');
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const get = request.result.transaction('kv').objectStore('kv').get('kimePng');
      get.onsuccess = async () => {
        const bitmap = await createImageBitmap(get.result as Blob);
        resolve([bitmap.width, bitmap.height]);
      };
    };
  }));
  assert.deepEqual(kimeSize, [720, 720]);

  // 再読み込みで復元
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(await page.evaluate(() => location.hash), '#/tm');
  await page.goto(`${origin}/ws40/#/import`);
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  assert.equal(await page.locator('[data-adjust="chromaKey"]').isChecked(), true);
  assert.equal(await page.inputValue('[data-adjust="pivotY"]'), '400');
  assert.equal(await page.locator('#step-nav a[data-done="true"]').count(), 5);
  await page.click('#import-next');
  await page.locator('#step-tm:not([hidden])').waitFor();
  assert(await page.locator('#model-recognize').isEnabled(), '再読み込み後も登録済みモデルを使える');
  assert(await page.locator('#tm-continue').isEnabled());
  const learn = await openTraining(page);
  await page.locator('#legacy-model-url summary').click();
  assert(await learn.getByTestId('model-url-input').isVisible());

  // TM：不正入力は日本語エラー
  for (const [input, pattern] of [
    ['', /モデルのURLを貼り付け/u],
    ['not a model', /URLの形式ではありません/u],
    ['https://teachablemachine.withgoogle.com/train/pose', /モデルのリンクではありません/u],
    ['http://teachablemachine.withgoogle.com/models/A/', /https:\/\/ で始まる/u],
    ['https://example.com/models/A/', /配信元（example\.com）は使えません/u],
    ['https://teachablemachine.withgoogle.com/models/Missing1/', /model\.json が見つかりません|metadata\.json が見つかりません/u],
    [BAD_CLASSES, /クラスの数を確認/u],
  ] as const) {
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.fill('#model-url', input);
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.click('#model-verify');
    await page.waitForFunction(() => document.querySelector('#model-status')!.getAttribute('data-ok') === 'false');
    assert.match(await page.textContent('#model-status'), pattern, input);
    assert.equal(await page.getAttribute('[data-testid="model-url-error"]', 'data-code') !== '', true);
  }
  await page.goto(`${origin}/ws40/#/build`);
  await page.waitForFunction(() => location.hash === '#/tm');
  assert.match(await page.textContent('#global-message'), /モデルのURLを確認/u);
  await openTraining(page);
  for (const [metadata, code] of [
    [null, 'network'],
    [{packageName: '@teachablemachine/image', labels: ['stand', 'kime']}, 'model-type'],
    [{packageName: '@teachablemachine/pose', labels: ['stand', 'kime', 'rejected']}, null],
  ] as const) {
    await context.route(MODEL + 'metadata.json', (route: any) => metadata ? route.fulfill({json: metadata}) : route.abort(), {times: 1});
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.fill('#model-url', MODEL);
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.click('#model-verify');
    if (code) {
      const error = page.locator(`[data-testid="model-url-error"][data-code="${code}"]`);
      await error.waitFor();
      assert.match(await error.textContent(), /[ぁ-んァ-ン一-龠]/u);
    } else {
      await page.waitForSelector('[data-testid="model-url-ok"]:has-text("使う欄の順番")');
    }
  }
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.fill('#model-url', DEFAULT_CLASSES);
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.click('#model-verify');
  await page.waitForSelector('#model-status[data-ok="true"]:has-text("1番目：気をつけ")');
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.fill('#model-url', '  ' + MODEL + 'model.json  ');
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.click('#model-verify');
  await page.waitForSelector('#model-status[data-ok="true"]:has-text("確認できました")');
  assert.equal(await page.inputValue('#model-url'), MODEL);
  await chooseOutlineStep(page, '#step-nav a[href="#/tm"]');
  await page.locator('#tm-continue:enabled').waitFor();
  await page.click('#tm-continue');
  await page.locator('#step-build:not([hidden])').waitFor();

  // 試演・保存・エラー復帰
  await checkLearningTip(page, 'test', /気をつけでは進まない/u);
  await page.click('#play-scene');
  await page.waitForSelector('#play-scene:disabled');
  await page.click('#play-stop');
  await page.waitForSelector('#play-scene:enabled');
  assert.equal(await page.getByTestId('player-frame').count(), 0, '生成中に停止したら再生を始めない');
  await page.click('#play-scene');
  await page.waitForSelector('#player[data-state="playing"] :text("選んだ求婚者の場面")');
  assert.match(await page.textContent('#build-status'), /できました（\d+\.\d秒）/u);
  const player = page.frameLocator('[data-testid="player-frame"]');
  assert.equal(await player.locator('body').getAttribute('data-loaded'), String(withModel.length), '生成したSB3を再生ページへ渡す');
  assert.equal(await player.locator('body').getAttribute('data-playing'), 'true');
  assert.match(await page.getAttribute('[data-testid="player-frame"]', 'allow'), /camera/u);
  await page.click('#play-full');
  await page.waitForSelector('#player[data-state="playing"] :text("本編")');
  await page.click('#play-stop');
  assert.equal(await page.locator('[data-testid="player-frame"]').count(), 0, '止めると再生ページを閉じる');
  const sb3 = page.waitForEvent('download');
  await page.click('#download-sb3');
  assert.equal((await sb3).suggestedFilename(), 'tekona-ryoshi.sb3');
  await page.click('#play-full');
  await page.waitForSelector('#player[data-state="playing"]');
  fakeControl.fail = true;
  await page.locator('#rebuild-options > summary').click();
  await page.click('#rebuild');
  await page.waitForSelector('#build-error:not([hidden])');
  assert.equal(await page.getByTestId('player-frame').count(), 0, '作り直すと以前の再生は閉じる');
  assert.match(await page.textContent('#build-error-text'), /作品をつくれませんでした：テスト用の失敗/u);
  for (const [code, href, label] of [
    ['WS40-REJECTED-PNG', '#/import', '⑥で絵を見直す'],
    ['WS40-ROSTER-PNG', '#/suitor', '②で求婚者を選び直す']
  ]) {
    fakeControl.fail = code;
    await page.click('#build-retry');
    await page.waitForSelector('#build-error:not([hidden])');
    assert.equal(await page.getAttribute('#build-error-fix', 'href'), href);
    assert.equal(await page.innerText('#build-error-fix'), label);
  }
  await page.click('#build-retry');
  await page.waitForSelector('#build-status:has-text("できました")');
  assert.equal(await page.locator('#build-error').isHidden(), true);

  // 確認済みのモデルが作る直前に読めない（公開が消えた・回線が止まった）→ 認識なしでつくる
  await context.route(MODEL + 'metadata.json', (route: any) => route.fulfill({status: 503, body: 'unavailable'}));
  await page.click('#rebuild');
  await page.waitForSelector('#build-status:has-text("ポーズ認識はしない作品にしました")');
  await context.unroute(MODEL + 'metadata.json');

  // Click mode keeps the verified URL available for later use.
  await page.goto(`${origin}/ws40/#/tm`);
  await useClickMode(page);
  assert.match(await page.textContent('#build-summary'), /なし（ポーズ認識はしない）/u);
  await page.click('#play-scene');
  await page.waitForSelector('#build-status:has-text("できました")');
  assert.doesNotMatch(await page.textContent('#build-status'), /読み込めなかった/u);
  await page.reload();
  await page.waitForSelector('#step-build:not([hidden])');
  await page.goto(`${origin}/ws40/#/train`);
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.click('#model-verify');
  await page.waitForSelector('#model-status[data-ok="true"]:has-text("確認できました")');
  await chooseOutlineStep(page, '#step-nav a[href="#/tm"]');
  await page.locator('#model-recognize').check();
  await page.click('#tm-continue');
  await page.locator('#step-build:not([hidden])').waitFor();
  assert.match(await page.textContent('#build-summary'), /Good123/u);
  assert.deepEqual(errors, []);
  await context.close();
});

test('棒人間の確定時に保存できなければ、プレビューと保存失敗の案内を両方表示する', async (t) => {
  const {context, page} = await newPage();
  t.after(() => context.close());
  await open(page, '#/suitor');
  await page.check('input[value="ryoshi"]');
  await next(page, 'suitor');
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function(value, key) {
      if (this.transaction.db.name === 'tekona-ws40') throw new DOMException('Storage unavailable', 'QuotaExceededError');
      return put.call(this, value, key);
    };
  });
  await page.frameLocator('#stick-editor-host iframe').locator('#confirm').click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  assert(await page.locator('#global-message').isVisible());
  assert.match(await page.innerText('#global-message'), /入力を保存できませんでした/u);
});

test('実エディタで確定直後に再読み込みしても工程3の求婚者とPNGが残る', async (t) => {
  const {context, page} = await newPage({editor: 'real'});
  t.after(() => context.close());
  await open(page, '#/suitor');
  await page.check('input[value="ryoshi"]');
  await next(page, 'suitor');
  await page.frameLocator('#stick-editor-host iframe').locator('#copy').click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert.equal(new URL(page.url()).hash, '#/draw');
  assert(await page.locator('#stick-preview').isVisible());
});

test('画面幅に応じて作業領域を広げ、狭い画面では1列に戻す', async (t) => {
  const {context, page} = await newPage();
  t.after(() => context.close());
  const bounds = async (selector: string) => {
    const box = await page.locator(selector).boundingBox();
    assert(box, selector);
    return box;
  };
  const noOverflow = async () => assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.setViewportSize({width: 1920, height: 900});
  await open(page, '#/suitor');
  const cardFirst = await bounds('.ws40-suitor:first-child');
  const cardLast = await bounds('.ws40-suitor:last-child');
  assert.equal(cardFirst.y, cardLast.y, '大画面では8人を1行に並べる');
  await page.getByTestId('suitor-option-ryoshi').check();
  await next(page, 'suitor');
  await page.frameLocator('#stick-editor-host iframe').locator('#c').waitFor();
  for (const width of [320, 390, 768, 900, 1023, 1024, 1050, 1279, 1280, 1366, 1440, 1600, 1680, 1920, 2560]) {
    await page.setViewportSize({width, height: 900});
    await noOverflow();
    const editor = await bounds('#stick-editor-host iframe');
    const workspace = await bounds('.ws40');
    const source = await bounds('#draw-source');
    if (width < 1280) {
      assert(editor.y > source.y);
      assert(editor.width >= workspace.width - 60, `幅${width}: エディタが行全体を使う`);
    } else {
      assert(editor.x > source.x);
      assert(editor.width > 760, `幅${width}: 横並びに十分な編集幅`);
    }
    if (width >= 1920) assert(editor.width >= 1200);
    if (width === 1280 || width === 1440) {
      const preview = await bounds('#draw-workspace > .ws40-columns > .ws40-figure:last-child');
      assert.equal(preview.x, source.x);
      assert(preview.y > source.y && editor.width >= (width === 1280 ? 780 : 880));
    }
    if (width === 1024) assert(editor.width >= 640);
  }
  await page.setViewportSize({width: 1920, height: 900});
  await page.click('#stick-export');
  await page.locator('#step-copilot:not([hidden])').waitFor();
  const materials = '#copilot-panel > ol > li:nth-child(2)';
  const textField = '#copilot-panel > ol > li:nth-child(3)';
  assert((await bounds(materials)).x < (await bounds(textField)).x);
  await page.setViewportSize({width: 390, height: 844});
  assert((await bounds(materials)).y < (await bounds(textField)).y);
  await noOverflow();

  await page.route('**/teachable-machine-training/pose.html**', route => route.fulfill({
    status: 200, contentType: 'text/html',
    body: '<!doctype html><div style="height:300px">trainer</div><script>window.poseModelStore={save(){},exportSessions(){}}</script>',
  }));
  await next(page, 'copilot');
  await page.locator('#local-pose-trainer iframe:not([data-loading])').waitFor();
  await page.setViewportSize({width: 1280, height: 900});
  assert((await bounds('#local-pose-trainer iframe')).width >= 640);
  await noOverflow();
  await page.setViewportSize({width: 1440, height: 900});
  assert((await bounds('#local-pose-trainer iframe')).width >= 760);
  await noOverflow();
  await page.setViewportSize({width: 1920, height: 900});
  assert((await bounds('#local-pose-trainer iframe')).width >= 1200);
  for (const width of [1279, 1024, 900]) {
    await page.setViewportSize({width, height: 900});
    await page.locator(width >= 1024 ? '#step-nav-panel[data-pinned]' : '#step-nav-toggle').waitFor();
    assert(await page.evaluate(() => {
      const trainer = document.querySelector('#local-pose-trainer iframe')!.getBoundingClientRect();
      const instructions = document.querySelector('#tm-early-steps')!.getBoundingClientRect();
      return trainer.top >= instructions.bottom && trainer.width >= 640;
    }));
    await noOverflow();
  }

  await next(page, 'train');
  await page.setInputFiles('#generated-file', {name: 'art.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.locator('#adjust-panel:not([hidden])').waitFor();
  await page.setViewportSize({width: 1920, height: 900});
  assert((await bounds('#kime-preview')).width >= 580);
  assert((await bounds('.ws40-adjust')).x > (await bounds('#kime-preview')).x);
  await page.setViewportSize({width: 390, height: 844});
  assert((await bounds('.ws40-adjust')).y > (await bounds('#kime-preview')).y);
  await noOverflow();
});

test('実エディタの高さと後続ボタンの位置は画面幅を変えても安定する', async (t) => {
  const {context, page} = await newPage({editor: 'real'});
  t.after(() => context.close());
  await page.setViewportSize({width: 1440, height: 900});
  await open(page, '#/suitor');
  await page.check('[data-testid="suitor-option-ryoshi"]');
  await next(page, 'suitor');
  const kime = '[data-testid="stick-figure-frame"]';
  const rejected = '[data-testid="stick-rejected-frame"]';
  await page.frameLocator(kime).locator('#copy').waitFor();
  await page.locator('#draw-mode-advanced').click();
  await page.frameLocator(rejected).locator('#copy').waitFor();

  for (const width of [1440, 1280, 1100, 1024, 760, 390, 320, 1024, 1280, 1440]) {
    await page.setViewportSize({width, height: 900});
    await page.waitForTimeout(150);
    const measure = () => page.evaluate(() => {
      const frames = Array.from(document.querySelectorAll<HTMLIFrameElement>('#stick-editor-host iframe, #stick-rejected-editor-host iframe'));
      return {
        frames: frames.map(frame => {
          const box = frame.getBoundingClientRect();
          return [box.width, box.height, box.top + scrollY, frame.style.height];
        }),
        nextTop: document.querySelector('#stick-export')!.getBoundingClientRect().top + scrollY,
        scrollY,
      };
    });
    const initial = await measure();
    assert.equal(initial.frames.length, 2);
    assert(initial.frames.every(frame => frame[3] === ''), 'iframe の高さはCSSだけで決める');
    for (let i = 0; i < 5; i++) {
      await page.waitForTimeout(100);
      assert.deepEqual(await measure(), initial, `viewport ${width}px: パネル位置と高さが静止する`);
    }
    for (const selector of [kime, rejected]) {
      const frame = page.frameLocator(selector);
      assert(await frame.locator('#canvas').isVisible());
      await frame.locator('#copy').scrollIntoViewIfNeeded();
      assert(await frame.locator('#copy').isVisible());
    }
  }
  await page.frameLocator(rejected).locator('#copy').click();
  await page.locator('#stick-export').waitFor();
  await page.waitForFunction(() => !(document.querySelector('#stick-export') as HTMLButtonElement).disabled);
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
  assert.deepEqual([params.get('embed'), params.get('slots'), params.get('ws'), params.get('parentOrigin')], ['1', '1', 'tekona-ws40-kime-ryoshi', origin]);
  const frame = page.frameLocator('[data-testid="stick-figure-frame"]');
  await frame.locator('#canvas').waitFor();
  await frame.locator('#copy').waitFor({state: 'visible'});
  assert.equal(params.get('lang'), 'ja');
  assert.equal(await frame.locator('html').getAttribute('lang'), 'ja');
  assert.equal(await frame.locator('#copy').innerText(), '決定して画像をコピー');
  assert(await frame.locator('#save').isVisible(), '右上に保存アイコンがある');
  assert.equal(await frame.locator('#lang').count(), 0);
  assert.equal(await frame.locator('#presets button img').count(), 4);
  // iframe の高さが中身に合い、中でスクロールしない（キャンバス上端＝棒人間の頭が切れない）
  await page.waitForFunction(() => {
    const element = document.querySelector('[data-testid="stick-figure-frame"]') as HTMLIFrameElement;
    const inner = element.contentDocument!.documentElement;
    return inner.scrollHeight <= inner.clientHeight + 1 && element.contentDocument!.querySelector('canvas')!.getBoundingClientRect().top >= 0;
  });

  // Replay an otherwise valid confirmation from a different origin or window.
  await page.evaluate(async () => {
    const frame = document.querySelector<HTMLIFrameElement>('[data-testid="stick-figure-frame"]')!;
    const png = await new Promise<Blob>((resolve) => document.createElement('canvas').toBlob((blob) => resolve(blob!)));
    const data = {protocol: 'stick-figure-draw', version: 1, type: 'confirm', payload: {slot: 1, png}};
    window.dispatchEvent(new MessageEvent('message', {origin: 'https://example.com', source: frame.contentWindow, data}));
    window.dispatchEvent(new MessageEvent('message', {origin: location.origin, source: window, data}));
    const {store} = await import('./js/store.js');
    if (await store.get('stickPng')) throw new Error('別の送信元からポーズが登録されました');
  });
  assert.equal(await page.locator('#stick-preview').isHidden(), true);

  // export 要求への応答（exported）と一操作での遷移。
  await page.click('#stick-export');
  await page.locator('#step-copilot:not([hidden])').waitFor();
  await page.locator('#step-copilot').getByRole('link', {name:'戻る', exact:true}).click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  const size = await page.evaluate(async () => {
    const image = document.querySelector('#stick-preview') as HTMLImageElement;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  assert.deepEqual(size, [720, 720]);

  // Move the figure and confirm the pose in the embedded editor.
  const before = await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state'));
  await frame.locator('#canvas').scrollIntoViewIfNeeded();
  const box = await frame.locator('#canvas').boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.55);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5, {steps: 5});
  await page.mouse.up();
  await page.evaluate(() => delete (document.querySelector('#stick-preview') as HTMLElement).dataset.accepted);
  await page.evaluate(() => navigator.clipboard.writeText('waiting for the pose PNG'));
  await frame.locator('#copy').click();
  await page.waitForSelector('#stick-preview[data-accepted="true"]');
  await page.waitForFunction(async () => (await navigator.clipboard.read()).some((item) => item.types.includes('image/png')));
  const saved = await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state'));
  assert(saved, 'ws で分けたキーに保存される');
  assert.notEqual(saved, before);
  assert.equal(await page.evaluate(() => localStorage.getItem('stickman-pose-maker-v1')), null, '単独利用のキーは使わない');

  // 再読込：棒人間PNGはポータル側、ポーズはエディタ側に残る
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('#stick-preview:not([hidden])');
  await page.frameLocator('[data-testid="stick-figure-frame"]').locator('#canvas').waitFor();
  assert.equal(await frame.locator('html').getAttribute('lang'), 'ja');
  assert.equal(await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state')), saved);
  await page.click('#stick-export');
  await page.locator('#step-copilot:not([hidden])').waitFor();

  // 同一オリジンの学習ツールが所有するセッションだけ、既存のリセットと一緒に消す。
  await context.route('**/teachable-machine-training/pose.html', route => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><script>
      window.poseModelStore = { removeSessions: async (...args) => {
        if (args.length !== 0) throw new Error('expected all trainer sessions');
        const owned = Array.from({length: 8}, (_, i) => 'trainer-session-' + i);
        const count = await new Promise((resolve, reject) => {
          const db = indexedDB.open('trainer-reset-fixture', 1);
          db.onupgradeneeded = () => db.result.createObjectStore('models');
          db.onerror = () => reject(db.error);
          db.onsuccess = () => {
            const tx = db.result.transaction('models', 'readwrite');
            const models = tx.objectStore('models');
            for (const key of owned) models.delete(key);
            tx.oncomplete = () => { db.result.close(); resolve(owned.length); };
            tx.onerror = () => reject(tx.error);
          };
        });
        return count;
      } };
    </script>`,
  }));
  async function trainerKeys(seed: boolean) {
    return page.evaluate((seed: boolean) => new Promise<string[]>((resolve, reject) => {
      const req = indexedDB.open('trainer-reset-fixture', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('models');
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const tx = req.result.transaction('models', 'readwrite');
        const models = tx.objectStore('models');
        if (seed) {
          for (let i = 0; i < 8; i++) models.put('data', 'trainer-session-' + i);
          models.put('keep', 'other-app-model');
        }
        const keys = models.getAllKeys();
        tx.onerror = () => reject(tx.error);
        tx.oncomplete = () => { req.result.close(); resolve(keys.result as string[]); };
      };
    }), seed);
  }
  assert.equal((await trainerKeys(true)).length, 9);
  // 保存データの消去でエディタの保存も消える
  await page.goto(`${origin}/ws40/#/portal`);
  await page.waitForSelector('html[data-ready="true"]');
  const reset = page.getByRole('button', {name: '保存データを消して最初から始める'});
  assert.equal(await reset.isEnabled(), true);
  await page.evaluate(() => localStorage.setItem('other-workshop:state', 'keep'));
  await reset.click();
  const dialog = page.getByRole('dialog', {name: '保存データを削除しますか？'});
  await dialog.waitFor();
  const cancel = dialog.getByRole('button', {name: 'キャンセル'});
  assert.equal(await cancel.evaluate(button => button === document.activeElement), true);
  await cancel.click();
  await dialog.waitFor({state: 'hidden'});
  assert.equal(await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state')), saved);
  assert.equal((await trainerKeys(false)).length, 9, 'キャンセルは学習データも残す');
  await reset.click();
  await Promise.all([page.waitForEvent('load'), dialog.getByRole('button', {name: '削除して最初から'}).click()]);
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForFunction(() => localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state') === null);
  assert.equal(new URL(page.url()).hash, '#/portal');
  assert.deepEqual(await trainerKeys(false), ['other-app-model']);
  assert.equal(await reset.isEnabled(), true, '教材に下書きがなくても学習データを消せる');
  assert.equal(await page.evaluate(() => localStorage.getItem('other-workshop:state')), 'keep');
  await page.goto(`${origin}/ws40/#/draw`);
  await page.waitForFunction(() => location.hash === '#/suitor');
  assert.deepEqual(errors, []);
  await context.close();
});

test('リセットAPIが未配信なら教材の作業データを残し、再試行できる', async () => {
  const {context, page, errors} = await newPage();
  try {
    await context.route('**/teachable-machine-training/pose.html', route => route.fulfill({status: 404}));
    await context.route('**/teachable-machine-training/', route =>
      route.fulfill({status: 200, contentType: 'text/html', body: '<!doctype html><title>旧バージョン</title>'}));
    await open(page);
    await page.evaluate(() => localStorage.setItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state', 'keep'));
    await page.click('#clear-data');
    await page.getByRole('button', {name: '削除して最初から'}).click();
    await page.getByText(/ポーズ学習データの削除を確認できなかった/u).waitFor();
    assert.equal(await page.evaluate(() => localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state')), 'keep');
    assert.equal(await page.locator('iframe[title="ポーズ学習データの削除"]').count(), 0);
    assert.equal(await page.locator('#clear-data').isEnabled(), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('作品をつくる仕組みを置いていない公開では、日本語でそう案内する', async () => {
  const {context, page, errors} = await newPage();
  await context.route('**/ws40/build/materials.json', (route: any) => route.fulfill({status: 404, body: 'not found'}));
  await open(page);
  const result = await page.evaluate(async () => {
    const adapter = await import('./js/sb3-adapter.js');
    const canvas = document.createElement('canvas');
    const kimePng: Blob = await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
    try {
      await adapter.buildWorkSb3({suitorId: 'ryoshi', kimePng, modelUrl: '', mode: 'scene'});
      return {message: 'resolved', code: ''};
    } catch (error) {
      return {message: (error as Error).message, code: (error as {code?: string}).code, expected: adapter.BUILDER_UNAVAILABLE_MESSAGE};
    }
  });
  assert.equal(result.code, 'WS40-BUILDER-UNAVAILABLE');
  assert.equal(result.message, result.expected);
  assert.match(result.message, /まだ作品をつくれません/u);
  assert.doesNotMatch(result.message, /model|モデル/iu, 'モデルの工程へは案内しない');
  assert.deepEqual(errors, []);
  await context.close();
});

// ---- 実物の生成・再生（同梱した App ./browser・ws40.lock.json の材料・Packager の再生ページ） ----

/** 720×720 の棒人間PNG（stick-figure-draw の書き出しと同じ大きさ）をページで作り、生成を1回行う。 */
async function realBuild(page: any, request: {suitorId: string; modelUrl: string; mode: 'scene' | 'full'}) {
  return page.evaluate(async ({suitorId, modelUrl, mode}: typeof request) => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 720;
    const context = canvas.getContext('2d')!;
    context.strokeStyle = '#202020';
    context.lineWidth = 12;
    context.beginPath();
    context.arc(360, 160, 60, 0, Math.PI * 2);
    context.moveTo(360, 220);
    context.lineTo(360, 480);
    context.lineTo(250, 640);
    context.moveTo(360, 480);
    context.lineTo(470, 640);
    context.moveTo(200, 260);
    context.lineTo(520, 320);
    context.stroke();
    const kimePng: Blob = await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
    const kime = new Uint8Array(await kimePng.arrayBuffer());
    const adapter = await import('./js/sb3-adapter.js');
    const started = performance.now();
    const bytes: Uint8Array = await adapter.buildWorkSb3({suitorId, kimePng, modelUrl, mode});
    const milliseconds = performance.now() - started;
    (window as any).__sb3 = bytes;
    const base64 = (data: Uint8Array) => {
      let text = '';
      for (let index = 0; index < data.length; index += 0x8000) text += String.fromCharCode(...data.subarray(index, index + 0x8000));
      return btoa(text);
    };
    return {milliseconds, sb3: base64(bytes), kime: base64(kime)};
  }, request);
}

function readProject(sb3Base64: string) {
  const files = unzipSync(new Uint8Array(Buffer.from(sb3Base64, 'base64')));
  assert(files['project.json'], 'SB3 に project.json がある');
  const text = strFromU8(files['project.json']!);
  return {files, text, project: JSON.parse(text)};
}

/** 作品のランタイムが持つ素材のうち、指定した素材IDのもの（file: で読んだ決めポーズの絵はここに入る）。 */
function runtimeAsset(project: any, assetId: string) {
  return project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4.assets.files
    .find((file: {assetId: string}) => file.assetId === assetId);
}

const realModel = 'https://teachablemachine.withgoogle.com/models/RealBuild1/';
const timings: Record<string, number> = {};

test('実物：選んだ求婚者の場面をブラウザで生成し、決めポーズの絵が新しいコスチュームとして入る。再生が始まり、止めるとカメラも止まる', {timeout: 240_000}, async (t) => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real'});
  await open(page);
  const built = await realBuild(page, {suitorId: 'ryoshi', modelUrl: realModel, mode: 'scene'});
  timings.scene = built.milliseconds;
  const {files, text, project} = readProject(built.sb3);
  assert(Object.keys(files).length > 100, '土台SB3の素材ごと書き出す');
  assert.deepEqual(project.extensions, ['kubohiroyakamishibai4']);
  const kime = runtimeAsset(project, 'ryoshi-kime');
  assert(kime, 'ryoshi の kime が新しい絵になる');
  assert.equal(kime.data, built.kime, '送った決めポーズのPNGそのもの');
  assert.equal(runtimeAsset(project, 'sato-kime'), undefined, '他の求婚者の kime は既存の絵のまま');
  assert(text.includes(realModel), 'モデルのURLが入る');
  assert.match(text, /file: ws40\/kime\.png\\n {4}bitmapResolution: 2/u, '台本（埋め込み文書）が新しい絵を指す');

  // 再生：同じオリジンの再生ページへ渡し、VM が作品を読み込んで緑の旗を押す
  const playing = await page.evaluate(async () => {
    const adapter = await import('./js/sb3-adapter.js');
    const container = document.createElement('div');
    container.id = 'real-player';
    document.body.prepend(container);
    const started = performance.now();
    (window as any).__player = await adapter.playSb3({container, sb3: (window as any).__sb3, mode: 'scene'});
    const view = (container.querySelector('iframe') as HTMLIFrameElement).contentWindow as any;
    const vm = view.Scratch.vm;
    const ryoshi = vm.runtime.targets.find((target: any) => target.isOriginal && target.sprite.name === 'Ryoshi');
    // 作品がカメラを開いたとき（再生ページの getUserMedia）も、ポータルのガードが止める対象になる
    const stream: MediaStream = await view.navigator.mediaDevices.getUserMedia({video: true});
    (window as any).__playerTrack = stream.getVideoTracks()[0];
    return {
      milliseconds: performance.now() - started,
      state: container.dataset.state,
      runtimeLoaded: vm.extensionManager.isExtensionLoaded('kubohiroyakamishibai4'),
      ryoshiCostumes: ryoshi?.getCostumes().map((costume: any) => costume.name),
      allow: (container.querySelector('iframe') as HTMLIFrameElement).allow,
      cameraLive: stream.getVideoTracks()[0]!.readyState,
      tracked: (window as any).__ws40.activeMediaCount(),
    };
  });
  timings.play = playing.milliseconds;
  assert.equal(playing.state, 'playing');
  assert.equal(playing.runtimeLoaded, true, '作品のランタイム（紙芝居の拡張機能）が読み込まれる');
  assert.deepEqual(playing.ryoshiCostumes, ['stand', 'kime', 'rejected']);
  assert.match(playing.allow, /camera/u);
  assert.equal(playing.cameraLive, 'live');
  assert.equal(playing.tracked, 1);
  const stopped = await page.evaluate(() => {
    (window as any).__player.stop();
    return {
      frames: document.querySelectorAll('#real-player iframe').length,
      tracked: (window as any).__ws40.activeMediaCount(),
      camera: (window as any).__playerTrack.readyState,
    };
  });
  assert.equal(stopped.frames, 0, '止めると再生ページを閉じる');
  assert.equal(stopped.tracked, 0, '止めるとカメラを放す');
  assert.equal(stopped.camera, 'ended');
  assert.deepEqual(errors, []);
  await context.close();
});

test('実物：画面の「選んだ求婚者の場面を試す」で作品をつくって再生し、工程を離れると再生ページを閉じる', {timeout: 240_000}, async (t) => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real'});
  await open(page, '#/suitor');
  await page.check('input[value="utabito"]');
  await next(page, 'suitor');
  await page.frameLocator('#stick-editor-host iframe').locator('#c').waitFor();
  await page.click('#stick-export');
  await page.locator('#step-copilot:not([hidden])').waitFor();
  await next(page, 'copilot');
  await next(page, 'train');
  await page.setInputFiles('#generated-file', {name: 'copilot.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  await page.click('#kime-confirm');
  await page.click('#import-next');
  await page.locator('#step-tm:not([hidden])').waitFor();
  await useClickMode(page);
  await page.click('#play-scene');
  await page.waitForSelector('#player[data-state="playing"]', {timeout: 120_000});
  assert.match(await page.textContent('#build-status'), /できました（\d+\.\d秒）/u);
  assert.equal(await page.locator('#build-error').isHidden(), true);
  const loaded = await page.evaluate(() => {
    const vm = (document.querySelector('[data-testid="player-frame"]') as HTMLIFrameElement).contentWindow!.Scratch.vm;
    return vm.runtime.targets.some((target: any) => target.isOriginal && target.sprite.name === 'Utabito');
  });
  assert.equal(loaded, true);
  await page.click('#step-build a[href="#/tm"]');
  await page.waitForSelector('#step-tm:not([hidden])');
  assert.equal(await page.locator('[data-testid="player-frame"]').count(), 0, '工程を離れると再生を止める');
  assert.equal(await page.evaluate(() => (window as any).__ws40.activeMediaCount()), 0);
  assert.deepEqual(errors, []);
  await context.close();
});

test('実物：モデルなし（空文字）でも本編を生成でき、認識を待たない作品になる', {timeout: 240_000}, async (t) => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real'});
  await open(page);
  const built = await realBuild(page, {suitorId: 'gunji', modelUrl: '', mode: 'full'});
  timings.full = built.milliseconds;
  const {text, project} = readProject(built.sb3);
  assert.equal(runtimeAsset(project, 'gunji-kime')?.data, built.kime, '絵はモデルがなくても入る');
  assert(!text.includes('teachablemachine.withgoogle.com/models/'), '参加者のモデルURLは入らない');
  // 2回目以降は材料を取り直さない
  const again = await realBuild(page, {suitorId: 'gunji', modelUrl: '', mode: 'scene'});
  timings.sceneCached = again.milliseconds;
  assert.equal(runtimeAsset(readProject(again.sb3).project, 'gunji-kime')?.data, again.kime);
  assert.deepEqual(errors, []);
  await context.close();
});

test('実物：生成の中止で Worker を止め、すぐに AbortError で終わる', {timeout: 240_000}, async (t) => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real'});
  await open(page);
  const result = await page.evaluate(async () => {
    const adapter = await import('./js/sb3-adapter.js');
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 720;
    const kimePng: Blob = await new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), 'image/png'));
    const workers: Worker[] = [];
    const OriginalWorker = window.Worker;
    (window as any).Worker = class extends OriginalWorker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        workers.push(this);
      }
    };
    const controller = new AbortController();
    const pending = adapter.buildWorkSb3({suitorId: 'sato', kimePng, modelUrl: '', mode: 'full', signal: controller.signal});
    // Worker が起動して組み立てを始めてから中止する
    while (workers.length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const aborted = performance.now();
    controller.abort();
    try {
      await pending;
      return {name: 'resolved'};
    } catch (error) {
      return {name: (error as Error).name, milliseconds: performance.now() - aborted, workers: workers.length};
    }
  });
  assert.equal(result.name, 'AbortError');
  assert(result.milliseconds! < 200, `中止してから ${result.milliseconds} ms`);
  assert.equal(result.workers, 1);
  // 中止の後も同じページでつくり直せる
  const built = await realBuild(page, {suitorId: 'sato', modelUrl: '', mode: 'scene'});
  assert.equal(runtimeAsset(readProject(built.sb3).project, 'sato-kime')?.data, built.kime);
  assert.deepEqual(errors, []);
  await context.close();
});

after(() => {
  if (Object.keys(timings).length) console.log(`# ws40 browser build timings (ms): ${JSON.stringify(Object.fromEntries(Object.entries(timings).map(([key, value]) => [key, Math.round(value)])))}`);
});

test('OpenAIは指定リンクと中継設定の両方がある場合だけ表示する', {timeout: 30000}, async () => {
  const {context, page, errors} = await newPage();
  let requests = 0;
  let endpoint: string | null = 'https://ws40-broker.example.test/api/ws40/image';
  await context.route('**/ws40/image-broker.json', (route: any) => {
    requests++;
    return route.fulfill({json: {endpoint}});
  });
  try {
    for (const suffix of ['#/suitor', '?openai=0#/suitor']) {
      await open(page, suffix);
      assert.equal(await page.locator('#image-provider-choice').evaluate((el: HTMLElement) => el.hidden), true);
      assert.equal(await page.locator('#openai-rejected-panel').evaluate((el: HTMLElement) => el.hidden), true);
      assert.equal(await page.locator('#copilot-panel').evaluate((el: HTMLElement) => el.hidden), false);
    }
    assert.equal(requests, 0);
    endpoint = null;
    const config = page.waitForResponse((response: any) => response.url().endsWith('/ws40/image-broker.json'));
    await open(page, '?openai=1#/suitor');
    await config;
    assert.equal(requests, 1);
    assert.equal(await page.locator('#image-provider-choice').evaluate((el: HTMLElement) => el.hidden), true);
    assert.equal(await page.locator('#openai-rejected-panel').evaluate((el: HTMLElement) => el.hidden), true);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test('OpenAIの任意経路は利用コードと画像・補足文を中継へ送り、結果を取り込める', {timeout: 30000}, async () => {
  const {context, page, errors} = await newPage();
  const endpoint = 'https://ws40-broker.example.test/api/ws40/image';
  const code = 'ws40_' + 'x'.repeat(32);
  let calls = 0;
  let output: Buffer;
  await context.route('**/ws40/image-broker.json', (route: any) => route.fulfill({json: {endpoint}}));
  await context.route(endpoint, (route: any) => {
    calls++;
    const request = route.request();
    assert.equal(request.method(), 'POST');
    assert.equal(request.headers()['x-workshop-code'], code);
    assert.equal(request.headers().authorization, undefined);
    const payload = request.postDataJSON();
    assert.equal(payload.pose, 'kime');
    assert.equal(payload.details, '照れ笑い');
    assert.match(payload.reference, /^iVBORw0KGgo/u);
    assert.match(payload.stick, /^iVBORw0KGgo/u);
    return route.fulfill({status: 200, contentType: 'image/png', body: output});
  });
  try {
    await open(page, '?openai=1#/suitor');
    await page.getByTestId('suitor-option-ryoshi').check();
    await next(page, 'suitor');
    await page.frameLocator('#stick-editor-host iframe').locator('#c').waitFor();
    await page.click('#stick-export');
    await page.locator('#step-copilot:not([hidden])').waitFor();
    await page.locator('#image-provider').waitFor();
    assert.equal(await page.inputValue('#image-provider'), 'copilot');
    await page.selectOption('#image-provider', 'openai');
    assert(await page.locator('#copilot-panel').isHidden());
    await page.fill('#openai-code', code);
    await page.fill('#openai-details', '照れ笑い');
    await context.route(endpoint, (route: any) => route.fulfill({status: 429, json: {error: 'code_limit'}}), {times: 1});
    await page.click('#openai-kime');
    await page.locator('#openai-kime-status').filter({hasText: /上限.*⑥.*④で「やめる」/u}).waitFor();
    output = await makeImage(page, 'image/png');
    await page.click('#openai-kime');
    await page.locator('#openai-preview').waitFor({state:'visible'});
    assert.equal(calls, 1);
    assert.equal(new URL(page.url()).searchParams.get('openai'), '1');
    assert.equal(await page.evaluate(value => JSON.stringify(localStorage).includes(value), code), false);
    const savedPreview = await page.locator('#openai-preview').getAttribute('src');
    await page.click('#image-mode-fallback');
    assert(await page.locator('#openai-preview').isHidden());
    await page.click('#image-mode-basic');
    assert(await page.locator('#openai-preview').isVisible());
    assert.equal(await page.locator('#openai-preview').getAttribute('src'), savedPreview, 'やめるから戻っても未確定の生成画像を捨てない');
    assert.equal(calls, 1, '切替時に画像生成を追加で依頼しない');
    await page.selectOption('#image-provider', 'copilot');
    assert(await page.locator('#copilot-panel').isVisible());
    await page.selectOption('#image-provider', 'openai');
    await page.click('#openai-accept');
    await page.locator('#step-train:not([hidden])').waitFor();
    await next(page, 'train');
    await page.locator('#step-import:not([hidden]) #adjust-panel:not([hidden])').waitFor();
    await page.click('#kime-confirm');
    await page.locator('#step-nav a[href="#/import"][data-done="true"]').waitFor({state: 'attached'});
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});


test('④「やめる」で⑤⑥の省略を再読込しても維持し、生成ルートへ戻せる', {timeout: 120000}, async () => {
  const {context, page, errors} = await newPage({backend: builderSkip ? 'fake' : 'real'});
  try {
    await open(page, '#/suitor');
    await page.getByTestId('suitor-option-ryoshi').check();
    await next(page, 'suitor');
    await page.click('#stick-export');
    await page.locator('#step-copilot:not([hidden])').waitFor();
    assert.deepEqual((await page.locator('#step-nav a').allTextContents()).map(text => text.replace(/ ✅$/u, '')).slice(3), [
      '4. AIに絵を描かせる', '5. AIにポーズを学習させる', '6. AI絵を取り込む',
      '7. 紙芝居の進め方を選ぶ', '8. 試演・保存',
    ]);
    const original = await page.locator('#draw-source').evaluate((image: HTMLImageElement) => image.src);
    assert.match(original, /\/ryoshi-kime\.svg$/u);
    assert.match(await page.getAttribute('#copilot-source', 'src'), /\/ryoshi-stand\.svg$/u);
    await page.locator('#description').fill('もとの下書き');
    await page.click('#image-mode-fallback');
    await page.waitForFunction(() => new Promise<boolean>((resolve, reject) => {
      const db = indexedDB.open('tekona-ws40');
      db.onerror = () => reject(db.error);
      db.onsuccess = () => {
        const request = db.result.transaction('kv').objectStore('kv').get('state');
        request.onsuccess = () => {
          db.result.close();
          resolve(request.result?.skipFrom === 4);
        };
      };
    }));
    await page.reload();
    await page.locator('#step-copilot:not([hidden]) #image-mode-fallback[aria-selected="true"]').waitFor();
    assert.equal(await page.locator('#image-panel-fallback').innerText(), 'この求婚者は元の絵とクリックで進めます。⑤と⑥も「やめる」のまま「次へ」を押し、⑦で「次へ」を押します。');
    await next(page, 'copilot');
    await page.locator('#step-train:not([hidden])').waitFor();
    await next(page, 'train');
    await page.locator('#import-prepared-note').waitFor({state: 'visible'});
    await page.reload();
    await page.locator('#import-prepared-note').waitFor({state: 'visible'});
    assert.equal(await page.locator('#import-prepared-note').innerText(), '絵の取り込みを省略します。「次へ」を押してください。');
    assert(await page.locator('#generated-file').isHidden());
    assert(await page.locator('#adjust-panel').isHidden());
    assert(await page.locator('#kime-confirm').isHidden());
    await page.click('#prepared-import-next');
    await page.locator('#step-tm:not([hidden])').waitFor();
    assert(await page.locator('#model-skip').isChecked());
    assert(await page.locator('#tm-choices').isHidden());
    assert(await page.locator('#tm-fallback-note').isVisible());
    await page.click('#tm-continue');
    await page.locator('#step-build:not([hidden])').waitFor();
    if (!builderSkip) {
      const [download] = await Promise.all([
        page.waitForEvent('download', {timeout: 70000}),
        page.click('#download-sb3'),
      ]);
      const png = runtimeAsset(readProject((await readFile(await download.path())).toString('base64')).project, 'ryoshi-kime')?.data;
      const expected = await page.evaluate(async (original) => {
        const image = new Image();
        image.src = original;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 720;
        const scale = Math.min(720 / image.naturalWidth, 720 / image.naturalHeight);
        const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
        canvas.getContext('2d')!.drawImage(image, (720 - w) / 2, (720 - h) / 2, w, h);
        return canvas.toDataURL('image/png').split(',')[1];
      }, original);
      // PNGのチャンクや圧縮方法が異なっても、元の絵・寸法・配置は画素単位で同一でなければならない。
      const pixels = await page.evaluate(async ({png, expected}) => {
        async function decode(data: string) {
          const image = new Image();
          image.src = 'data:image/png;base64,' + data;
          await image.decode();
          const canvas = document.createElement('canvas');
          canvas.width = image.naturalWidth;
          canvas.height = image.naturalHeight;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(image, 0, 0);
          return {width: canvas.width, height: canvas.height,
            rgba: ctx.getImageData(0, 0, canvas.width, canvas.height).data};
        }
        const [actual, reference] = await Promise.all([decode(png), decode(expected)]);
        return {actual: [actual.width, actual.height], reference: [reference.width, reference.height],
          same: actual.rgba.length === reference.rgba.length && actual.rgba.every((v, i) => v === reference.rgba[i])};
      }, {png, expected});
      assert.deepEqual(pixels, {actual: [720, 720], reference: [720, 720], same: true},
        '選んだ求婚者のオリジナル画像・寸法・配置が実SB3にそのまま入る');
    }
    await chooseOutlineStep(page, '#step-nav a[href="#/suitor"]');
    await page.getByTestId('suitor-option-sato').check();
    await next(page, 'suitor');
    await page.click('#stick-export');
    await page.locator('#step-copilot:not([hidden]) #image-mode-basic[aria-selected="true"]').waitFor();
    assert.equal(await page.locator('#description').inputValue(), '');
    await chooseOutlineStep(page, '#step-nav a[href="#/suitor"]');
    await page.getByTestId('suitor-option-ryoshi').check();
    await next(page, 'suitor');
    await page.click('#stick-export');
    await page.locator('#step-copilot:not([hidden]) #image-mode-fallback[aria-selected="true"]').waitFor();
    await page.locator('#image-mode-fallback').press('Home');
    await page.locator('#image-mode-basic[aria-selected="true"]').waitFor();
    assert.equal(await page.locator('#description').inputValue(), 'もとの下書き');
    await next(page, 'copilot');
    await next(page, 'train');
    assert(await page.locator('#generated-file').isVisible());
    assert(await page.locator('#prepared-import-next').isHidden());
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('⑥は③のコースとやめるだけをキーボードで切り替え、実SB3に選んだ絵だけを入れる', {timeout: 190000}, async (t) => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real'});
  t.after(() => context.close());
  const shots = process.env.WS40_IMPORT_SCREENSHOTS;
  await open(page, '#/suitor');
  await page.getByTestId('suitor-option-ryoshi').check();
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  const tabs = page.getByRole('tablist', {name: '取り込む絵のコース'});
  const selected = () => tabs.getByRole('tab', {selected: true});
  const panel = page.getByRole('tabpanel');
  assert.equal(await selected().innerText(), 'A. 基本');
  assert.equal(await panel.getAttribute('aria-labelledby'), 'import-mode-basic');
  assert.match(await page.locator('#import-registration-count').innerText(), /0 \/ 1/u);
  await page.getByTestId('kime-file-input').setInputFiles({name: 'kime.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.locator('#adjust-panel').waitFor({state: 'visible'});
  if (shots) await page.locator('#step-import').screenshot({path: shots + '/06-A.png'});
  await selected().focus();
  assert(await page.locator('#import-mode-advanced').isDisabled());
  await selected().press('ArrowRight');
  assert.equal(await selected().innerText(), 'やめる');
  await selected().press('Home');
  assert.equal(await selected().innerText(), 'A. 基本');
  await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
  await page.click('#draw-mode-advanced');
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await page.locator('#step-import:not([hidden])').waitFor();
  assert.equal(await selected().innerText(), 'B. 発展');
  assert.equal(await panel.getAttribute('aria-labelledby'), 'import-mode-advanced');
  assert(await page.locator('#import-mode-basic').isDisabled());
  assert.equal(await page.locator('#import-model-mismatch').count(), 0);
  await page.click('#kime-confirm');
  await page.locator('#import-registration-count').filter({hasText: '1 / 2'}).waitFor();
  const rejectedPaste = page.getByLabel('断られたときのポーズの絵を貼り付け', {exact: true});
  await page.evaluate(() => navigator.clipboard.writeText('https://example.test/rejected.png'));
  await rejectedPaste.press('ControlOrMeta+v');
  await page.locator('#rejected-status').filter({hasText: '画像が貼り付けられませんでした'}).waitFor();
  assert.equal(await rejectedPaste.inputValue(), '');
  assert(await page.locator('#rejected-preview').isHidden());

  async function transfer(mime: string, name: string, bytes: Buffer, kind: 'drop' | 'paste') {
    await page.evaluate(({mime, name, data, kind}) => {
      const value = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
      const file = new File([value], name, {type: mime});
      const transfer = new DataTransfer();
      transfer.items.add(file);
      const selector = kind === 'drop' ? '#rejected-dropzone' : '#rejected-paste';
      const event = kind === 'drop'
        ? new DragEvent('drop', {dataTransfer: transfer, bubbles: true, cancelable: true})
        : new ClipboardEvent('paste', {clipboardData: transfer, bubbles: true, cancelable: true});
      document.querySelector(selector)!.dispatchEvent(event);
    }, {mime, name, data: bytes.toString('base64'), kind});
  }
  await transfer('image/webp', 'rejected.webp', await makeImage(page, 'image/webp'), 'paste');
  await page.locator('#rejected-preview').waitFor();
  const rejectedAlpha = await page.locator('#rejected-preview').evaluate(async (image: HTMLImageElement) => {
    const bitmap = await createImageBitmap(await (await fetch(image.src)).blob());
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width; canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d')!;
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    return [ctx.getImageData(Math.floor(canvas.width * 0.25), Math.floor(canvas.height * 0.25), 1, 1).data[3], ctx.getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height / 2), 1, 1).data[3]];
  });
  assert.deepEqual(rejectedAlpha, [0, 255], 'Bの2枚目も貼り付け時に緑背景を透過し人物を保持する');
  const webpPreview = await page.locator('#rejected-preview').getAttribute('src');
  await transfer('image/png', 'broken.png', Buffer.from('not an image'), 'drop');
  await page.locator('#rejected-status').filter({hasText: 'PNG・JPEG・WebPの画像ではありません'}).waitFor();
  assert.equal(await page.locator('#rejected-preview').getAttribute('src'), webpPreview, '拒否されたファイルは前の画像を置き換えない');
  await transfer('image/jpeg', 'rejected.jpg', await makeImage(page, 'image/jpeg'), 'drop');
  await page.waitForFunction(url => document.querySelector<HTMLImageElement>('#rejected-preview')?.getAttribute('src') !== url, webpPreview);
  const jpegPreview = await page.locator('#rejected-preview').getAttribute('src');
  const pngToPaste = (await makeImage(page, 'image/png')).toString('base64');
  await page.evaluate(data => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
    return navigator.clipboard.write([new ClipboardItem({'image/png': new Blob([bytes], {type: 'image/png'})})]);
  }, pngToPaste);
  await rejectedPaste.press('ControlOrMeta+v');
  await page.waitForFunction(url => document.querySelector<HTMLImageElement>('#rejected-preview')?.getAttribute('src') !== url, jpegPreview);
  const registeredRejected = await page.locator('#rejected-preview').evaluate(async (image: HTMLImageElement) => {
    const bytes = await (await fetch(image.src)).arrayBuffer();
    return btoa(Array.from(new Uint8Array(bytes), byte => String.fromCharCode(byte)).join(''));
  });
  await page.locator('#rejected-preview').waitFor({state: 'visible'});
  assert.match(await page.locator('#import-registration-count').innerText(), /2 \/ 2/u);
  if (shots) await page.locator('#step-import').screenshot({path: shots + '/06-B.png'});
  await page.click('#import-next');
  assert(await page.locator('#model-recognize').isDisabled(), '⑤と型の異なるモデルは選べない');
  await useClickMode(page);
  async function sb3() {
    const [download] = await Promise.all([page.waitForEvent('download', {timeout: 70000}), page.click('#download-sb3')]);
    return readProject((await readFile(await download.path())).toString('base64'));
  }
  const advanced = await sb3();
  const kime = runtimeAsset(advanced.project, 'ryoshi-kime').data;
  const rejected = runtimeAsset(advanced.project, 'ryoshi-rejected').data;
  assert(kime && rejected, 'Bは2枚とも保存する');
  assert.equal(rejected, registeredRejected, '貼り付けて登録した720px PNGがrejectedとして実SB3に入る');
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await selected().press('Home');
  assert.equal(await selected().innerText(), 'B. 発展');
  await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
  await page.click('#draw-mode-basic');
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await page.locator('#step-import:not([hidden])').waitFor();
  assert.match(await page.locator('#import-registration-count').innerText(), /1 \/ 1/u);
  assert(await page.locator('#rejected-file').isHidden());
  await page.click('#import-next');
  await page.click('#tm-continue');
  const basic = await sb3();
  assert.equal(runtimeAsset(basic.project, 'ryoshi-kime').data, kime);
  assert.equal(runtimeAsset(basic.project, 'ryoshi-rejected'), undefined, 'Aでは保存してあるrejectedを作品に入れない');
  const train = await openTraining(page);
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await train.locator('#model-url').fill(MODEL);
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await train.locator('#model-verify').click();
  await train.getByTestId('model-url-ok').waitFor();
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await selected().press('End');
  assert.equal(await selected().innerText(), 'やめる');
  const wide = page.viewportSize()!;
  await page.setViewportSize({width: 320, height: 760});
  assert(await tabs.evaluate(list => {
    const tab = list.querySelector('#import-mode-fallback')!;
    const rect = tab.getBoundingClientRect();
    return rect.right <= list.getBoundingClientRect().right && tab.scrollWidth <= tab.clientWidth;
  }), '320px幅でも長い取り込み中止タブがはみ出さない');
  await page.setViewportSize(wide);
  assert.equal(await panel.getAttribute('aria-labelledby'), 'import-mode-fallback');
  assert(await page.locator('#generated-file').isHidden());
  if (shots) await page.locator('#step-import').screenshot({path: shots + '/06-fallback.png'});
  await page.click('#prepared-import-next');
  assert(await page.locator('#tm-choices').isHidden());
  assert(await page.locator('#model-recognize').isDisabled(), '取り込みをやめた場合、過去の確認済みモデルを使わない');
  await page.click('#tm-continue');
  const original = await sb3();
  assert.notEqual(runtimeAsset(original.project, 'ryoshi-kime').data, kime);
  assert.equal(runtimeAsset(original.project, 'ryoshi-rejected'), undefined);
  assert(!original.text.includes(MODEL), '「やめる」では確認済みモデルを保存作品に入れない');
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await selected().press('ArrowLeft');
  assert.equal(await selected().innerText(), 'A. 基本');
  await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
  await page.click('#draw-mode-advanced');
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await page.locator('#step-import:not([hidden])').waitFor();
  assert.match(await page.locator('#import-registration-count').innerText(), /2 \/ 2/u);
  assert(await page.locator('#rejected-preview').isVisible());
  await openTraining(page);
  assert.equal(await page.inputValue('#model-url'), MODEL, '「やめる」を選んでもモデルの確認情報は失わない');
  assert.deepEqual(errors, []);
});
// Point WS40_TRAINER_DIST at the built teachable-machine-training site.
const trainerDist = process.env.WS40_TRAINER_DIST;
const trainerOptions = {skip: !trainerDist && 'WS40_TRAINER_DIST 未指定'};
async function openRestoredTrainer(t: import('node:test').TestContext, camera: 'blocked' | 'fake') {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  if (camera === 'blocked') {
    let requests = 0;
    await page.exposeFunction('recordCameraRequest', () => { requests++; });
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        await (window as any).recordCameraRequest();
        throw new Error('Camera unavailable');
      };
    });
    t.after(() => assert.equal(requests, 0));
  }
  const trainer = path.join(root, 'teachable-machine-training');
  t.after(() => rm(trainer, {recursive: true, force: true}));
  await cp(path.join(trainerDist!, 'assets'), path.join(trainer, 'assets'), {recursive: true});
  await cp(path.join(trainerDist!, 'pose.html'), path.join(trainer, 'pose.html'));
  const pkg = new URL(import.meta.resolve('@kubohiroya/turbowarp-teachable-machine/package.json'));
  const {version} = JSON.parse(await readFile(pkg, 'utf8'));
  await page.route(`https://cdn.jsdelivr.net/npm/@kubohiroya/turbowarp-teachable-machine@${version}/dist/runtime.js`,
    route => route.fulfill({path: fileURLToPath(new URL('dist/runtime.js', pkg))}));
  await page.route('https://accounts.google.com/gsi/client', route => route.fulfill({contentType: 'text/javascript', body: ''}));
  for (const name of ['model-stride16.json', 'group1-shard1of2.bin', 'group1-shard2of2.bin']) {
    const asset = import.meta.resolve('@kubohiroya/turbowarp-teachable-machine/posenet-assets/' + name);
    await page.route('https://storage.googleapis.com/**/' + name, route =>
      route.fulfill({path: fileURLToPath(asset), headers: {'access-control-allow-origin': '*'}}));
  }
  await open(page, '#/suitor');
  await page.getByTestId('suitor-option-ryoshi').check();
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('webkit-pose-teach-sessions', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sessions');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const classes = ['stand', 'kime'].map((name, i) => ({
      name, color: '#008800',
      samples: Array.from({length: 2}, () => ({x: Array(17 * 17 * 51).fill(i), kp: Array(51).fill(0)})),
    }));
    const tx = db.transaction('sessions', 'readwrite');
    tx.objectStore('sessions').put({colorNext: 2, classes}, 'ws40-ryoshi-2');
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    db.close();
  });
  await openTraining(page);
  const frame = page.frameLocator('#local-pose-trainer iframe');
  const register = page.locator('#local-pose-register');
  assert(await register.isDisabled());
  await frame.locator('#epochs').evaluate((el: HTMLInputElement) => { el.value = '2'; });
  await frame.locator('#trainBtn').click();
  await frame.locator('#trainBtn[aria-busy="false"]').waitFor({timeout: 90000});
  assert(await frame.locator('#exportBtn').isEnabled(), await frame.locator('#status').textContent());
  assert(await register.isEnabled());
  return {page, frame, register, errors};
}

test('⑤で保存済みの撮影例をカメラなしで学習し、求婚者に登録できる', trainerOptions, async t => {
  const {page, register, errors} = await openRestoredTrainer(t, 'blocked');
  assert(await register.evaluate(el => el.getBoundingClientRect().top >=
    document.querySelector('#local-pose-frame')!.getBoundingClientRect().bottom));
  await register.click();
  await page.locator('#local-pose-status').filter({hasText: 'のモデルを登録しました'}).waitFor();
  assert(await register.isDisabled());
  assert.deepEqual(errors, []);
});

test('⑤の④でデータ操作を開閉し、プレビュー時だけカメラを起動する', trainerOptions, async t => {
  const {frame, register, errors} = await openRestoredTrainer(t, 'fake');
  const panel = frame.locator('#stepPreview');
  assert.equal(await panel.locator('.step').innerText(), '4プレビューとモデルの保存');
  const preview = panel.locator('#previewBtn');
  const data = panel.locator('#modelData');
  const summary = data.locator('summary');
  assert.equal(await summary.innerText(), 'データの読み込み・書き出し・保存');
  assert(await data.locator('#exportBtn').isHidden());
  await summary.click();
  assert(await data.locator('#exportBtn').isVisible());
  assert.match(await data.locator('#saveHelp').innerText(), /学習済みモデルの3ファイル/u);
  await summary.click();
  assert(await data.locator('#exportBtn').isHidden());
  const streams = () => frame.locator('html').evaluate(() => (window as any).__streams.length);
  assert.equal(await streams(), 0);
  await preview.evaluate(() => {
    const original = navigator.mediaDevices.getUserMedia;
    navigator.mediaDevices.getUserMedia = async () => {
      navigator.mediaDevices.getUserMedia = original;
      throw new DOMException('Camera blocked', 'NotAllowedError');
    };
  });
  await preview.click();
  await panel.locator('#previewHelp').filter({hasText: 'Camera blocked'}).waitFor();
  assert.equal(await preview.getAttribute('aria-pressed'), 'false');
  assert(await register.isEnabled());
  await preview.click();
  await frame.locator('#pvPanel').waitFor();
  assert.equal(await streams(), 1);
  assert(await register.isEnabled());
  await preview.click();
  await preview.click();
  assert.equal(await streams(), 1);
  await frame.locator('#stopBtn').click();
  assert.equal(await preview.getAttribute('aria-pressed'), 'false');
  await frame.locator('#epochs').evaluate((el: HTMLInputElement) => { el.value = '50'; });
  await frame.locator('#trainBtn').click();
  assert(await register.isDisabled());
  await frame.locator('#trainCancel').click();
  await frame.locator('#trainBtn[aria-busy="false"]').waitFor();
  assert(await register.isDisabled());
  assert.deepEqual(errors, []);
});

test('⑤の学習画面は自動表示し、失敗時だけ再読み込み、やめると破棄する', async t => {
  const {context, page} = await newPage();
  t.after(() => context.close());
  let allow = false;
  const sessions: string[] = [];
  await page.route('**/teachable-machine-training/pose.html**', async route => {
    if (route.request().method() === 'HEAD') return route.fulfill({status: allow ? 200 : 503});
    const session = new URL(route.request().url()).searchParams.get('session')!;
    sessions.push(session);
    await route.fulfill({contentType: 'text/html', body: `<!doctype html><button id="startBtn">カメラを開始</button>
      <button id="savedBtn">保存済みモデルを開く</button>
      <script>window.poseModelStore = {save() {},exportSessions() {}}</script>`});
  });
  await open(page, '#/suitor');
  await page.getByTestId('suitor-option-ryoshi').check();
  await chooseOutlineStep(page, '#step-nav-train');
  const iframe = page.locator('#local-pose-trainer iframe:not([data-loading])');
  const retry = page.locator('#local-pose-retry');
  await retry.waitFor();
  assert.equal(await iframe.count(), 0);
  allow = true;
  await retry.click();
  await iframe.waitFor();
  assert(await retry.isHidden());
  assert(await page.frameLocator('#local-pose-trainer iframe').locator('#startBtn').isVisible());
  await page.locator('#train-mode-fallback').click();
  await iframe.waitFor({state: 'detached'});
  assert.equal(sessions.length, 1);
  await page.locator('#train-mode-basic').click();
  await iframe.waitFor();
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0], sessions[1], '同じ人物・コースの学習を再開');
  await page.locator('#step-nav-toggle').click();
  await page.locator('#step-suitors [data-suitor-id="sato"] button').click();
  await page.waitForFunction(() => {
    const frame = document.querySelector<HTMLIFrameElement>('#local-pose-trainer iframe:not([data-loading])');
    return frame && new URL(frame.src).searchParams.get('session') === 'ws40-sato-2';
  });
  assert.deepEqual(sessions, ['ws40-ryoshi-2', 'ws40-ryoshi-2', 'ws40-sato-2']);
});

test('目次の作業ZIPで、別ブラウザーへ求婚者・絵・棒人間・登録済みモデルを移せる', async t => {
  const a = await newPage();
  // Optional real cross-engine test: the default CI still uses separate Chromium profiles.
  const otherBrowser = process.env.WS40_TEST_PORTABLE_WEBKIT === '1' ? await webkit.launch() : undefined;
  const b = await newPage({otherBrowser});
  t.after(async () => {
    await Promise.all([a.context.close(), b.context.close()]);
    await otherBrowser?.close();
  });
  const png = await makeImage(a.page, 'image/png');
  await open(a.page, '#/suitor');
  await a.page.getByTestId('suitor-option-ryoshi').check();
  await a.page.locator('#step-nav-suitor[data-done="true"]').waitFor({state:'attached'});
  await chooseOutlineStep(a.page, '#step-nav-train');
  const files = [
    {name:'model.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({modelTopology:{},weightsManifest:[{paths:['weights.bin']}]}))},
    {name:'metadata.json', mimeType:'application/json', buffer:Buffer.from(JSON.stringify({labels:['stand','kime']}))},
    {name:'weights.bin', mimeType:'application/octet-stream', buffer:Buffer.from([1,2,3])},
  ];
  await a.page.locator('#local-pose-files').setInputFiles(files);
  await a.page.locator('#local-pose-status').filter({hasText:'モデルを登録しました'}).waitFor();
  await next(a.page, 'train');
  await a.page.getByTestId('kime-file-input').setInputFiles({name:'kime.png', mimeType:'image/png', buffer:png});
  await a.page.locator('#adjust-panel').waitFor();
  await a.page.locator('#kime-confirm').click();
  await a.page.locator('#step-nav-import[data-done="true"]').waitFor({state:'attached'});
  await a.page.locator('#import-next').click();
  await a.page.locator('#model-recognize').check();
  await a.page.locator('#tm-add-suitor').click();
  await a.page.locator('#suitor-heading').waitFor();
  await a.page.evaluate(() => {
    const pose = {x:365,y:400,spine:-90,head:0,armL:[195,0],armR:[165,0],legL:[97,0],legR:[83,0]};
    localStorage.setItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state',JSON.stringify({current:0,poses:[pose,pose,pose,pose]}));
  });
  await a.page.getByTestId('suitor-option-sato').check();
  await a.page.locator('#step-suitors [data-suitor-id="sato"][data-selected="true"]').waitFor({state:'attached'});
  await chooseOutlineStep(a.page, '#step-nav-import');
  const openTransfer = async (page: Page) => {
    await page.locator('#step-nav-toggle').click();
    const details = page.locator('#workshop-transfer');
    assert.equal(await details.evaluate(el=>el.previousElementSibling?.querySelector('ul:last-child')?.id),'step-suitors');
    await details.locator('summary').click();
  };
  await openTransfer(a.page);
  const [download] = await Promise.all([a.page.waitForEvent('download'), a.page.locator('#workshop-zip-export').click()]);
  assert.match(download.suggestedFilename(), /^tekona-workshop-.*\.zip$/u);
  const path = await download.path();
  assert(path);
  const zip = unzipSync(await readFile(path));
  assert(!Object.keys(zip).some(name => /sample|capture|project\.json/u.test(name)));
  assert.deepEqual(Object.keys(unzipSync(zip['draft/ryoshi/model.zip'])).sort(), ['metadata.json','model.json','weights.bin']);
  assert(zip['roster/ryoshi/model.zip']);

  await b.page.setViewportSize({width:390,height:844});
  await open(b.page, '#/suitor');
  await b.page.getByTestId('suitor-option-utabito').check();
  await b.page.locator('#step-nav-suitor[data-done="true"]').waitFor({state:'attached'});
  await b.page.evaluate(() => localStorage.setItem('an-unrelated-app', 'keep'));
  await openTransfer(b.page);
  const [picker] = await Promise.all([b.page.waitForEvent('filechooser'), b.page.locator('#workshop-zip-open').click()]);
  await picker.setFiles({name:'bad.zip',mimeType:'application/zip',buffer:Buffer.from('not a zip')});
  await b.page.locator('#workshop-zip-status').filter({hasText:'今の作業は変わっていません'}).waitFor();
  await b.page.locator('#workshop-zip-file').setInputFiles(path);
  const confirm = b.page.locator('#workshop-zip-confirm');
  await confirm.getByRole('button', {name:'キャンセル'}).click();
  await b.page.locator('#workshop-zip-status').filter({hasText:'キャンセルしました'}).waitFor();
  assert(await b.page.getByTestId('suitor-option-utabito').isChecked());

  await b.page.locator('#workshop-zip-file').setInputFiles(path);
  await confirm.getByRole('button',{name:'置き換えて再開する'}).click();
  try { await b.page.waitForURL('**/#/import', {timeout: 6000}); }
  catch (error) {
    const ui = await b.page.evaluate(() => ({
      hash: location.hash,
      status: document.querySelector('#workshop-zip-status')?.textContent,
      open: (document.querySelector('#workshop-zip-confirm') as HTMLDialogElement)?.open,
      answer: (document.querySelector('#workshop-zip-confirm') as HTMLDialogElement)?.returnValue,
    }));
    throw new Error(JSON.stringify({ui, errors:b.errors}), {cause:error});
  }
  await b.page.locator('html[data-ready="true"]').waitFor();
  await b.page.locator('#step-suitors [data-suitor-id="sato"][data-selected="true"]').waitFor({state:'attached'});
  assert.equal(await b.page.evaluate(() => localStorage.getItem('an-unrelated-app')), 'keep');
  assert.equal(await b.page.evaluate(() => JSON.parse(localStorage.getItem('stick-figure-draw:tekona-ws40-kime-ryoshi:state')!).poses[0].x),365);
  await b.page.locator('#step-nav-toggle').click();
  await b.page.locator('#step-suitors [data-suitor-id="ryoshi"] button').click();
  await b.page.locator('#step-nav-panel').waitFor({state:'hidden'});
  await b.page.locator('#adjust-panel').waitFor();
  await b.page.locator('#import-next').click();
  await b.page.locator('#step-tm:not([hidden])').waitFor();
  assert(await b.page.locator('#model-recognize').isEnabled());
  assert(await b.page.locator('#model-recognize').isChecked());
  assert.deepEqual(b.errors, []);
});

test('1024pxから左に目次を常時表示し、幅を変えても本文を操作できる', async t => {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  const resize = (width: number) => page.setViewportSize({width, height: 720});
  const outline = page.locator('#step-nav-panel');
  const toggle = page.locator('#step-nav-toggle');
  await resize(1024);
  await open(page);
  const checkPinned = async () => {
    await page.locator('#step-nav-panel[data-pinned]:not(:modal)').waitFor();
    assert(await toggle.isHidden());
    assert(await page.locator('#step-nav-close').isHidden());
    const panel = (await outline.boundingBox())!;
    const main = (await page.locator('#main-content').boundingBox())!;
    assert.equal(panel.x, 0);
    assert(panel.width > 0 && panel.width < main.x);
    for (const selector of ['.site-brand', '.site-nav', '.ws40-credit']) {
      assert((await page.locator(selector).boundingBox())!.x >= panel.width, selector);
    }
    assert(await page.locator('.site-nav').evaluate(el => el.scrollWidth <= el.clientWidth));
    assert(await page.locator('.ws40__title').evaluate(el =>
      el.getBoundingClientRect().height <= parseFloat(getComputedStyle(el).lineHeight) + 1));
    const available = await page.evaluate(() => document.body.clientWidth);
    assert.equal(main.x, Math.max(288, (available - 1920) / 2));
    assert.equal(main.width, Math.min(1920, available - main.x - 16));
    assert.notEqual(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
  };
  await checkPinned();
  await page.locator('#step-nav-suitor').click();
  await page.locator('#step-suitor:not([hidden])').waitFor();
  await page.getByTestId('suitor-option-ryoshi').check();
  await page.locator('#step-suitors [data-suitor-id="sato"] button').click();
  await page.locator('#step-suitors [data-suitor-id="sato"][data-selected="true"]').waitFor();
  await page.keyboard.press('Escape');
  await checkPinned();
  await resize(1280);
  await checkPinned();
  await resize(1440);
  await checkPinned();
  await resize(1920);
  await checkPinned();
  await resize(2200);
  await checkPinned();
  await page.locator('#step-nav-suitor').focus();
  await resize(1023);
  await toggle.waitFor();
  assert(await outline.isHidden());
  assert(await toggle.evaluate(button => button === document.activeElement));
  assert.equal((await toggle.boundingBox())!.x, 0);
  await toggle.click();
  await page.locator('#step-nav-panel:modal').waitFor();
  await resize(1024);
  await checkPinned();
  await page.locator('#step-nav-draw').click();
  await page.locator('#step-draw:not([hidden])').waitFor();
  await resize(2560);
  await checkPinned();
  await resize(390);
  await toggle.waitFor();
  await toggle.click();
  await page.keyboard.press('Escape');
  await outline.waitFor({state: 'hidden'});
  assert.deepEqual(errors, []);
});

test('目次ドロワー：PC・スマホで本文の位置と幅を変えず、キー・背景・移動で閉じる', async (t) => {
  for (const width of [1023, 390, 320]) {
    const {context, page} = await newPage();
    t.after(() => context.close());
    await page.setViewportSize({width, height: 850});
    await page.emulateMedia({reducedMotion: 'reduce'});
    await open(page);
    const drawer = page.locator('#step-nav-panel');
    const outline = page.getByRole('navigation', {name: '教材の目次'});
    const toggle = page.getByRole('button', {name: '目次', exact: true});
    const close = page.getByRole('button', {name: '目次を閉じる'});
    const portal = page.locator('#step-portal');
    assert(await drawer.isHidden());
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    assert.equal((await toggle.boundingBox())!.x, 0);
    assert.deepEqual(await toggle.evaluate(button => {
      const style = getComputedStyle(button);
      return [style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomRightRadius, style.borderBottomLeftRadius];
    }), ['0px', '20px', '20px', '0px']);

    assert.equal(await page.locator('#portal-heading').innerText(), '1. イントロダクション');
    const before = (await portal.boundingBox())!;
    await toggle.focus();
    await page.keyboard.press('Enter');
    assert(await drawer.isVisible());
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
    const overlay = (await drawer.boundingBox())!;
    const after = (await portal.boundingBox())!;
    assert.deepEqual(after, before, '目次の開閉で本文を押しのけない');
    assert.equal(overlay.x, 0);
    const corners = await drawer.evaluate(el => {
      const c = getComputedStyle(el);
      return [c.marginLeft, c.borderTopLeftRadius, c.borderBottomLeftRadius, c.borderTopRightRadius, c.borderBottomRightRadius];
    });
    assert.deepEqual(corners, ['0px', '0px', '0px', '16px', '16px']);
    assert(overlay.x + overlay.width > before.x);
    assert.equal(await page.evaluate(() => getComputedStyle(document.documentElement).overflowY), 'hidden');
    assert(await close.evaluate(button => button === document.activeElement));
    await page.keyboard.press('Tab');
    assert(await outline.locator('[aria-current="step"]').evaluate(link => link === document.activeElement));
    assert.equal(await outline.locator('[aria-current="step"]').textContent(), '1. イントロダクション');
    await page.keyboard.press('Escape');
    assert(await drawer.isHidden());
    assert(await toggle.evaluate(button => button === document.activeElement));

    await toggle.click();
    const locked = outline.locator('#step-nav a[aria-disabled="true"]');
    assert.equal(await locked.count(), 6);
    for (const link of await locked.all()) {
      assert(await link.isDisabled());
      assert.equal(await link.getAttribute('href'), null);
      await link.evaluate(el => el.click());
      assert(await portal.isVisible());
      assert(await drawer.isVisible());
    }
    // Click the real backdrop, not the reserved scrollbar gutter at the viewport edge.
    const backdropPoint = await drawer.evaluate(el => {
      const bounds = el.getBoundingClientRect();
      const right = document.documentElement.clientWidth;
      return {x: (bounds.right + right) / 2, y: bounds.top + bounds.height / 2, available: right - bounds.right};
    });
    assert(backdropPoint.available > 0, '目次の外側に背景が見えている');
    await page.mouse.click(backdropPoint.x, backdropPoint.y);
    await drawer.waitFor({state: 'hidden'});

    await toggle.click();
    await outline.locator('#step-nav-suitor').press('Enter');
    await page.waitForFunction(() => location.hash === '#/suitor' && document.activeElement?.id === 'suitor-heading');
    assert(await drawer.isHidden());
    assert.equal(await page.locator('.ws40-toolbar').innerText().then(text => text.replace(/☰\s*/u, '').trim()), '目次');
    assert.match(await page.locator('#suitor-heading').innerText(), /求婚者/u);
    assert.equal(await drawer.locator('[aria-current="step"]').getAttribute('id'), 'step-nav-suitor');
    await page.getByTestId('suitor-option-ryoshi').check();
    await drawer.locator('#step-nav-suitor[data-done="true"]').waitFor({state: 'attached'});
    await toggle.click();
    const face = outline.locator('#step-suitors [data-suitor-id="ryoshi"] button');
    assert(await face.isVisible());
    await close.click();
    assert(await drawer.isHidden());
    assert(await page.getByTestId('suitor-option-ryoshi').isChecked());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
});

test('③ Bに選んだ求婚者の元の断られた絵を表示し、別の絵を取り込んでも変えない', async (t) => {
  const {context, page} = await newPage({editor: 'real'});
  t.after(() => context.close());
  await open(page, '#/suitor');
  await page.getByTestId('suitor-option-ryoshi').check();
  await next(page, 'suitor');
  const original = page.locator('#draw-rejected-source');
  assert(await original.isHidden(), 'A. 基本には表示しない');
  assert.equal(await original.getAttribute('src'), null);
  await page.locator('#draw-mode-advanced').click();
  await original.waitFor();
  await original.evaluate((image: HTMLImageElement) => image.decode());
  const ryoshi = await original.getAttribute('src');
  assert.match(ryoshi!, /\/ryoshi-rejected\.svg$/u);
  assert(await page.getByText('オリジナルの「断られたときのポーズ」', {exact: true}).isVisible());
  assert.notEqual(ryoshi, await page.locator('#draw-source').getAttribute('src'));
  await chooseOutlineStep(page, '#step-nav a[href="#/import"]');
  await page.locator('#rejected-file').setInputFiles({name: 'rejected.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.locator('#rejected-preview').waitFor();
  await chooseOutlineStep(page, '#step-nav a[href="#/draw"]');
  assert.equal(await original.getAttribute('src'), ryoshi);
  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  assert(await original.isVisible());
  assert.equal(await original.getAttribute('src'), ryoshi);
  await chooseOutlineStep(page, '#step-nav a[href="#/suitor"]');
  await page.getByTestId('suitor-option-sato').check();
  await next(page, 'suitor');
  assert(await original.isHidden(), '新しい人物はAから始まり、前の人物のBを引き継がない');
  await page.locator('#draw-mode-advanced').click();
  await original.waitFor();
  await original.evaluate((image: HTMLImageElement) => image.decode());
  assert.match((await original.getAttribute('src'))!, /\/sato-rejected\.svg$/u);
});

async function checkSelectedFace(page: Page, id: string) {
  const face = page.locator('#step-suitors [data-selected="true"]');
  assert.equal(await face.count(), 1);
  assert.equal(await face.getAttribute('data-suitor-id'), id);
  assert.equal(await face.getAttribute('aria-current'), 'true');
  assert.equal(await face.evaluate(el => getComputedStyle(el).borderTopColor), 'rgb(174, 41, 30)');
  assert.match((await face.locator('img').getAttribute('alt'))!, /選択中/u);
}

test('顔アイコンで今のステップを保ち、人物ごとのコース、入力、絵、進め方を復元する', async t => {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  const switchTo = async (step: string, id: string) => {
    const face = page.locator('#step-suitors [data-suitor-id="' + id + '"]');
    await page.locator('#step-nav-toggle').click();
    await face.locator('button').click();
    await face.locator('button[aria-pressed="true"]').waitFor({state: 'attached'});
    await page.locator('#step-nav-panel').waitFor({state: 'hidden'});
    await checkSelectedFace(page, id);
    assert.equal(new URL(page.url()).hash, '#/' + step);
    assert(await page.locator('#step-' + step).isVisible());
    assert.equal(await page.locator('#step-nav [aria-current="step"]').getAttribute('id'), 'step-nav-' + step);
  };
  await open(page, '#/suitor');
  await switchTo('suitor', 'sato');
  assert(await page.getByTestId('suitor-option-sato').isChecked());
  await next(page, 'suitor');
  await page.click('#draw-mode-advanced');
  const source = await page.locator('#draw-source').getAttribute('src');
  await switchTo('draw', 'ryoshi');
  assert.notEqual(await page.locator('#draw-source').getAttribute('src'), source);
  assert.equal(await page.locator('#draw-mode-basic').getAttribute('aria-selected'), 'true');
  await page.click('#stick-export');
  await page.fill('#description', '両手を大きく広げる');
  await switchTo('copilot', 'sato');
  assert.equal(await page.innerText('#step-copilot .ws40-required a[href="#/draw"]'), '3. 棒人間を描く');
  assert(await page.locator('#generate-next').isHidden());
  assert.equal(await page.locator('#step-nav-copilot').getAttribute('href'), null);
  await switchTo('copilot', 'ryoshi');
  assert.equal(await page.inputValue('#description'), '両手を大きく広げる');
  await chooseOutlineStep(page, '#step-nav-train');
  const url = 'https://teachablemachine.withgoogle.com/models/Ryoshi/';
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.fill('#model-url', url);
  await switchTo('train', 'sato');
  assert.equal(await page.inputValue('#model-url'), '');
  await switchTo('train', 'ryoshi');
  assert.equal(await page.inputValue('#model-url'), url);
  await chooseOutlineStep(page, '#step-nav-import');
  await page.setInputFiles('#generated-file', {name: 'test.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.click('#kime-confirm');
  await page.waitForSelector('#import-next:enabled');
  await switchTo('import', 'sato');
  assert(await page.locator('#adjust-panel').isHidden());
  assert(await page.locator('#advanced-options-heading').isVisible());
  assert.equal(await page.innerText('#advanced-options-heading'), '断られたときのポーズ（rejected）の絵を取り込む');
  assert.equal(await page.innerText('#import-file-heading'), '決めポーズ（kime）の絵を取り込む');
  await switchTo('import', 'ryoshi');
  await page.waitForSelector('#adjust-panel:visible');
  assert(await page.locator('#advanced-options-heading').isHidden());
  await page.click('#import-next');
  await page.check('#model-skip');
  await switchTo('tm', 'sato');
  assert(await page.locator('#tm-continue').isDisabled());
  await switchTo('tm', 'ryoshi');
  assert(await page.isChecked('#model-skip'));
  await page.click('#tm-continue');
  await page.waitForSelector('#build-summary');
  await switchTo('build', 'sato');
  assert(await page.locator('#step-build .ws40-required a[href="#/import"]').isVisible());
  assert(await page.locator('#download-sb3').isHidden());
  await page.reload();
  await page.waitForSelector('#step-build .ws40-required');
  assert.equal(await page.innerText('#step-build .ws40-required a'), '6. AI絵を取り込む');
  await switchTo('build', 'ryoshi');
  assert(await page.locator('#download-sb3').isEnabled());
  assert.match(await page.innerText('#build-summary'), /漁師/u);
  await page.setViewportSize({width: 390, height: 850});
  await page.locator('#step-nav-toggle').click();
  await page.locator('#step-suitors [data-suitor-id="sato"] button').press('Enter');
  await page.waitForSelector('#step-build .ws40-required');
  assert.equal(await page.locator('#step-nav-toggle').getAttribute('aria-expanded'), 'false');
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'build-heading');
  assert.deepEqual(errors, []);
});

test('複数人：②の完了表示は本人だけ、⑦から2人目へ、B・A別の画像とモデルを実SB3に保存する', {timeout: 120000}, async t => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real', editor: 'real'});
  t.after(() => context.close());
  const advanced = 'https://teachablemachine.withgoogle.com/models/RyoshiThree/';
  const basic = 'https://teachablemachine.withgoogle.com/models/SatoTwo/';
  const third = 'https://teachablemachine.withgoogle.com/models/UtaTwo/';
  for (const [url, labels] of [[advanced, ['Class 1', 'Class 2', 'Class 3']], [basic, ['Class 1', 'Class 2']], [third, ['Class 1', 'Class 2']]] as const) {
    await context.route(url + '**', route => {
      if (route.request().url().endsWith('metadata.json')) return route.fulfill({json: {...modelMetadata, labels}});
      if (route.request().url().endsWith('model.json')) return route.fulfill({json: modelJson});
      return route.fulfill({body: modelWeights});
    });
  }
  const step = async (id: string) => {
    await chooseOutlineStep(page, '#step-nav a[href="#/' + id + '"]');
    await page.locator('#step-' + id + ':not([hidden])').waitFor();
  };
  const face = (id: string) => page.locator('[data-suitor-id="' + id + '"]');
  const choose = async (id: string) => {
    await page.getByTestId('suitor-option-' + id).check();
    await face(id).and(page.locator('[data-selected="true"]')).waitFor({state: 'attached'});
    await page.locator('#step-suitor [data-next][aria-disabled="false"]').waitFor();
  };
  const image = async (color: string) => Buffer.from(await page.evaluate(fill => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 50;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(2, 4, 33, 38);
    return canvas.toDataURL().split(',')[1];
  }, color), 'base64');
  const upload = async (id: string, color: string) =>
    page.locator(id).setInputFiles({name: 'pose.png', mimeType: 'image/png', buffer: await image(color)});
  const finish = async (model: string, color: string, rejected = false) => {
    await step('train');
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.fill('#model-url', model);
    await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
    await page.click('#model-verify');
    await page.getByTestId('model-url-ok').waitFor();
    await step('import');
    await upload('#generated-file', color);
    await page.locator('#adjust-panel').waitFor({state: 'visible'});
    if (rejected) {
      await upload('#rejected-file', 'purple');
      await page.locator('#rejected-preview').waitFor({state: 'visible'});
    }
    await page.click('#kime-confirm');
    await page.click('#import-next');
    await page.locator('#step-tm:not([hidden])').waitFor();
    await page.locator('#model-recognize').check();
  };

  await open(page, '#/suitor');
  assert.equal(await page.locator('#step-suitors li').count(), 8);
  await choose('ryoshi');
  await step('tm');
  assert(await page.locator('#model-recognize').isDisabled());
  assert.equal(await page.locator('#tm-recognize-description').textContent(), '⑥で絵を登録すると使えます。');
  assert(await page.getByRole('radio', {name: 'クリックで進める', exact: true}).isEnabled());
  assert.equal(await page.locator('#tm-click-description').textContent(), 'カメラを使わず、クリックか Enter キーで進めます。');
  await step('draw');
  await page.click('#draw-mode-advanced');
  await finish(advanced, 'orangered', true);
  await page.click('#tm-add-suitor');
  await page.locator('#step-suitor:not([hidden])').waitFor();
  assert.equal(await face('ryoshi').getAttribute('data-done'), 'true');
  assert.match(await page.getByTestId('suitor-option-ryoshi').locator('..').innerText(), /✅/u);
  assert.equal(await page.locator('#step-nav a[href="#/import"]').getAttribute('data-done'), 'true');

  await choose('sato');
  assert.equal(await face('sato').getAttribute('data-done'), 'false');
  assert.equal(await face('sato').locator('img').evaluate(image => getComputedStyle(image).filter), 'grayscale(1)');
  assert.equal(await page.locator('#step-nav a[href="#/import"]').getAttribute('data-done'), null);
  await step('tm');
  assert(await page.locator('#model-recognize').isDisabled(), '前に登録した人のモデルでは有効にならない');
  await finish(basic, 'royalblue');
  await page.click('#tm-add-suitor');
  await page.locator('#step-suitor:not([hidden])').waitFor();
  await choose('utabito');
  await finish(third, 'darkgreen');
  await page.click('#tm-continue');
  await page.locator('#step-build:not([hidden])').waitFor();
  await page.reload();
  await page.locator('html[data-ready="true"]').waitFor();
  await checkSelectedFace(page, 'utabito');
  assert.equal(await face('utabito').locator('img').evaluate(image => getComputedStyle(image).filter), 'none');
  const [sb3] = await Promise.all([page.waitForEvent('download', {timeout: 70000}), page.click('#download-sb3')]);
  const {text, project} = readProject((await readFile(await sb3.path())).toString('base64'));
  assert([advanced, basic, third].every(url => text.includes(url)), '同じSB3に異なるモデルが入る');
  assert(runtimeAsset(project, 'utabito-kime')?.data, '2人目の基本コースの絵も入る');
  assert.notEqual(runtimeAsset(project, 'ryoshi-kime')?.data, runtimeAsset(project, 'sato-kime')?.data, '別の絵を保つ');
  assert(runtimeAsset(project, 'ryoshi-kime')?.data && runtimeAsset(project, 'sato-kime')?.data);
  assert(runtimeAsset(project, 'ryoshi-rejected')?.data, 'Bだけ断られた絵が入る');
  assert.equal(runtimeAsset(project, 'sato-rejected'), undefined);

  await page.getByRole('button', {name: '②に戻って別の求婚者を選ぶ', exact: true}).click();
  await page.locator('#step-suitor:not([hidden])').waitFor();
  await choose('ryoshi');
  await step('train');
  assert.equal(await page.inputValue('#model-url'), advanced);
  assert.equal(await page.locator('#train-mode-advanced').getAttribute('aria-selected'), 'true');
  await step('suitor');
  await choose('hataori');
  await step('draw');
  await page.click('#draw-mode-advanced');
  await step('train');
  await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
  await page.fill('#model-url', 'この途中入力は保存する');
  await step('suitor');
  await choose('ryoshi');
  await page.reload();
  await page.locator('html[data-ready="true"]').waitFor();
  await choose('hataori');
  assert.equal(await face('hataori').getAttribute('data-done'), 'false', '途中の参加者はカラーにならない');
  assert.equal(await page.locator('#step-nav a[href="#/train"]').getAttribute('data-done'), null);
  await step('train');
  assert.equal(await page.inputValue('#model-url'), 'この途中入力は保存する');
  assert.equal(await page.locator('#train-mode-advanced').getAttribute('aria-selected'), 'true');
  assert.deepEqual(errors, []);
});

test('⑤：確定した本人の棒人間をカメラ撮影の順に縦に並べる', async t => {
  const {context, page, errors} = await newPage({editor: 'none'});
  t.after(() => context.close());
  const poses = page.getByRole('list', {name: '撮影するポーズの見本'});
  const stand = poses.getByRole('img', {name: '両腕を体の横に下ろしてまっすぐ立つ棒人間'});
  const kime = page.locator('#train-kime-pose');
  const rejected = page.locator('#train-rejected-pose');
  const nav = async (id: string) => {
    await chooseOutlineStep(page, '#step-nav a[href="#/' + id + '"]');
    await page.locator('#step-' + id + ':not([hidden])').waitFor();
  };
  const choose = async (id: string) => {
    await page.getByTestId('suitor-option-' + id).check();
    await page.locator('[data-suitor-id="' + id + '"][data-selected="true"]').waitFor({state: 'attached'});
  };
  const upload = async (id: string) => {
    await page.locator(id).setInputFiles({
      name: 'pose.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png'),
    });
  };
  const assertColumn = async (images: number) => {
    await page.waitForFunction(count => {
      const list = document.querySelector('.ws40-training-poses')!;
      return [...list.querySelectorAll('img')].filter(img => img.getClientRects().length && img.naturalWidth > 0).length === count;
    }, images);
    const rects = await poses.getByRole('img').evaluateAll(nodes => nodes.map(node => {
      const box = node.getBoundingClientRect();
      return {left: box.left, top: box.top, bottom: box.bottom};
    }));
    assert.equal(rects.length, images);
    for (let i = 1; i < rects.length; i++) {
      assert.equal(rects[i].left, rects[0].left);
      assert(rects[i].top > rects[i - 1].bottom);
    }
  };

  await open(page, '#/suitor');
  await choose('ryoshi');
  await nav('draw');
  await upload('#stick-file');
  await page.locator('#stick-preview').waitFor();
  await nav('train');
  await stand.waitFor();
  await kime.waitFor();
  assert.equal(await kime.getAttribute('src'), await page.locator('#stick-preview').getAttribute('src'));
  assert(await rejected.isHidden());
  await assertColumn(2);

  await nav('draw');
  await page.click('#draw-mode-advanced');
  await upload('#stick-rejected-file');
  await page.locator('#stick-rejected-preview').waitFor();
  await nav('train');
  await rejected.waitFor();
  assert.equal(await rejected.getAttribute('src'), await page.locator('#stick-rejected-preview').getAttribute('src'));
  await assertColumn(3);

  await nav('suitor');
  await choose('sato');
  await nav('train');
  assert(await page.getByRole('link', {name: '③へ戻って決めポーズを決定する'}).isVisible());
  assert.equal(await kime.getAttribute('src'), null, '別の人物の確定PNGは表示しない');
  await assertColumn(1);
  assert.deepEqual(errors, []);
});

test('③〜⑥の「やめる」は本人だけ起点から⑥まで➖、絵とモデルは復元でき、元の絵で実SB3を保存できる', {timeout: 120000}, async t => {
  if (builderSkip) return t.skip(builderSkip);
  const {context, page, errors} = await newPage({backend: 'real'});
  t.after(() => context.close());
  const ids = ['ryoshi', 'sato', 'utabito', 'hataori'];
  const stepIds = ['draw', 'copilot', 'train', 'import'];
  const step = async (id: string) => {
    await chooseOutlineStep(page, '#step-nav a[href="#/' + id + '"]');
    await page.locator('#step-' + id + ':not([hidden])').waitFor();
  };
  const marks = () => page.locator('#step-nav a[data-skipped="true"]').evaluateAll(links => links.map(link => ({
    id: link.getAttribute('href')?.slice(2),
    mark: getComputedStyle(link, '::after').content,
    done: link.hasAttribute('data-done'),
    label: link.getAttribute('aria-description'),
  })));
  await open(page, '#/suitor');
  for (const [index, id] of ids.entries()) {
    await page.getByTestId('suitor-option-' + id).check();
    await page.locator('#step-suitors [data-suitor-id="' + id + '"][data-selected="true"]').waitFor({state: 'attached'});
    assert.deepEqual(await marks(), [], '別の人物の➖を引き継がない');
    let prior = '';
    if (index === 1) {
      await step('draw');
      await page.click('#stick-export');
      await page.locator('#step-copilot:not([hidden])').waitFor();
      prior = 'draw';
    } else {
      await step(stepIds[index]);
    }
    if (index === 2) {
      await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
      await page.fill('#model-url', MODEL);
      await page.locator('#legacy-model-url').evaluate((el: HTMLDetailsElement) => { el.open = true; });
      await page.click('#model-verify');
      await page.locator('#model-status[data-ok="true"]:has-text("確認できました")').waitFor();
      assert(await page.locator('#train-mode-advanced').isDisabled());
      assert(await page.locator('#train-mode-fallback').isEnabled());
    } else if (index === 3) {
      await page.getByTestId('kime-file-input').setInputFiles({name:'unused.png', mimeType:'image/png', buffer: await makeImage(page,'image/png')});
      await page.locator('#adjust-panel').waitFor({state:'visible'});
      await page.click('#kime-confirm');
      await page.click('#import-next');
      await page.locator('#step-tm:not([hidden])').waitFor();
      await step('import');
    }
    const section = page.locator('#step-' + stepIds[index]);
    await section.getByRole('tab', {name:'やめる', exact:true}).click();
    const expected = stepIds.slice(index);
    const skipped = await marks();
    assert.deepEqual(skipped.map(item => item.id), expected);
    assert(skipped.every(item => item.mark.includes('➖') && !item.done && item.label === '省略'));
    if (prior) assert.equal(await page.locator('#step-nav a[href="#/' + prior + '"]').getAttribute('data-done'), 'true', '前の完了✅は残す');

    if (index === 0) await page.click('#draw-skip-next');
    if (index === 1) { await next(page, 'copilot'); await next(page, 'train'); }
    if (index === 2) {
      assert.equal(await page.locator('#train-panel-fallback').innerText(), '「やめる」を選ぶと⑥の絵の取り込みも省略し、元の絵とクリックで進めます。作った絵を使う場合は、③で選んだコースのタブに戻ってください。');
      assert(await page.locator('#model-url').isHidden());
      await next(page, 'train');
    }
    if (index > 0) {
      await page.locator('#import-prepared-note').waitFor();
      await page.click('#prepared-import-next');
    }
    await page.locator('#step-tm:not([hidden])').waitFor();
    assert(await page.locator('#tm-choices').isHidden());
    assert(await page.locator('#model-recognize').isDisabled());
    const final = index === ids.length - 1;
    await page.click(final ? '#tm-continue' : '#tm-add-suitor');
    await page.locator('#step-' + (final ? 'build' : 'suitor') + ':not([hidden])').waitFor();
  }

  const [download] = await Promise.all([page.waitForEvent('download', {timeout: 70000}), page.click('#download-sb3')]);
  const {text, project} = readProject((await readFile(await download.path())).toString('base64'));
  for (const id of ids) assert(runtimeAsset(project, id + '-kime')?.data, id + ' uses original art in the combined SB3');
  assert(!text.includes(MODEL), '省略済みのモデルは確認済みであっても含めない');
  await step('suitor');
  await page.getByTestId('suitor-option-utabito').check();
  await page.locator('#step-suitors [data-suitor-id="utabito"][data-selected="true"]').waitFor({state: 'attached'});
  await page.reload();
  await page.locator('html[data-ready="true"]').waitFor();
  assert.deepEqual((await marks()).map(item => item.id), ['train', 'import'], '途中の人物を選び直しても➖が復元される');
  await step('train');
  await page.locator('#train-mode-basic').click();
  assert.equal(await page.inputValue('#model-url'), MODEL, 'Aへ戻ると登録済みモデルがそのまま使える');
  assert.deepEqual(await marks(), []);
  await step('suitor');
  await page.getByTestId('suitor-option-hataori').check();
  await page.locator('#step-suitors [data-suitor-id="hataori"][data-selected="true"]').waitFor({state: 'attached'});
  await step('import');
  await page.locator('#import-mode-basic').click();
  assert.match(await page.locator('#import-registration-count').innerText(), /1 \/ 1/u, 'Aへ戻ると元の取り込み済み画像が復元される');
  assert.deepEqual(errors, []);
});

test('⑤で撮影だけ省き、同じファイルを別の人物でも選び直せる', {timeout: 30000}, async t => {
  const {context, page, errors} = await newPage();
  t.after(() => context.close());
  await open(page, '#/suitor');
  const file = path.join(projectRoot, 'site/favicon.png');
  for (const id of ['ryoshi', 'sato']) {
    await page.getByTestId('suitor-option-' + id).check();
    await page.locator('#step-suitor [data-next][aria-disabled="false"]').waitFor();
    await checkSelectedFace(page, id);
    await next(page, 'suitor');
    await checkSelectedFace(page, id);
    const advanced = id === 'sato';
    if (advanced) {
      await page.click('#draw-mode-advanced');
      await page.frameLocator('[data-testid="stick-rejected-frame"]').locator('#confirm').click();
    }
    await page.click('#stick-export');
    await page.waitForSelector('#step-copilot:visible');
    await checkSelectedFace(page, id);
    await next(page, 'copilot');
    await checkSelectedFace(page, id);
    assert.match(await page.innerText('#step-train'), /ポーズ撮影せずに、作った絵を使う人へ/u);
    const course = advanced ? 'B. 発展' : 'A. 基本';
    assert.equal(await page.innerText('#step-train [aria-selected=true]'), course);
    await page.getByRole('link', {name: '次へ', exact: true}).click();
    await page.waitForSelector('#step-import:visible');
    await checkSelectedFace(page, id);
    assert.equal(await page.innerText('#step-import [aria-selected=true]'), course);
    assert.equal(await page.locator('#import-person-name').innerText(), advanced ? '里の若者' : '入江の漁師');
    assert.match(await page.locator('#import-stand').getAttribute('src') ?? '', new RegExp(id + '-stand\\.svg$'));
    await page.setInputFiles('#generated-file', file);
    assert.equal(await page.inputValue('#generated-file'), '');
    await page.waitForSelector('#kime-confirm:enabled');
    if (advanced) {
      assert.match(await page.innerText('#import-next-hint'), /決めポーズの絵を登録/u);
      await page.getByRole('button', {name: '決めポーズの絵を登録'}).click();
      await page.waitForSelector('#import-registration-count:has-text("1 / 2")');
      await page.setInputFiles('#rejected-file', file);
      await page.waitForSelector('#import-registration-count:has-text("2 / 2")');
    }
    if (!advanced) await page.click('#kime-confirm');
    await page.click('#import-next');
    await page.waitForSelector('#step-tm:visible');
    await checkSelectedFace(page, id);
    await useClickMode(page);
    await checkSelectedFace(page, id);
    const summary = await page.innerText('#build-summary');
    assert.equal(summary.match(/取り込み済み/gu)?.length, advanced ? 2 : 1);
    assert.match(summary, /なし（ポーズ認識はしない）/u);
    assert.match(await page.locator('#step-suitors [data-suitor-id="' + id + '"] img').getAttribute('alt'), /クリックで進める/u);
    assert.equal(await page.evaluate(() => (window as any).__streams.length), 0);
    if (!advanced) {
      await page.click('#build-add-suitor');
    } else {
      const survey = page.locator('#step-build > :last-child').getByRole('link', {
        name: '体験授業のアンケート（12/22まで）', exact: true,
      });
      const url = 'https://forms.cloud.microsoft/r/3K8MpTCBDZ?origin=lprLink';
      assert.equal(await survey.getAttribute('href'), url);
      const [tab] = await Promise.all([context.waitForEvent('page'), survey.click()]);
      await tab.waitForURL(url);
      assert.equal(await tab.evaluate(() => window.opener), null);
      assert(await page.locator('#step-build').isVisible());
      await tab.close();
    }
  }
  assert.deepEqual(errors, []);
});
