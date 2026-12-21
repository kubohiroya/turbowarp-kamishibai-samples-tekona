// Test the built site, including the worker, the packaged player and the saved SB3.
// Run pnpm build first, or point WS40_BASE_URL at an already staged portal.
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {access, readFile} from 'node:fs/promises';
import type {Server} from 'node:http';
import path from 'node:path';
import {after, before, test} from 'node:test';

import {strFromU8, unzipSync} from 'fflate';
import {chromium, type Page} from 'playwright';
import {ws40PoseSections} from 'turbowarp-kamishibai-samples-tekona/ws40';
import {parse} from 'yaml';

import {makeImage, modelJson, modelMetadata, modelWeights, next, servePortal} from './ws40-e2e-helpers.ts';

type Suitor = {id: string; selectable: boolean; sprite: string; displayName: string; model: string; kimeAsset: string; sceneIds: string[]};
const config = JSON.parse(await readFile(new URL('../packages/turbowarp-kamishibai-samples-tekona/stories/tekona/ws40/suitors.json', import.meta.url), 'utf8'));
const suitors: Suitor[] = config.suitors.filter((s: Suitor) => s.selectable);
const model = 'https://teachablemachine.withgoogle.com/models/ws40-e2e/';
const defaultNamedModelMetadata = {...modelMetadata, labels: ['Class 1', 'Class 2']};
let base = process.env.WS40_BASE_URL;
let server: Server | undefined;
const {playback} = JSON.parse(await readFile(new URL('../runtime-assets.json', import.meta.url), 'utf8'));
const assets = await recognitionAssets();

before(async () => {
  assert.equal(suitors.length, 8);
  if (!base) {
    const root = path.resolve(import.meta.dirname, '../dist/pages');
    await access(path.join(root, 'ws40/build/materials.json')).catch(() => {
      throw new Error('作品の材料がありません。公開版Appの同梱と pnpm build を確認するか、WS40_BASE_URL を指定してください。');
    });
    const portal = await servePortal(root);
    server = portal.server;
    base = portal.origin + '/ws40/';
  }
});

after(async () => {
  server?.close();
});

async function prepareWork(page: Page, suitor: Suitor) {
  await page.goto(new URL('#/suitor', base).href);
  await page.waitForSelector('html[data-ready="true"]');
  await page.getByTestId('suitor-option-' + suitor.id).check();
  await next(page, 'suitor');
  await page.getByTestId('suitor-source-image').evaluate((node: HTMLImageElement) => node.decode());
  await page.getByTestId('stick-figure-frame').contentFrame().locator('#copy').waitFor();
  await page.getByRole('button', {name: '次へ'}).click();
  await page.locator('#step-copilot:not([hidden])').waitFor();
  await next(page, 'copilot');
  await page.getByText('以前の教材で作ったモデルURLを使う', {exact: true}).click();
  await page.getByTestId('model-url-input').fill(model);
  await page.getByTestId('model-url-verify').click();
  await page.getByTestId('model-url-ok').waitFor();
  assert.match(await page.locator('#model-status').innerText(), /1番目：気をつけ、2番目：決めポーズ/u);
  await next(page, 'train');
  const image = await makeImage(page, 'image/png');
  const start = performance.now();
  await page.getByTestId('kime-file-input').setInputFiles({name: 'kime.png', mimeType: 'image/png', buffer: image});
  await page.waitForSelector('#adjust-panel[data-source-type="image/png"]');
  await page.check('[data-adjust="chromaKey"]');
  await page.getByTestId('kime-confirm').click();
  await page.click('#import-next');
  await page.locator('#step-tm:not([hidden])').waitFor();
  await page.locator('#model-recognize').check();
  await page.click('#tm-continue');
  await page.locator('#step-build:not([hidden])').waitFor();
  const registrationMs = Math.round(performance.now() - start);

  await page.reload();
  await page.waitForSelector('html[data-ready="true"]');
  await page.waitForSelector('#step-build:not([hidden])');
  const summary = await page.locator('#build-summary').innerText();
  assert(summary.includes(suitor.displayName) && summary.includes('取り込み済み') && summary.includes(model), summary);
  return registrationMs;
}

async function play(page: Page, suitor: Suitor, mode: 'scene' | 'full') {
  const start = performance.now();
  await page.getByTestId('play-' + mode).click();
  await page.waitForSelector('#player[data-state="playing"], #build-error:not([hidden])', {timeout: 120_000});
  assert(await page.getByTestId('build-error').isHidden(), await page.locator('#build-error-text').innerText());
  const status = await page.locator('#build-status').innerText();
  const seconds = /できました（(\d+\.\d)秒）/u.exec(status);
  assert(seconds && !status.includes('認識はしない'), status);
  const frame = page.getByTestId('player-frame').contentFrame();
  const launch = frame.locator('[data-dsl4-title-action=start]');
  await launch.waitFor();
  const totalMs = Math.round(performance.now() - start);
  await launch.click();
  const expectedScene = mode === 'scene' ? suitor.sceneIds[0]! : 'avant';
  await page.waitForFunction((scene) => {
    const view = document.querySelector<HTMLIFrameElement>('[data-testid="player-frame"]')!.contentWindow as any;
    const primitives = view.Scratch.vm.runtime._primitives;
    return primitives.kubohiroyakamishibai4_kubohiroyakamishibairuntime4__currentSceneIdReporter({}, {}) === scene;
  }, expectedScene);
  const buildMs = Math.round(Number(seconds[1]) * 1000);
  const vmState = await frame.locator('body').evaluate((_, sprite) => {
    const {vm} = (window as any).Scratch;
    return {
      runtimeLoaded: vm.extensionManager.isExtensionLoaded('kubohiroyakamishibai4'),
      costumes: vm.runtime.targets.find((target: any) => target.isOriginal && target.sprite.name === sprite)
        ?.getCostumes().map((costume: any) => costume.name),
    };
  }, suitor.sprite);
  assert.deepEqual(vmState, {runtimeLoaded: true, costumes: ['stand', 'kime', 'rejected']});
  return {buildMs, totalMs};
}

async function checkCameraRelease(page: Page, action: 'stop' | 'leave' | 'hide') {
  const track = await page.evaluateHandle(async () => {
    const frame = document.querySelector<HTMLIFrameElement>('[data-testid="player-frame"]')!;
    const stream = await frame.contentWindow!.navigator.mediaDevices.getUserMedia({video: true});
    return stream.getVideoTracks()[0]!;
  });
  assert.equal(await track.evaluate((t) => t.readyState), 'live');
  assert(await page.evaluate(() => (window as any).__ws40.activeMediaCount() > 0));
  if (action === 'hide') {
    // Headless tabs need not become hidden when a second page opens.
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', {configurable: true, value: 'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));
      Reflect.deleteProperty(document, 'visibilityState');
    });
  } else if (action === 'leave') {
    await page.click('#step-build a[href="#/tm"]');
    await page.waitForSelector('#step-tm:not([hidden])');
  } else {
    await page.getByTestId('play-stop').click();
  }
  assert.equal(await track.evaluate((t) => t.readyState), 'ended');
  assert.equal(await page.evaluate(() => (window as any).__ws40.activeMediaCount()), 0);
  if (action === 'hide') await page.getByTestId('play-stop').click();
  assert.equal(await page.getByTestId('player-frame').count(), 0);
}

async function checkDownload(page: Page, suitor: Suitor) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-sb3').click()]);
  assert.equal(download.suggestedFilename(), 'tekona-' + suitor.id + '.sb3');
  const file = await download.path();
  const entries = unzipSync(await readFile(file), {filter: ({name}) => name === 'project.json'});
  const project = JSON.parse(strFromU8(entries['project.json']!));
  assert.equal(project.extensionURLs?.kubohiroyakamishibai4, undefined);
  assert.deepEqual(project.turboWarpPlus.extensions, [{
    id: 'kubohiroyakamishibai4', execution: 'unsandboxed', sha256: playback.sha256,
    source: {type: 'remote-cacheable', url: playback.url}
  }]);
  const runtime = project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4;
  const story = parse(runtime.source.text);
  assert.equal(story.assets[suitor.model].source.url, model);
  assert.deepEqual(story.assets[suitor.model].classOrder, ['stand', 'kime']);
  const sections = ws40PoseSections(story);
  assert.equal(sections.length, 2 * suitors.length);
  assert.deepEqual(sections.filter((s) => s.guard.condition).map((s) => [s.actor, s.poses]), [[suitor.sprite, ['kime']]]);
  const images = runtime.assets.files.filter(({assetId}: {assetId: string}) => suitors.some((other) => other.kimeAsset === assetId));
  assert.deepEqual(images.map(({assetId}: {assetId: string}) => assetId), [suitor.kimeAsset]);
  const saved = await page.evaluate(async () => {
    const {store} = await import(new URL('./js/store.js', location.href).href);
    const png: Blob = await store.get('kimePng');
    const bitmap = await createImageBitmap(png);
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1]!);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(png);
    });
    return {data, width: bitmap.width, height: bitmap.height};
  });
  assert.equal(images[0].data, saved.data);

  // Reopen the actual downloaded bytes with a fresh player after discarding the build cache.
  await page.getByTestId('play-stop').click();
  // A reload can retain the old renderer and its WebGL/VM allocations.
  // Close it before opening the downloaded SB3 in a new tab of the same context.
  const url = page.url();
  const context = page.context();
  await page.close();
  page = await context.newPage();
  await page.goto(url);
  await page.waitForSelector('html[data-ready="true"]');
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.id = 'reopen';
    document.body.append(input);
  });
  await page.setInputFiles('#reopen', file);
  const reopened = await page.evaluate(async () => {
    const {playSb3} = await import(new URL('./js/sb3-adapter.js', location.href).href);
    const container = document.querySelector<HTMLElement>('#player')!;
    const bytes = await document.querySelector<HTMLInputElement>('#reopen')!.files![0]!.arrayBuffer();
    const player = await playSb3({container, sb3: new Uint8Array(bytes), mode: 'full'});
    const vm = (container.querySelector('iframe')!.contentWindow as any).Scratch.vm;
    const playing = container.dataset.state === 'playing' && vm.extensionManager.isExtensionLoaded('kubohiroyakamishibai4');
    player.stop();
    return playing;
  });
  assert.equal(reopened, true);
  assert.deepEqual([saved.width, saved.height], [config.kimeImage.width, config.kimeImage.height]);
}

for (const [index, suitor] of suitors.entries()) {
  test('E02/E05–10 ' + suitor.id + ' の画像と2クラスのモデルを復元し、SB3生成と試演を開始する', {timeout: 240_000}, async (t) => {
    // Isolate each real player/pose run so one renderer crash or retained GPU
    // allocation cannot poison the following suitor's verification.
    const browser = await chromium.launch({executablePath: process.env.WS40_TEST_CHROMIUM || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
    t.after(() => browser.close());
    const context = await browser.newContext({locale: 'ja-JP', permissions: ['camera'], acceptDownloads: true, serviceWorkers: 'block'});
    context.setDefaultTimeout(30_000);
    const errors: string[] = [];
    const unexpected: string[] = [];
    const portal = new URL('./', base).href;
    const trainer = new URL('/teachable-machine-training/pose.html', base);
    await context.route('**/*', (route) => {
      const request = route.request();
      const url = request.url();
      if (['GET', 'HEAD'].includes(request.method())) {
        const asset = assets.get(url.split('?')[0]!);
        if (asset) return route.fulfill({...asset, headers: {'access-control-allow-origin': '*', 'cross-origin-resource-policy': 'cross-origin'}});
        if (url.startsWith(portal)) return route.continue();
        const candidate = new URL(url);
        if (candidate.origin === trainer.origin && candidate.pathname === trainer.pathname) {
          if (request.method() === 'HEAD' && !candidate.search) return route.fulfill({status: 200});
          if (request.method() === 'GET' &&
              candidate.searchParams.get('session') === 'ws40-' + suitor.id + '-2' &&
              candidate.searchParams.get('profile') === 'kyozai' &&
              candidate.searchParams.get('classes') === 'stand,kime') {
            return route.fulfill({contentType: 'text/html', body: '<!doctype html><script>window.poseModelStore = {save() {}, exportSessions() {}};</script>'});
          }
        }
        if (url === model + 'model.json') return route.fulfill({json: modelJson});
        if (url === model + 'weights.bin') return route.fulfill({body: modelWeights});
        if (url === model + 'metadata.json') return route.fulfill({json: defaultNamedModelMetadata});
      }
      unexpected.push(request.method() + ' ' + url);
      return route.abort();
    });
    const page = await context.newPage();
    context.on('weberror', (e) => errors.push(e.error().message));
    const registrationMs = await prepareWork(page, suitor);
    const scene = await play(page, suitor, 'scene');
    t.diagnostic(JSON.stringify({registrationMs, scene}));
    if (index === 0) {
      let phase;
      for (let i = 0; i < 60; i++) {
        phase = await page.getByTestId('player-frame').contentFrame().locator('body').evaluate(() => {
          const primitives = (window as any).Scratch.vm.runtime._primitives;
          const read = (name: string) => primitives['kubohiroyakamishibai4_kubohiroyakamishibairuntime4__' + name]({}, {});
          return {pose: read('posePhaseReporter'), name: read('poseNameReporter'), error: read('lastErrorReporter')};
        });
        if (phase.pose === 'completed' || phase.error) break;
        await page.keyboard.press('Enter');
        await page.waitForTimeout(400);
      }
      assert(phase);
      assert.equal(phase.pose, 'completed', JSON.stringify({phase, unexpected}));
      assert.equal(phase.name, 'kime');
    }
    await checkCameraRelease(page, (['stop', 'hide', 'leave'] as const)[index % 3]!);
    if (index === 0) {
      const full = await play(page, suitor, 'full');
      t.diagnostic(JSON.stringify({full}));
      await checkDownload(page, suitor);
    }
    assert.deepEqual(errors, []);
    assert.deepEqual(unexpected, []);
  });
}

async function recognitionAssets() {
  const site = 'https://kubohiroya.github.io/turbowarp-kamishibai-app/';
  const metadata = new URL(import.meta.resolve('@kubohiroya/turbowarp-teachable-machine/package.json'));
  const {version} = JSON.parse(await readFile(metadata, 'utf8'));
  const files = new Map<string, {body: Buffer; contentType: string}>();
  const runtime = await readFile(new URL('../site/ws40/vendor/kamishibai-app-browser/dsl4-narrative-playback-runtime-extension.js', import.meta.url));
  assert.equal(createHash('sha256').update(runtime).digest('hex'), playback.sha256);
  files.set(playback.url, {body: runtime, contentType: 'text/javascript'});
  // The public shell uses the App favicon. Stub only this known cosmetic request
  // so the test still fails on any unexpected external resource.
  files.set(site + 'favicon.png', {body: await readFile(new URL('../site/favicon.png', import.meta.url)), contentType: 'image/png'});
  for (const file of ['runtime.js', 'backend-webgpu.js', 'backend-wasm.js',
    'wasm/tfjs-backend-wasm.wasm', 'wasm/tfjs-backend-wasm-simd.wasm', 'wasm/tfjs-backend-wasm-threaded-simd.wasm',
    'wasm/tfjs-backend-wasm-threaded-simd.worker.js']) {
    const body = await readFile(new URL('dist/' + file, metadata));
    files.set(site + 'teachable-machine/' + version + '/' + file, {body, contentType: file.endsWith('.js') ? 'text/javascript' : 'application/wasm'});
  }
  for (const name of ['model-stride16.json', 'group1-shard1of2.bin', 'group1-shard2of2.bin']) {
    const body = await readFile(new URL(import.meta.resolve('@kubohiroya/turbowarp-teachable-machine/posenet-assets/' + name)));
    const hash = createHash('sha256').update(body).digest('hex');
    files.set(site + 'posenet/sha256-' + hash, {body, contentType: name.endsWith('.json') ? 'application/json' : 'application/octet-stream'});
  }
  return files;
}
