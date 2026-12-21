import {hasOrderedClasses, orderedClassGuide, verifyOrderedPoseModel} from '../site/ws40/js/model-order.js';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, readdir, rm, stat} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {ALLOWED_MODEL_HOSTS, REQUIRED_MODEL_CLASSES, STICK_FIGURE_DRAW_URL, STICK_FIGURE_STORAGE_KEY, WORKSHOP_ID} from '../site/ws40/js/config.js';
import {buildCopilotPrompt} from '../site/ws40/js/copilot.js';
import {detectImageFormat, validateImageFile} from '@kubohiroya/turbowarp-kamishibai-ws/image-format.js';
import {hasGreenBackground} from '../site/ws40/js/green-background.js';
import {applyChromaKey, computeImageLayout} from '@kubohiroya/turbowarp-kamishibai-ws/image-layout.js';
import {ModelUrlError, normalizeModelUrl, validateModelMetadata, verifyTeachableMachineModel} from '@kubohiroya/turbowarp-kamishibai-ws/model-url.js';
import {validateBuildRequest} from '../site/ws40/js/sb3-adapter.js';
import {DEFAULT_ADJUST, checkStepRequirements, defaultState, normalizeState, stepFromHash} from '../site/ws40/js/state.js';
import {ERROR_MESSAGES, buildEmbedUrl, describeChildError, isStickState, parseChildMessage} from '@kubohiroya/turbowarp-kamishibai-ws/stick-figure-bridge.js';
import {loadSuitors, parseSuitors} from '../site/ws40/js/suitors.js';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {readWorkshopZip, writeWorkshopZip} from '../site/ws40/js/workshop-zip.js';
import {stageWs40Handouts} from './ws40-handouts.ts';
import {stageWs40Portal} from './ws40-portal.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.join(projectRoot, 'packages/turbowarp-kamishibai-samples-tekona');
const fixture = JSON.parse(await readFile(path.join(packageRoot, 'stories/tekona/ws40/suitors.json'), 'utf8'));

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
const JPEG = [0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1];
const WEBP = [...Buffer.from('RIFF'), 0x24, 0, 0, 0, ...Buffer.from('WEBPVP8 ')];

test('作業ZIPは画像・入力状態を往復し、改変・余分なファイル・他教材を拒否する', async () => {
  const ids = new Set(['ryoshi','sato']);
  const state = {...defaultState(), suitorId: 'ryoshi', step: 'import', description: '波の静かな海辺'};
  const image = new Blob([Uint8Array.from(PNG)], {type:'image/png'});
  const response = await writeWorkshopZip({state, images:{kimePng:image}, drafts:[], roster:[], editor:{}}, ids);
  const snapshot = await readWorkshopZip(response, ids);
  assert.deepEqual(snapshot.state, state);
  assert.deepEqual(new Uint8Array(await snapshot.images.kimePng.arrayBuffer()), Uint8Array.from(PNG));
  const archive = unzipSync(new Uint8Array(await response.arrayBuffer()));
  const wrap = files => new Blob([zipSync(files)],{type:'application/zip'});
  await assert.rejects(readWorkshopZip(wrap({...archive,'../unrelated':Uint8Array.of(1)}), ids));
  const edited = Uint8Array.from(PNG);
  edited[edited.length - 1] ^= 1;
  await assert.rejects(readWorkshopZip(wrap({...archive,'current/kimePng.img':edited}), ids));
  const manifest = JSON.parse(strFromU8(archive['manifest.json']));
  manifest.workshop = 'other-workshop';
  await assert.rejects(readWorkshopZip(wrap({...archive,'manifest.json':strToU8(JSON.stringify(manifest))}), ids));
});

test('画像形式をマジックバイトで判定する', () => {
  assert.equal(detectImageFormat(Uint8Array.from(PNG)), 'image/png');
  assert.equal(detectImageFormat(Uint8Array.from(JPEG)), 'image/jpeg');
  assert.equal(detectImageFormat(Uint8Array.from(WEBP)), 'image/webp');
  assert.equal(detectImageFormat(Uint8Array.from(Buffer.from('GIF89a......'))), null);
  assert.equal(detectImageFormat(Uint8Array.from(Buffer.from('<svg xmlns="'))), null);
  assert.equal(detectImageFormat(Uint8Array.from(Buffer.from('RIFF\0\0\0\0WAVE'))), null);
  assert.equal(detectImageFormat(Uint8Array.from([0x89, 0x50])), null);
});

test('拡張子やMIMEではなく中身で検証し、日本語で理由を返す', async () => {
  const maxBytes = 1024;
  assert.deepEqual(await validateImageFile(new Blob([Uint8Array.from(PNG)], {type: 'image/jpeg'}), {maxBytes}), {ok: true, mime: 'image/png'});
  const fake = await validateImageFile(new Blob(['not an image'], {type: 'image/png'}), {maxBytes});
  assert.equal(fake.ok, false);
  assert.match(fake.ok ? '' : fake.message, /PNG・JPEG・WebP/u);
  const empty = await validateImageFile(new Blob([]), {maxBytes});
  assert.match(empty.ok ? '' : empty.message, /空/u);
  const large = await validateImageFile(new Blob([new Uint8Array(2 * 1024 * 1024)]), {maxBytes: 1024 * 1024});
  assert.match(large.ok ? '' : large.message, /1MBまで/u);
});

test('モデルURLを正規化し、HTTPS・許可ホスト・パスを検証する', () => {
  const options = {allowedHosts: ALLOWED_MODEL_HOSTS};
  assert.equal(normalizeModelUrl(' https://teachablemachine.withgoogle.com/models/AbC-12_x/ ', options), 'https://teachablemachine.withgoogle.com/models/AbC-12_x/');
  assert.equal(normalizeModelUrl('https://teachablemachine.withgoogle.com/models/AbC/model.json?x=1#y', options), 'https://teachablemachine.withgoogle.com/models/AbC/');
  assert.equal(normalizeModelUrl('https://teachablemachine.withgoogle.com/models/AbC', options), 'https://teachablemachine.withgoogle.com/models/AbC/');
  assert.equal(normalizeModelUrl('https://sqs.prof.cuc.ac.jp/kamishibai/20260630/6and7/metadata.json', options), 'https://sqs.prof.cuc.ac.jp/kamishibai/20260630/6and7/');
  const cases: Array<[string, string]> = [
    ['', 'empty'],
    ['teachablemachine', 'invalid'],
    ['http://teachablemachine.withgoogle.com/models/AbC/', 'not-https'],
    ['https://example.com/models/AbC/', 'host'],
    ['https://teachablemachine.withgoogle.com:8080/models/AbC/', 'host'],
    ['https://teachablemachine.withgoogle.com.evil.example/models/AbC/', 'host'],
    ['https://user:pw@teachablemachine.withgoogle.com/models/AbC/', 'invalid'],
    ['https://teachablemachine.withgoogle.com/train/pose', 'path'],
  ];
  for (const [input, code] of cases) {
    assert.throws(() => normalizeModelUrl(input, options), (error: unknown) => {
      assert(error instanceof ModelUrlError);
      assert.equal(error.code, code, input);
      assert.match(error.message, /[ぁ-んァ-ン]/u);
      return true;
    });
  }
});

const poseMetadata = {packageName: '@teachablemachine/pose', labels: ['stand', 'kime', 'rejected'], modelSettings: {posenet: {}}};

test('metadata.json のモデル種別とクラス名を検証する', () => {
  assert.deepEqual(validateModelMetadata(poseMetadata, {requiredClasses: REQUIRED_MODEL_CLASSES}).labels, ['stand', 'kime', 'rejected']);
  assert.throws(() => validateModelMetadata({...poseMetadata, packageName: '@teachablemachine/image'}, {requiredClasses: ['stand']}), /「画像」のモデル/u);
  assert.throws(() => validateModelMetadata({...poseMetadata, labels: ['Stand', 'kime']}, {requiredClasses: ['stand', 'kime']}), /クラス名「stand」が見つかりません（今のクラス：Stand、kime）/u);
  assert.throws(() => validateModelMetadata(null, {requiredClasses: ['stand']}), /metadata\.json/u);
});

function fakeFetch(routes: Record<string, unknown>) {
  return (async (url: string) => {
    const body = routes[url];
    if (body === undefined) return new Response('not found', {status: 404});
    if (body instanceof Error) throw body;
    if (typeof body === 'string') return new Response(body, {status: 200});
    return Response.json(body);
  }) as typeof fetch;
}

test('model.json / metadata.json を取得して検証する', async () => {
  const base = 'https://teachablemachine.withgoogle.com/models/AbC/';
  const model = {modelTopology: {}, weightsManifest: [{paths: ['./weights.bin']}]};
  const ok = await verifyTeachableMachineModel(base, {
    fetch: fakeFetch({[base + 'model.json']: model, [base + 'metadata.json']: poseMetadata, [base + 'weights.bin']: 'weight'}),
    requiredClasses: REQUIRED_MODEL_CLASSES,
  });
  assert.deepEqual(ok.labels, ['stand', 'kime', 'rejected']);
  for (const [paths, reason] of [[['weights.bin'], /weights\.bin/u], [['../other'], /場所/u], [['https://example.org/model'], /場所/u], [[], /一覧/u]] as const) {
    const broken = {...model, weightsManifest: [{paths}]};
    await assert.rejects(verifyTeachableMachineModel(base, {
      fetch: fakeFetch({[base + 'model.json']: broken, [base + 'metadata.json']: poseMetadata}),
      requiredClasses: REQUIRED_MODEL_CLASSES,
    }), reason);
  }
  await assert.rejects(
    verifyTeachableMachineModel(base, {fetch: fakeFetch({[base + 'metadata.json']: poseMetadata}), requiredClasses: ['stand']}),
    /model\.json が見つかりません/u,
  );
  await assert.rejects(
    verifyTeachableMachineModel(base, {fetch: fakeFetch({[base + 'model.json']: new TypeError('Failed to fetch'), [base + 'metadata.json']: poseMetadata}), requiredClasses: ['stand']}),
    /通信の状態/u,
  );
  await assert.rejects(
    verifyTeachableMachineModel(base, {fetch: fakeFetch({[base + 'model.json']: '<html>', [base + 'metadata.json']: poseMetadata}), requiredClasses: ['stand']}),
    /読み取れません/u,
  );
});

test('モデルの転送時は元のIDとファイル名を固定し、他の配信元や再転送を許可しない', async () => {
  const base = 'https://teachablemachine.withgoogle.com/models/Test_1-x/';
  const storage = 'https://storage.googleapis.com/tm-model/Test_1-x/';
  const requests: Array<[string, RequestRedirect | undefined]> = [];
  const fetchModel: typeof fetch = async (input, init) => {
    const url = String(input);
    requests.push([url, init?.redirect]);
    if (url.startsWith(base)) return Response.redirect('https://other.example/file', 302);
    if (url === storage + 'metadata.json') return Response.json(poseMetadata);
    if (url === storage + 'model.json') return Response.json({modelTopology: {}, weightsManifest: [{paths: ['model.weights.bin']}]});
    return new Response('missing', {status: 404});
  };
  await assert.rejects(verifyOrderedPoseModel(base, {fetch: fetchModel, advanced: true}), /model\.weights\.bin が見つかりません/u);
  for (const [url, redirect] of requests) {
    assert(url.startsWith(base) || url.startsWith(storage));
    assert.equal(redirect, url.startsWith(base) ? 'manual' : 'error');
  }
  requests.length = 0;
  const sample = 'https://sqs.prof.cuc.ac.jp/kamishibai/20260630/6and7/';
  await assert.rejects(verifyOrderedPoseModel(sample, {fetch: fetchModel, advanced: false}), /見つかりません/u);
  assert(requests.every(([url, redirect]) => url.startsWith(sample) && redirect === 'error'));
});

test('保存状態を正規化し、壊れた値でも既定値で起動できる', () => {
  assert.deepEqual(normalizeState(undefined), defaultState());
  assert.deepEqual(normalizeState({version: 999, step: 'build'}), defaultState());
  const restored = normalizeState({
    version: 1, step: 'import', suitorId: 'ryoshi', description: 'x'.repeat(2000),
    adjust: {offsetX: 9999, scale: 'big', pivotX: 100, chromaKey: 'yes'},
    modelUrl: 'https://teachablemachine.withgoogle.com/models/A/',
    modelVerifiedUrl: 'https://teachablemachine.withgoogle.com/models/B/',
    modelLabels: ['stand'], inputsRevision: -1, unknown: true,
  });
  const untrusted = 'https://example.org/';
  assert.equal(normalizeState({...defaultState(), modelUrl: untrusted, modelVerifiedUrl: untrusted}).modelVerifiedUrl, '');
  assert.equal(restored.step, 'import');
  assert.equal(restored.description.length, 1000);
  assert.deepEqual(restored.adjust, {...DEFAULT_ADJUST, offsetX: 480, pivotX: 100});
  assert.equal(restored.modelVerifiedUrl, '', '確認済みURLが入力と食い違う場合は未確認に戻す');
  assert.equal(normalizeState({...defaultState(), modelSkipped: true}).modelSkipped, true);
  const url = 'https://teachablemachine.withgoogle.com/models/A/';
  assert.equal(normalizeState({...defaultState(), modelUrl: url, modelVerifiedUrl: url, modelSkipped: true}).modelSkipped, true, 'クリック進行を選んでも確認済みのモデルは消さない');
  assert.deepEqual(restored.modelLabels, []);
  assert.equal(restored.inputsRevision, 0);
  assert.equal('unknown' in restored, false);
  assert.equal(normalizeState({...defaultState(), step: 'nope'}).step, 'portal');
});

test('工程の前提が欠けていれば戻る工程を返す', () => {
  const state = defaultState();
  assert.deepEqual(checkStepRequirements('suitor', state, {}), {ok: true});
  assert.equal((checkStepRequirements('draw', state, {}) as {redirect: string}).redirect, 'suitor');
  const chosen = {...state, suitorId: 'ryoshi'};
  assert.equal((checkStepRequirements('copilot', chosen, {}) as {redirect: string}).redirect, 'draw');
  assert.equal((checkStepRequirements('build', chosen, {stickPng: true}) as {redirect: string}).redirect, 'import');
  assert.equal((checkStepRequirements('build', chosen, {kimePng: true}) as {redirect: string}).redirect, 'tm');
  assert.deepEqual(checkStepRequirements('build', {...chosen, modelVerifiedUrl: 'https://x/', modelTrainingMode: 'basic', modelLabels: ['Class 1', 'Class 2']}, {kimePng: true}), {ok: true});
  assert.deepEqual(checkStepRequirements('build', {...chosen, modelSkipped: true}, {kimePng: true}), {ok: true}, '「クリックで進める」を選べば試演へ進める');
  assert.equal(stepFromHash('#/tm'), 'tm');
  assert.equal(stepFromHash('#/unknown'), 'portal');
  assert.equal(stepFromHash(''), 'portal');
});

test('求婚者設定（formatVersion 1）を検証し、欠落や出力サイズの不一致を拒否する', async () => {
  assert.equal(parseSuitors(fixture).suitors.length, 8);
  assert(parseSuitors(fixture).suitors.every((suitor) => suitor.selectable), '8人とも選べる');
  assert.throws(() => parseSuitors({...fixture, suitors: [{...fixture.suitors[0], standImage: undefined}]}), /standImage/u);
  assert.throws(() => parseSuitors({...fixture, formatVersion: 2}), /formatVersion 2/u);
  assert.throws(() => parseSuitors({formatVersion: 1, suitors: [fixture.suitors[1], fixture.suitors[1]]}), /重複/u);
  assert.throws(() => parseSuitors({formatVersion: 1, suitors: [{...fixture.suitors[1], selectable: false}]}), /選べる求婚者がいません/u);
  assert.throws(() => parseSuitors({formatVersion: 1, suitors: [{...fixture.suitors[1], kimeAsset: undefined}]}), /kimeAsset/u);
  const base = 'https://example.test/ws40/';
  await assert.rejects(loadSuitors({fetch: fakeFetch({}), url: 'data/suitors.json', baseUrl: base}), /404/u);
  await assert.rejects(loadSuitors({fetch: fakeFetch({[base + 'data/suitors.json']: {...fixture, kimeImage: {width: 480}}}), url: 'data/suitors.json', baseUrl: base}), /画像設定/u);
  const real = await loadSuitors({fetch: fakeFetch({[base + 'data/suitors.json']: fixture}), url: 'data/suitors.json', baseUrl: base});
  assert.equal(real.exportSize, 720);
});

test('Copilotの依頼文は元の絵の人物と服装を保ち、表情や動作の補足は入力時だけ加える', () => {
  const suitor = {displayName: '入江の漁師'};
  const prompt = buildCopilotPrompt({suitor, description: '  笑顔で手を開く。  '});
  assert.match(prompt, /人物：入江の漁師。/u);
  assert.match(prompt, /絵柄：添付したカラーの人物画像と同じ人物・同じ服装/u);
  assert.match(prompt, /姿勢：添付した白黒の棒人間の画像と同じ姿勢にしてください。これは絵柄の人物が手児奈に求婚するときのポーズです。/u);
  assert.match(prompt, /^表情や動作：笑顔で手を開く。$/mu);
  assert.match(prompt, /#00FF00/u);
  assert.doesNotMatch(prompt, /[12]枚目/u);
  assert.doesNotMatch(buildCopilotPrompt({suitor, description: ' '}), /表情や動作：|〔|身分|人物像/u);
  const rejected = buildCopilotPrompt({suitor, description: '', pose: 'rejected'});
  assert.match(rejected, /入江の漁師[^]*白黒の棒人間[^]*求婚を断られたとき[^]*背景は透明/u);
  assert.doesNotMatch(rejected, /求婚するとき|#00FF00/u);
});

test('回転中心が書き出し画像の中央に来るよう配置する', () => {
  const adjust = {...DEFAULT_ADJUST, padding: 40, pivotX: 240, pivotY: 240};
  const centered = computeImageLayout({imageWidth: 800, imageHeight: 400, canvasSize: 480, adjust});
  assert.deepEqual(centered.preview, {dx: 40, dy: 140, dw: 400, dh: 200});
  assert.deepEqual(centered.export, centered.preview);
  const moved = computeImageLayout({imageWidth: 800, imageHeight: 400, canvasSize: 480, adjust: {...adjust, offsetX: 10, pivotX: 200, pivotY: 300}});
  assert.deepEqual(moved.preview, {dx: 50, dy: 140, dw: 400, dh: 200});
  assert.deepEqual(moved.export, {dx: 90, dy: 80, dw: 400, dh: 200});
  assert.throws(() => computeImageLayout({imageWidth: 0, imageHeight: 1, canvasSize: 480, adjust}), /大きさ/u);
});

test('緑の背景を透明にし、境界はなめらかにする', () => {
  const pixels = Uint8ClampedArray.from([0, 255, 0, 255, 200, 40, 30, 255, 45, 225, 45, 255]);
  const cleared = applyChromaKey(pixels, {tolerance: 40});
  assert.equal(cleared, 1);
  assert.equal(pixels[3], 0);
  assert.equal(pixels[7], 255);
  assert(pixels[11]! > 0 && pixels[11]! < 255, '緑に近い色は半透明にする');
});


test('緑背景の自動判定は既存のクロマキー処理のオン・オフだけを決める', () => {
  const width = 12, height = 12;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const put = (x: number, y: number, color: number[]) => pixels.set(color, (y * width + x) * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) put(x, y, [12, 180, 24, 255]);
  assert.equal(hasGreenBackground(pixels, width, height, 80), false, '緑一色');
  for (let y = 3; y <= 8; y++) for (let x = 3; x <= 8; x++) put(x, y, [120, 60, 30, 255]);
  const original = pixels.slice();
  assert.equal(hasGreenBackground(pixels, width, height, 80), true);
  assert.deepEqual(pixels, original, '検出は元画像を書き換えない');
  assert.equal(hasGreenBackground(pixels, width, height, 20), false, '既存キーの許容値に従う');
  applyChromaKey(pixels, {tolerance: 80});
  assert.equal(pixels[3], 0);
  assert.equal(pixels[(5 * width + 5) * 4 + 3], 255);
  assert.equal(hasGreenBackground(pixels, width, height, 80), false, '透明済み');
  const ordinary = Uint8ClampedArray.from({length: width * height * 4}, (_, i) => i % 4 === 3 ? 255 : 85);
  ordinary.set([0, 255, 0, 255], 4);
  assert.equal(hasGreenBackground(ordinary, width, height, 80), false, '緑の部分があっても背景でなければOFF');
});

test('契約1: 埋め込みURLと子からのメッセージを検証する', () => {
  const url = new URL(buildEmbedUrl('https://example.test/ws40/vendor/stick-figure-draw/index.html', {parentOrigin: 'https://example.test', slots: 1, ws: 'tekona-ws40'}));
  assert.equal(url.searchParams.get('embed'), '1');
  assert.equal(url.searchParams.get('slots'), '1');
  assert.equal(url.searchParams.get('parentOrigin'), 'https://example.test');
  assert.equal(url.searchParams.get('ws'), 'tekona-ws40');
  assert.throws(() => buildEmbedUrl('https://example.test/', {parentOrigin: '*'}));
  const child = {};
  const expected = {childWindow: child, childOrigin: 'https://example.test'};
  const png = new Blob([Uint8Array.from(PNG)], {type: 'image/png'});
  const envelope = {protocol: 'stick-figure-draw', version: 1, type: 'exported', requestId: 'r1', payload: {slot: 1, png, width: 720, height: 720}};
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: envelope}, expected)?.requestId, 'r1');
  assert.equal(parseChildMessage({origin: 'https://evil.example', source: child, data: envelope}, expected), null);
  assert.equal(parseChildMessage({origin: 'https://example.test', source: {}, data: envelope}, expected), null);
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: {...envelope, version: 2}}, expected), null);
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: {...envelope, payload: {slot: 1, png: new Blob(['x'], {type: 'image/jpeg'})}}}, expected), null);
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: {...envelope, type: 'export'}}, expected), null);
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: {...envelope, payload: {...envelope.payload, slot: 0}}}, expected), null, 'slot は1はじまり');
  const state = {current: 1, poses: [{x: 360, y: 400, spine: -90, head: 0, armL: [195, 0], armR: [165, 0], legL: [97, 0], legR: [83, 0]}]};
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: {protocol: 'stick-figure-draw', version: 1, type: 'state', requestId: 'r2', payload: {state}}}, expected)?.type, 'state');
  assert.equal(parseChildMessage({origin: 'https://example.test', source: child, data: {protocol: 'stick-figure-draw', version: 1, type: 'state', requestId: 'r2', payload: {state: {}}}}, expected), null);
});

test('契約1: state の形とエラーコードの説明', () => {
  assert.equal(isStickState({current: 1, poses: [{x: 1, y: 2}]}), true);
  assert.equal(isStickState({current: 0, poses: [{x: 1, y: 2}]}), false);
  assert.equal(isStickState({current: 2, poses: [{x: 1, y: 2}]}), false);
  assert.equal(isStickState({current: 1, poses: []}), false);
  for (const code of ['invalid-message', 'invalid-slot', 'invalid-state', 'export-failed', 'invalid-ws']) {
    assert.equal(describeChildError({code}), ERROR_MESSAGES[code]);
    assert.match(ERROR_MESSAGES[code]!, /[ぁ-ん]/u);
  }
  assert.match(describeChildError({code: 'something'}), /something/u);
});

test('同梱した stick-figure-draw が SOURCE.json の固定コミット・sha256 と一致する', async () => {
  const vendor = path.join(projectRoot, 'site/ws40/vendor/stick-figure-draw');
  const source = JSON.parse(await readFile(path.join(vendor, 'SOURCE.json'), 'utf8'));
  assert.equal(source.repository, 'https://github.com/kubohiroya/stick-figure-draw');
  assert.match(source.commit, /^[0-9a-f]{40}$/u);
  assert.deepEqual(source.contract, {protocol: 'stick-figure-draw', version: 1});
  assert.deepEqual((await readdir(vendor)).sort(), ['SOURCE.json', ...Object.keys(source.files)].sort(), '記録のないファイルを置かない');
  assert(source.files['index.html']);
  assert.equal(source.license, 'MPL-2.0');
  assert(source.files['LICENSE'], 'ライセンス文を同梱する');
  assert.match(await readFile(path.join(vendor, 'LICENSE'), 'utf8'), /^Mozilla Public License Version 2\.0/u);
  for (const [name, record] of Object.entries(source.files) as Array<[string, {size: number, sha256: string}]>) {
    const bytes = await readFile(path.join(vendor, name));
    assert.equal(bytes.length, record.size, name);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), record.sha256, name);
  }
  assert.equal(STICK_FIGURE_DRAW_URL, 'vendor/stick-figure-draw/index.html');
  assert.match(WORKSHOP_ID, /^[A-Za-z0-9_.-]{1,64}$/u, 'ws はエディタの許す形式');
  assert.equal(STICK_FIGURE_STORAGE_KEY, `stick-figure-draw:${WORKSHOP_ID}:state`);
  const html = await readFile(path.join(vendor, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="https?:/iu, '外部の資源を読み込まない');
});

test('契約2: SB3生成アダプターへの入力を検証する', () => {
  const kimePng = new Blob([Uint8Array.from(PNG)], {type: 'image/png'});
  const request = {suitorId: 'ryoshi', kimePng, modelUrl: 'https://teachablemachine.withgoogle.com/models/A/', mode: 'scene' as const};
  assert.doesNotThrow(() => validateBuildRequest(request));
  assert.throws(() => validateBuildRequest({...request, mode: 'all' as 'full'}));
  assert.throws(() => validateBuildRequest({...request, modelUrl: 'http://x/'}));
  assert.doesNotThrow(() => validateBuildRequest({...request, modelUrl: ''}), '空文字はモデルなし');
  assert.throws(() => validateBuildRequest({...request, kimePng: new Blob(['x'], {type: 'image/jpeg'})}));
});

test('ポータルを公開ディレクトリへ配置し、参照する求婚者画像だけを複製する', async () => {
  const output = await mkdtemp(path.join(os.tmpdir(), 'ws40-'));
  try {
    const staged = await stageWs40Portal({projectRoot, packageRoot, outputDirectory: output});
    await stageWs40Handouts(output);
    const shared = path.dirname(fileURLToPath(import.meta.resolve('@kubohiroya/turbowarp-kamishibai-ws/worker.js')));
    for (const name of await readdir(shared)) {
      assert.deepEqual(await readFile(path.join(output, 'vendor/kamishibai-ws', name)), await readFile(path.join(shared, name)), name);
    }
    const scripts = path.join(output, 'js');
    for (const file of await readdir(scripts)) {
      if (!file.endsWith('.js')) continue;
      const source = await readFile(path.join(scripts, file), 'utf8');
      assert(!source.includes('@kubohiroya/turbowarp-kamishibai-ws/'), file);
      for (const [, dependency] of source.matchAll(/from ['"](\.\.\/vendor\/kamishibai-ws\/[\w.-]+)['"]/gu)) {
        assert((await stat(path.resolve(scripts, dependency!))).isFile(), file);
      }
    }
    const files = unzipSync(await readFile(path.join(output, 'handouts.zip')));
    assert.equal(Object.keys(files).length, 15);
    for (const name of ['README', 'participant', 'privacy', 'reflection-worksheet']) {
      const ja = Buffer.from(files[name + '.html']!).toString();
      const en = Buffer.from(files[name + '.en.html']!).toString();
      assert(ja.includes(`href="${name}.en.html" lang="en">English</a>`));
      assert(en.includes(`href="${name}.html" lang="ja">日本語</a>`));
      assert.match(en, /<html lang="en">/u);
      assert.match(en, /ws40\/\?lang=en"/u);
      assert.match(en, /href="participant\.en\.html">Participant guide/u);
    }
    const englishGuide = Buffer.from(files['participant.en.html']!).toString();
    assert.match(englishGuide, /<h1>Give Tekona’s suitor a new pose<\/h1>/u);
    assert.match(englishGuide, /href="privacy\.en\.html"/u);
    assert.match(englishGuide, /href="reflection-worksheet\.en\.html"/u);
    const notes = Buffer.from(files['research-notes.html']!).toString();
    assert.match(notes, /<h1>手児奈 考証メモ（進行役用）<\/h1>/u);
    assert.match(notes, /〔要確認〕/u);
    assert.match(notes, /resources\/tekona-workshop\/research-worksheet\.md"/u);
    assert.match(notes, /resources\/tekona-workshop\/art-versions\/README\.md"/u);
    assert.match(notes, /tekona\/stories\/tekona\/README\.md"/u);
    assert.match(Buffer.from(files['README.html']!).toString(), /href="research-notes\.html">考証メモ/u);
    const participant = Buffer.from(files['participant.html']!).toString();
    assert.match(participant, /絵を作るのは決めポーズ（<code>kime<\/code>）の1枚だけ/u);
    assert.match(participant, /1番目に「気をつけ」、2番目に「決めポーズ」を撮影します。クラス名を変える必要はありません/u);
    const staff = Buffer.from(files['staff.html']!).toString();
    assert.match(staff, /絵にするのは決めポーズ（<code>kime<\/code>）の1枚だけ/u);
    assert.match(staff, /<code>rejected<\/code> は学習に加えない/u);
    const credit = /<footer(?: class="ws40-credit")?>千葉商科大学 総合政策学部 久保裕也<\/footer>/u;
    for (const [name, contents] of Object.entries(files)) {
      assert(Buffer.from(contents).equals(await readFile(path.join(output, 'handouts', name))));
      if (!name.endsWith('.html')) continue;
      const source = Buffer.from(contents).toString();
      assert.match(source, /<h1>/u);
      assert.match(source, name.endsWith('.en.html')
        ? /<footer>Hiroya Kubo, Chiba University of Commerce<\/footer>/u : credit, name);
      assert.doesNotMatch(source, /予備の絵|「予備」|取り込むのをやめる|絵を描かせるのをやめる|「モデルなしで進む」|Start Kamishibai|「再生を止める」|「SB3をダウンロード」|7工程|4\.0\.96/u, name);
      for (const [, href] of source.matchAll(/href="([^"]+)"/gu)) {
        if (href!.startsWith('#')) {
          assert(source.includes('id="' + href!.slice(1) + '"'), href);
          continue;
        }
        assert(href!.startsWith('https://') || Object.hasOwn(files, href!), name + ' links to ' + href);
      }
    }
    assert.equal(staged.suitorsSource, 'package', '#61 の suitors.json があればそれを使う');
    assert(staged.assets.includes('stories/tekona/assets/ryoshi-kime.svg'));
    assert.equal(staged.assets.length, 24, '8人 × 元の絵・stand・rejected');
    for (const file of ['index.html', 'ws40.css', 'site-shell.css', 'favicon.png', 'js/app.js', 'data/suitors.json', 'portal-qr.svg', 'story-assets/stories/tekona/assets/ryoshi-kime.svg', 'story-assets/stories/tekona/assets/miyako-rejected.svg']) {
      assert((await stat(path.join(output, file))).isFile(), file);
    }
    const html = await readFile(path.join(output, 'index.html'), 'utf8');
    assert.match(html, credit, 'ws40/index.html');
    const {STEPS} = await import('../site/ws40/js/state.js');
    for (const [index, step] of STEPS.entries()) {
      assert(html.includes(`<h2 id="${step.id}-heading">${index + 1}. ${step.title}</h2>`), step.id);
    }
    for (const source of [html, participant]) {
      assert.match(source, /ポーズ撮影せずに、作った絵を使う人へ.*「A. 基本」または「B. 発展」のまま.*次へ.*クリックで進める/u);
      assert.match(source, /紙芝居を始める/u);
    }
    assert.match(html, /「オリジナルの絵」をコピーしてCopilotに貼り付け.*「棒人間の絵」もコピー/u);
    assert.match(html, /aria-label="撮影するポーズの見本"[^]*1番目「気をつけ」[^]*2番目「決めポーズ」[^]*3番目「断られたときのポーズ」/u);
    assert.equal([...html.matchAll(/id="model-form"/gu)].length, 1);
    assert.match(html, /id="step-train"[^]*id="model-form"[^]*id="step-import"/u);
    assert.match(html, /棒人間の絵を上から順に見て、自分で同じポーズをとり/u);
    assert.match(html, /作品SB3にはモデルだけが入り、撮影サンプルは入りません/u);
    assert.doesNotMatch(html, /クラス名は半角の小文字で入力/u);
    assert.doesNotMatch(html, /turbowarp-plus-(site-)?header/u, 'AGENTS.md: 共有ヘッダーを組み込まない');
    for (const match of html.matchAll(/(?:href|src)="([a-z0-9./-]+)"/giu)) {
      if (['../', 'appreciation/web-4.0/', 'appreciation.sb3'].includes(match[1]!)) continue;
      assert((await stat(path.join(output, match[1]!))).isFile(), `Missing ${match[1]}`);
    }
    assert.equal((await readdir(path.join(output, 'story-assets/stories/tekona/assets'))).length, staged.assets.length);
  } finally {
    await rm(output, {recursive: true, force: true});
  }
});

test('③から④へ進むとき、発展だけ2つ目の棒人間を要求する', () => {
  const state = {...defaultState(), suitorId: 'ryoshi'};
  assert.deepEqual(checkStepRequirements('copilot', state, {stickPng: true}), {ok: true});
  const advanced = {...state, advanced: true};
  assert.equal(checkStepRequirements('copilot', advanced, {stickPng: true}).ok, false);
  assert.deepEqual(checkStepRequirements('copilot', advanced, {stickPng: true, stickRejectedPng: true}), {ok: true});
});

test('発展モードは別の絵と3クラスを要求し、オフなら基本へ戻れる', () => {
  const picked = {...defaultState(), suitorId: 'ryoshi', modelVerifiedUrl: 'https://example.test/', modelTrainingMode: 'basic', modelLabels: ['stand', 'kime']};
  const inputs = {kimePng: true, rejectedPng: true};
  assert.deepEqual(checkStepRequirements('build', picked, {kimePng: true}), {ok: true});
  const advanced = {...picked, advanced: true};
  assert.equal(checkStepRequirements('build', advanced, inputs).ok, false);
  const labelled = {...advanced, modelTrainingMode: 'advanced', modelLabels: [...picked.modelLabels, 'rejected']};
  assert.equal(checkStepRequirements('build', labelled, {kimePng: true}).ok, false);
  assert.deepEqual(checkStepRequirements('build', labelled, inputs), {ok: true});
  assert.deepEqual(checkStepRequirements('build', {...advanced, modelVerifiedUrl: '', modelSkipped: true}, inputs), {ok: true});
  assert.deepEqual(checkStepRequirements('build', {...advanced, advanced: false}, {kimePng: true}), {ok: true});
  assert.equal(normalizeState({version: 1, advanced: true}).advanced, true);
});


test('workshop class names do not matter; the two or three positions do', () => {
  assert.equal(hasOrderedClasses(['Class 1', 'Class 2'], false), true);
  assert.equal(hasOrderedClasses(['休む', 'ポーズ'], false), true);
  assert.equal(hasOrderedClasses(['kime', 'stand'], false), true);
  assert.equal(hasOrderedClasses(['A', 'B', 'C'], false), true);
  assert.equal(hasOrderedClasses(['A', 'B', 'C'], true), true);
  assert.equal(hasOrderedClasses(['Class 1', 'Class 2'], true), false);
  assert.equal(hasOrderedClasses(['A', 'B', 'C', 'D'], false), false);
  assert.equal(hasOrderedClasses(['A', 'A'], false), false);
  assert.match(orderedClassGuide(true), /3番目：断られたときのポーズ/u);
});
