import {resolvePoseTrainerPath} from '../site/ws40/js/trainer-page.js';
import {File} from 'node:buffer';
import {unzipSync, zipSync} from 'fflate';
import {extractTrainerModel, localTrainerURL, packPoseModel} from '../site/ws40/js/local-pose-model.js';
// 40分WSポータルの作品生成（site/ws40/js/sb3-build.js・同梱した App ./browser・材料の配置）の単体テスト。
//   node --test scripts/ws40-sb3.test.ts
// 土台SB3（pnpm fetch:inputs）と同梱した App ./browser があれば、Node で実際に1回生成する。
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {access, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {parse} from 'yaml';

import {
  PROJECT_ROOT, Ws40BuildError, buildOptions, buildWs40Sb3, describeBuildError, isPng, japaneseBuildMessage, projectFiles,
  storyModuleOptions,
} from '../site/ws40/js/sb3-build.js';
import {ws40StoryFiles, ws40StoryModules} from '../packages/turbowarp-kamishibai-samples-tekona/ws40.js';
import {rehearsalKimePng} from './build-tekona-ws40.ts';
import {appPackage, browserPin, bundleFilename, checkBrowserPin, runtimeFilename, vendorDirectory} from './ws40-vendor-app-browser.ts';
import {resolveAppRelease} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-release';
import {stageWs40Builder} from './ws40-portal.ts';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const packageRoot = path.join(projectRoot, 'packages/turbowarp-kamishibai-samples-tekona');
const storyRoot = path.join(packageRoot, 'stories/tekona');
const source = await readFile(path.join(storyRoot, 'tekona.k4.yml'), 'utf8');
const config = JSON.parse(await readFile(path.join(storyRoot, 'ws40/suitors.json'), 'utf8'));
const workshop = JSON.parse(await readFile(path.join(storyRoot, 'workshop.config.json'), 'utf8'));
const lock = JSON.parse(await readFile(path.join(storyRoot, 'ws40/ws40.lock.json'), 'utf8'));
const exists = (file: string) => access(file).then(() => true, () => false);
const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const model = 'https://teachablemachine.withgoogle.com/models/Abc123/';

/** The documents ws40StoryModules writes, composed back into one story. */
function compose(files: Record<string, string>, entryPath: string) {
  const entry = parse(files[entryPath]!);
  const story = {...entry, assets: {...entry.assets}, scenes: {} as Record<string, unknown>};
  for (const name of entry.include) {
    const part = parse(files[name]!);
    Object.assign(story.assets, part.assets ?? {});
    Object.assign(story.scenes, part.scenes ?? {});
  }
  return story;
}

test('生成要求を #61 の ws40StoryModules の引数に直す（modelUrl の空文字はモデルなし）', () => {
  const materials = {config, workshop};
  assert.deepEqual(storyModuleOptions({suitorId: 'ryoshi', modelUrl: model, mode: 'scene'}, materials), {
    mode: 'scene', suitorId: 'ryoshi', kimeFile: 'ws40/kime.png', modelUrl: model, switches: workshop.sceneSwitches,
  });
  const fallback = storyModuleOptions({suitorId: 'gunji', modelUrl: '', mode: 'full'}, materials);
  assert.equal(Object.hasOwn(fallback, 'modelUrl'), false);
  assert.equal(fallback.kimeFile, config.kimeImage.file);

  // ws40StoryModules に渡すと、モデルありは選んだ求婚者の kime だけを認識し、なしは何も待たない
  const scene = ws40StoryModules(source, config, storyModuleOptions({suitorId: 'ryoshi', modelUrl: model, mode: 'scene'}, materials));
  assert.deepEqual(scene.summary.scenes, config.suitors.find(({id}: {id: string}) => id === 'ryoshi').sceneIds);
  assert.deepEqual(scene.summary.recognised, ['ryoshi:Ryoshi:kime']);
  const full = ws40StoryModules(source, config, fallback);
  assert.deepEqual(full.summary.recognised, []);
  assert.equal(full.summary.kimeReplaced, true);
  assert.deepEqual(compose(full.files, full.entryPath).assets['gunji-kime'],
    {kind: 'costume', target: 'Gunji', file: 'ws40/kime.png', bitmapResolution: 2});
});

test('台本文書・台本が読むファイル・決めポーズのPNGを、メモリ上のプロジェクトにまとめる', () => {
  const kimeBytes = Uint8Array.from([1, 2, 3]);
  const svg = new TextEncoder().encode('<svg/>');
  const {files: documents} = ws40StoryModules(source, config, {mode: 'scene', suitorId: 'sato', kimeFile: 'ws40/kime.png'});
  const files = projectFiles({documents, storyFiles: {'assets/dialogue/next-a.svg': svg}, kimeFile: 'ws40/kime.png', kimeBytes});
  assert.equal(files[`${PROJECT_ROOT}/tekona.k4.yml`], documents['tekona.k4.yml']);
  assert.equal(files[`${PROJECT_ROOT}/assets/dialogue/next-a.svg`], svg);
  assert.equal(files[`${PROJECT_ROOT}/ws40/kime.png`], kimeBytes);
  assert.equal(Object.keys(files).length, Object.keys(documents).length + 2);
  for (const name of ['../kime.png', '/kime.png', 'ws40//kime.png', 'ws40/./kime.png', 'ws40\\kime.png'])
    assert.throws(() => projectFiles({documents: {}, storyFiles: {}, kimeFile: name, kimeBytes}), /WS40-PROJECT-FILE|プロジェクトに置けない/u, name);
  assert.throws(() => projectFiles({documents: {'a.yml': ''}, storyFiles: {'a.yml': svg}, kimeFile: 'k.png', kimeBytes}), /同じ名前/u);
  assert.equal(isPng(rehearsalKimePng(8)), true);
  assert.equal(isPng(svg), false);
});

test('App の buildDsl4RuntimeComponent へ、CLI の build-dsl4（build-tekona-ws40.ts のフラグ）と同じ値を渡す', async () => {
  const calls: Record<string, unknown[]> = {};
  const app = new Proxy({
    dsl4BuildDefaultLimits: {maxSourceBytes: 1, maxAssetFileBytes: 2, maxAssetFiles: 3, maxTotalAssetBytes: 4},
    dsl4Schema: {schema: true},
  } as Record<string, unknown>, {
    get: (target, name: string) => target[name] ?? ((...args: unknown[]) => {
      calls[name] = args;
      return {from: name};
    }),
  });
  const files = {[`${PROJECT_ROOT}/tekona.k4.yml`]: 'x'};
  const options = buildOptions(app, {baseSb3Bytes: new Uint8Array(1), entryPath: 'tekona.k4.yml', runtimeExtensionSource: 'runtime', files});
  const {poseNetBundle, ...rest} = options;
  assert.deepEqual(rest, {
    baseSb3Bytes: new Uint8Array(1),
    projectRoot: PROJECT_ROOT,
    sourceManifest: {from: 'validateDsl4ExternalSourceManifest'},
    sourceFrontend: {from: 'createDsl4ProductionSourceFrontend'},
    controlProfile: 'production', // --control-profile production
    channel: 'bundled', // --channel bundled
    maxSourceBytes: 1, maxAssetFileBytes: 2, maxAssetFiles: 3, maxTotalAssetBytes: 4,
    featureFlags: {dsl4NarrativeControl: true, dsl4ActionMacros: false, dsl4LocalizedStory: true},
    historyNavigationAvailable: true, // --history-navigation-available
    replaceExisting: true, // --replace-existing
    embeddedSourceDocuments: true, // --embedded-source-documents
    runtimeExtensionSource: 'runtime',
    fileSystem: {from: 'createDsl4MemoryFileSystem'},
  });
  // --source tekona.k4.yml（マニフェストなし）
  assert.deepEqual(calls.validateDsl4ExternalSourceManifest, [{formatVersion: 1, mode: 'external', sourceId: 'main', path: 'tekona.k4.yml'}]);
  assert.deepEqual(calls.createDsl4ProductionSourceFrontend, [{schema: true}, {
    actionMacrosEnabled: false, narrativeControlEnabled: true, localizedStoryEnabled: true, limits: {maxCanonicalSourceBytes: 1},
  }]);
  assert.deepEqual(calls.createDsl4MemoryFileSystem, [files]);
  assert.deepEqual(await poseNetBundle({network: 'allowed'}), {from: 'createDsl4PoseNetRemoteDescriptor'});
  await assert.rejects(poseNetBundle({network: 'forbidden'}), Ws40BuildError);
});

test('生成の失敗を日本語にし、モデルの誤りはTMの工程（「モデル」を含む）、絵の誤りは取り込みの工程へ案内できる', () => {
  const message = (error: unknown) => japaneseBuildMessage(describeBuildError(error));
  const coded = (code: string, text: string, extra: Record<string, unknown> = {}) => Object.assign(new Error(text), {code, ...extra});
  assert.match(message(coded('WS40-MODEL-URL', 'WS40-MODEL-URL: the model URL must use https')), /モデルのURL/u);
  assert.match(message(new Ws40BuildError('WS40-KIME-PNG', 'x')), /^決めポーズの絵/u);
  assert.doesNotMatch(message(new Ws40BuildError('WS40-KIME-PNG', 'x')), /モデル|model/iu);
  assert.match(message(new Ws40BuildError('WS40-REJECTED-PNG', 'x')), /⑥.*B\. 発展.*2枚目.*断られたときのポーズの絵/u);
  assert.match(message(coded('WS40-SUITOR', 'unknown suitor')), /求婚者を選び直して/u);
  const schema = coded('K4-SCHEMA-001', 'Invalid story', {
    name: 'Dsl4BuildError', stage: 'dsl4-schema',
    diagnostics: [{message: 'must match https at /assets/ryoshi-model/source/url', path: '/assets/ryoshi-model'}],
  });
  assert.match(message(schema), /ポーズのモデル.*K4-SCHEMA-001: must match https/u);
  assert.match(message(coded('K4-IMAGE-NAME-002', 'Duplicate costume', {name: 'Sb3BuilderError'})), /^決めポーズの絵.*K4-IMAGE-NAME-002/u);
  assert.match(message(coded('K4-ASSET-001', 'Too many files', {name: 'Dsl4BuildError'})), /^台本を作品に組み立てられませんでした（K4-ASSET-001: Too many files）/u);
  assert.equal(message(new Error('テスト用の失敗')), 'テスト用の失敗');
  assert.equal(message(new Error('')), '原因の分からないエラーです。');
  const record = describeBuildError(Object.assign(new Error('x'), {diagnostics: [{at: 1n}]}));
  assert.equal(record.diagnostics, null, '複製できない診断は送らない');
});

test('同梱した App ./browser は npm 公開版の tarball から束ねたもので、SOURCE.json と ws40.lock.json に一致する', async (t) => {
  const vendored = await checkBrowserPin(vendorDirectory, storyRoot);
  if (!vendored) return t.skip('ws40.lock.json でブラウザ生成は無効');
  assert.equal(vendored.package, appPackage);
  assert.match(vendored.version, /^\d+\.\d+\.\d+$/u, '公開された安定版');
  assert.equal(vendored.export, './browser');
  const tarballName = `${appPackage.split('/')[1]}-${vendored.version}.tgz`;
  assert.equal(vendored.registry.tarball, `https://registry.npmjs.org/${appPackage}/-/${tarballName}`, 'npm レジストリの公開 tarball');
  assert.match(vendored.registry.integrity, /^sha512-[A-Za-z0-9+/]+={0,2}$/u);
  assert.match(vendored.registry.shasum, /^[a-f0-9]{40}$/u);
  assert.match(vendored.registry.tarballSha256, /^[a-f0-9]{64}$/u);
  assert.equal(vendored.build.entry, 'dist/browser/index.js');
  assert.match(vendored.build.tool, /^esbuild@\d+\.\d+\.\d+$/u);
  assert.deepEqual(Object.keys(vendored.files).sort(),
    ['LICENSE', 'THIRD_PARTY_LICENSES.txt', bundleFilename, runtimeFilename, 'package-lock.json'].sort());
  for (const [name, expected] of Object.entries(vendored.files) as [string, {size: number; sha256: string}][]) {
    const bytes = await readFile(path.join(vendorDirectory, name));
    assert.deepEqual({size: bytes.length, sha256: sha256(bytes)}, expected, `${name} の sha256 が SOURCE.json と一致する`);
  }
  for (const name of Object.keys(vendored.build.bundledPackages)) assert.match(name, /^node_modules\//u);
  assert.equal(lock.browserEntry.publishedVersion, vendored.version, 'ws40.lock.json が同梱した版を固定する');
});

test('App ./browser を同梱していなければ、材料も再生ページも置かない', async () => {
  const empty = await mkdtemp(path.join(os.tmpdir(), 'ws40-no-vendor-'));
  try {
    const outputDirectory = path.join(empty, 'out');
    const vendor = path.join(empty, 'site/ws40/vendor/kamishibai-app-browser');
    const story = path.join(empty, 'stories/tekona');
    const pin = (publishedVersion: string | null) => writeFile(path.join(story, 'ws40/ws40.lock.json'),
      JSON.stringify({browserEntry: {...browserPin(), publishedVersion}}));
    await mkdir(path.join(story, 'ws40'), {recursive: true});
    await pin(null);
    for (const dir of ['build', 'player', 'vendor/kamishibai-app-browser'])
      await mkdir(path.join(outputDirectory, dir), {recursive: true});
    assert.deepEqual(await stageWs40Builder({projectRoot: empty, packageRoot: empty, outputDirectory}), {available: false});
    for (const dir of ['build', 'player', 'vendor/kamishibai-app-browser'])
      assert.equal(await exists(path.join(outputDirectory, dir)), false);
    await pin('4.0.96');
    await assert.rejects(checkBrowserPin(vendor, story), /differ from ws40.lock.json/u);
    await pin(null);
    await mkdir(vendor, {recursive: true});
    await writeFile(path.join(vendor, bundleFilename), 'unrecorded');
    await assert.rejects(checkBrowserPin(vendor, story), /missing or unexpected files/u);
  } finally {
    await rm(empty, {recursive: true, force: true});
  }
});

test('同梱した App ./browser で、Node でも実際に作品SB3を1つ組み立てられる', {timeout: 120_000}, async (t) => {
  const base = path.join(projectRoot, lock.base.path);
  if (lock.browserEntry.publishedVersion === null) return t.skip('ws40.lock.json でブラウザ生成は無効');
  assert(await exists(base), '土台SB3がありません。pnpm fetch:inputs を実行してください。');
  const baseSb3Bytes = new Uint8Array(await readFile(base));
  assert.equal(sha256(baseSb3Bytes), lock.base.sha256);
  const app = await import(path.join(vendorDirectory, bundleFilename));
  const kime = rehearsalKimePng(config.kimeImage.width);
  const {bytes, summary} = await buildWs40Sb3({
    app,
    ws40StoryModules,
    materials: {
      baseSb3Bytes,
      storyText: source,
      config,
      workshop,
      storyFiles: Object.fromEntries(await Promise.all(ws40StoryFiles.map(async (name: string) =>
        [name, new Uint8Array(await readFile(path.join(storyRoot, name)))]))),
      runtimeExtensionSource: await readFile(path.join(vendorDirectory, runtimeFilename), 'utf8'),
    },
    request: {suitorId: 'hataori', kimePng: new Blob([kime], {type: 'image/png'}), modelUrl: model, mode: 'scene'},
  });
  assert.deepEqual(summary.recognised, ['hataori:Hataori:kime']);
  const {project} = app.readSb3(bytes);
  const asset = project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4.assets.files
    .find((file: {assetId: string}) => file.assetId === 'hataori-kime');
  assert.equal(asset?.data, Buffer.from(kime).toString('base64'));
  assert(JSON.stringify(project).includes(model));
});

test('別の求婚者の画像が壊れている場合は人物名と取り込み先を案内する', async () => {
  const png = new Blob([rehearsalKimePng(config.kimeImage.width, 0x204020ff)]);
  for (const [field, expected] of [['kimePng', /決めポーズの絵/u], ['rejectedPng', /B\. 発展.*2枚目/u]] as const) {
    await assert.rejects(buildWs40Sb3({
      app: {}, ws40StoryModules, materials: {storyText: source, config, workshop},
      request: {suitorId: 'sato', mode: 'full', modelUrl: '', kimePng: png,
        participants: [{suitorId: 'ryoshi', modelUrl: '', kimePng: png, [field]: new Blob(['bad'])}]}
    }), (error: unknown) => {
      const record = describeBuildError(error);
      assert.equal(record.code, 'WS40-ROSTER-PNG');
      assert.match(japaneseBuildMessage(record), /②.*入江の漁師.*⑥/u);
      assert.match(japaneseBuildMessage(record), expected);
      return true;
    });
  }
});

test('発展：全8人の絵と別々のモデルを1つのSB3に保存する', {timeout: 120_000}, async (t) => {
  if (lock.browserEntry.publishedVersion === null) return t.skip('ws40.lock.json でブラウザ生成は無効');
  const baseSb3Bytes = new Uint8Array(await readFile(path.join(projectRoot, lock.base.path)));
  assert.equal(sha256(baseSb3Bytes), lock.base.sha256);
  const app = await import(path.join(vendorDirectory, bundleFilename));
  const width = config.kimeImage.width;
  const entries = config.suitors.map(({id}: {id: string}, i: number) => ({
    suitorId: id,
    kimePng: new Blob([rehearsalKimePng(width, 0x302020ff + i * 256)], {type: 'image/png'}),
    rejectedPng: new Blob([rehearsalKimePng(width, 0x204020ff + i * 256)], {type: 'image/png'}),
    modelUrl: `https://teachablemachine.withgoogle.com/models/Test${i}/`,
  }));
  const {bytes, summary} = await buildWs40Sb3({
    app, ws40StoryModules,
    materials: {baseSb3Bytes, storyText: source, config, workshop,
      storyFiles: Object.fromEntries(await Promise.all(ws40StoryFiles.map(async (name: string) =>
        [name, new Uint8Array(await readFile(path.join(storyRoot, name)))]))),
      runtimeExtensionSource: await readFile(path.join(vendorDirectory, runtimeFilename), 'utf8')},
    request: {...entries[0], mode: 'full', participants: entries.slice(1)},
  });
  assert.equal(summary.recognised.length, 16);
  const {project} = app.readSb3(bytes);
  const files = project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4.assets.files;
  for (const person of entries) {
    assert(JSON.stringify(project).includes(person.modelUrl));
    for (const [pose, image] of [['kime', person.kimePng], ['rejected', person.rejectedPng]] as const) {
      const asset = files.find((file: {assetId: string}) => file.assetId === person.suitorId + '-' + pose);
      assert.equal(asset?.data, Buffer.from(await image.arrayBuffer()).toString('base64'), person.suitorId + ':' + pose);
    }
  }
});

test('ブラウザ生成の固定版は指定タグで照合し、ドラフト・プレリリース・別タグを拒否する', async () => {
  for (const overrides of [{draft: true}, {prerelease: true}, {tag_name: 'v4.0.97'}]) {
    let url = '';
    await assert.rejects(resolveAppRelease({
      pinnedVersion: '4.0.96',
      fetchImplementation: async (request) => {
        url = request;
        return Response.json({tag_name: 'v4.0.96', draft: false, prerelease: false, published_at: '2026-01-01', ...overrides});
      },
    }), /No published DSL|Expected a stable App|tag differs/u);
    assert.equal(url, 'https://api.github.com/repos/kubohiroya/turbowarp-kamishibai-app/releases/tags/v4.0.96');
  }
});

test('ブラウザ生成の有効時は固定コミットと配布ファイルのハッシュも照合する', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ws40-pin-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const directory = path.join(root, 'vendor');
  const version = '4.0.96';
  const commit = 'a'.repeat(40);
  const tarballSha256 = 'b'.repeat(64);
  await mkdir(directory);
  await mkdir(path.join(root, 'ws40'));
  const files: Record<string, {size: number; sha256: string}> = {};
  for (const name of [bundleFilename, runtimeFilename, 'LICENSE', 'THIRD_PARTY_LICENSES.txt', 'package-lock.json']) {
    await writeFile(path.join(directory, name), name);
    files[name] = {size: Buffer.byteLength(name), sha256: sha256(name)};
  }
  await writeFile(path.join(directory, 'SOURCE.json'), JSON.stringify({
    package: appPackage, export: './browser', version, files, release: {version, commit}, registry: {tarballSha256},
  }));
  const pin = (hash: string) => writeFile(path.join(root, 'ws40/ws40.lock.json'), JSON.stringify({
    browserEntry: {package: appPackage, export: './browser', publishedVersion: version, commit: hash, tarballSha256},
  }));
  await pin('c'.repeat(40));
  await assert.rejects(checkBrowserPin(directory, root), /differ from ws40.lock.json/u);
  await pin(commit);
  assert.equal((await checkBrowserPin(directory, root))?.release.commit, commit);
  await writeFile(path.join(directory, bundleFilename), 'changed');
  await assert.rejects(checkBrowserPin(directory, root), /differs from SOURCE.json/u);
});

test('教材の学習画面を求婚者とコースで分離し、モデルのみをSB3材料として扱う', async () => {
  const labels = ['stand', 'kime'];
  const url = new URL(localTrainerURL('ryoshi', labels, 'https://example.test'));
  assert.equal(url.pathname, '/teachable-machine-training/pose.html');
  assert.equal(url.searchParams.get('profile'), 'kyozai');
  assert.equal(url.searchParams.get('classes'), 'stand,kime');
  assert.notEqual(url.searchParams.get('session'), new URL(localTrainerURL('ryoshi', ['stand', 'kime', 'rejected'], url.origin)).searchParams.get('session'));
  assert.notEqual(url.searchParams.get('session'), new URL(localTrainerURL('gunji', labels, url.origin)).searchParams.get('session'));
  const inputs = [
    new File([JSON.stringify({modelTopology: {}, weightsManifest: [{paths: ['weights.bin']}]})], 'model.json'),
    new File([JSON.stringify({labels})], 'metadata.json'),
    new File([Uint8Array.of(1, 2, 3)], 'weights.bin'),
  ];
  await assert.rejects(packPoseModel(inputs, ['kime', 'stand']), /順番/u);
  await assert.rejects(packPoseModel([...inputs, new File(['sample'], 'project.json')], labels), /3ファイル/u);
  const modelZip = await packPoseModel(inputs, labels);
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await modelZip.arrayBuffer()))).sort(), ['metadata.json', 'model.json', 'weights.bin']);
  const options = storyModuleOptions({suitorId: 'ryoshi', modelUrl: '', modelZip, mode: 'scene'}, {config, workshop});
  const result = ws40StoryModules(source, config, options);
  const story = compose(result.files, result.entryPath);
  const suitor = config.suitors.find(({id}) => id === 'ryoshi');
  assert.equal(story.assets[suitor.model].file, 'ws40/model.zip');
  assert.equal(story.assets[suitor.model].source, undefined);
  assert.equal(story.assets[suitor.model].delivery, 'embedded');
  assert.deepEqual(result.summary.recognised, ['ryoshi:Ryoshi:kime']);
  const session = url.searchParams.get('session')!;
  const exported = new Blob([zipSync(Object.fromEntries([
    [`${session}/project.json`, new TextEncoder().encode('synthetic private training samples')],
    ...Object.entries(unzipSync(new Uint8Array(await modelZip.arrayBuffer()))).map(([name, data]) => [`${session}/${name}`, data]),
  ]))]);
  const registered = await extractTrainerModel(exported, session, labels);
  assert.deepEqual(Object.keys(unzipSync(new Uint8Array(await registered.arrayBuffer()))).sort(), ['metadata.json', 'model.json', 'weights.bin']);

  const baseSb3Bytes = new Uint8Array(await readFile(path.join(projectRoot, lock.base.path)));
  assert.equal(sha256(baseSb3Bytes), lock.base.sha256);
  const app = await import(path.join(vendorDirectory, bundleFilename));
  const built = await buildWs40Sb3({app, ws40StoryModules,
    materials: {baseSb3Bytes, storyText: source, config, workshop,
      storyFiles: Object.fromEntries(await Promise.all(ws40StoryFiles.map(async name =>
        [name, new Uint8Array(await readFile(path.join(storyRoot, name)))]))),
      runtimeExtensionSource: await readFile(path.join(vendorDirectory, runtimeFilename), 'utf8')},
    request: {suitorId: 'ryoshi', modelUrl: '', modelZip: registered, mode: 'scene',
      kimePng: new Blob([rehearsalKimePng(config.kimeImage.width)], {type: 'image/png'})}});
  const {project} = app.readSb3(built.bytes);
  const assets = project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4.assets;
  const modelAssets = assets.files.filter(file => file.assetId === suitor.model);
  assert.equal(modelAssets.length, 3);
  assert(modelAssets.some(file => file.data === 'AQID'), 'synthetic weights must be present in the reopened SB3');
  assert(!JSON.stringify(assets).includes('synthetic private training samples'));

});

test('姿勢学習ページは pose.html を優先し、未配信のときだけ旧入口に戻る', async () => {
  const origin = 'https://example.test';
  const fetchWithStatus = (status: number) => async (url: URL, options: RequestInit) => {
    assert.equal(url.href, origin + '/teachable-machine-training/pose.html');
    assert.equal(options.method, 'HEAD');
    assert.equal(options.redirect, 'error');
    assert.equal(options.cache, 'no-store');
    return new Response(null, {status});
  };
  assert.equal(await resolvePoseTrainerPath(origin, {fetchPage: fetchWithStatus(200)}), '/teachable-machine-training/pose.html');
  for (const status of [404, 410]) {
    assert.equal(await resolvePoseTrainerPath(origin, {fetchPage: fetchWithStatus(status)}), '/teachable-machine-training/');
  }
  for (const status of [403, 503]) {
    await assert.rejects(resolvePoseTrainerPath(origin, {fetchPage: fetchWithStatus(status)}), /unavailable/u);
  }
});
