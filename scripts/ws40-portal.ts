import {vendoredExtensionsDirectory} from './app-dependency.ts';
import {pinnedRuntime} from './release-runtime.ts';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {checkBrowserPin} from './ws40-vendor-app-browser.ts';
import {parseSuitors} from '../site/ws40/js/suitors.js';

/** #61 が作成する求婚者設定（契約3）。 */
export const ws40SuitorsRelativePath = 'stories/tekona/ws40/suitors.json';

export interface StageWs40PortalOptions {
  projectRoot: string;
  /** turbowarp-kamishibai-samples-tekona パッケージのルート */
  packageRoot: string;
  outputDirectory: string;
}

export interface StagedWs40Portal {
  suitorsSource: 'package';
  assets: string[];
}

// Both the page and the module worker must resolve imports without a CDN or an import map.
async function stageWorkshopModules(outputDirectory: string) {
  const source = path.dirname(fileURLToPath(import.meta.resolve('@kubohiroya/turbowarp-kamishibai-ws/worker.js')));
  const target = path.join(outputDirectory, 'vendor/kamishibai-ws');
  await cp(source, target, {recursive: true});
  await copyFile(path.join(source, '../LICENSE'), path.join(target, 'LICENSE'));
  const zipPackage = path.join(path.dirname(fileURLToPath(import.meta.resolve('fflate'))), '..');
  const zipTarget = path.join(outputDirectory, 'vendor/fflate');
  await mkdir(zipTarget, {recursive: true});
  await copyFile(path.join(zipPackage, 'esm/browser.js'), path.join(zipTarget, 'browser.js'));
  await copyFile(path.join(zipPackage, 'LICENSE'), path.join(zipTarget, 'LICENSE'));
  const scripts = path.join(outputDirectory, 'js');
  for (const name of await readdir(scripts)) {
    if (!name.endsWith('.js')) continue;
    const file = path.join(scripts, name);
    const input = await readFile(file, 'utf8');
    const output = input.replace(/(from\s+['"])@kubohiroya\/turbowarp-kamishibai-ws\//gu, '$1../vendor/kamishibai-ws/')
      .replace(/(from\s+['"])fflate(?=['"])/gu, '$1../vendor/fflate/browser.js');
    if (output !== input) await writeFile(file, output);
  }
}

export async function stageWs40Portal({projectRoot, packageRoot, outputDirectory}: StageWs40PortalOptions): Promise<StagedWs40Portal> {
  const site = path.join(projectRoot, 'site');
  await mkdir(outputDirectory, {recursive: true});
  await cp(path.join(site, 'ws40'), outputDirectory, {recursive: true});
  await stageWorkshopModules(outputDirectory);
  const broker = process.env.WS40_IMAGE_BROKER_URL?.trim() || '';
  if (broker) {
    const url = new URL(broker);
    assert(url.protocol === 'https:' && url.pathname === '/api/ws40/image' && !url.username && !url.password && !url.search && !url.hash,
      'WS40_IMAGE_BROKER_URL must be a clean HTTPS /api/ws40/image URL');
  }
  await writeFile(path.join(outputDirectory, 'image-broker.json'), JSON.stringify({endpoint: broker || null}) + '\n');
  await Promise.all([
    copyFile(path.join(site, 'site-shell.css'), path.join(outputDirectory, 'site-shell.css')),
    copyFile(path.join(site, 'favicon.png'), path.join(outputDirectory, 'favicon.png')),
  ]);
  const text = await readFile(path.join(packageRoot, ws40SuitorsRelativePath), 'utf8');
  const {suitors} = parseSuitors(JSON.parse(text));
  await mkdir(path.join(outputDirectory, 'data'), {recursive: true});
  await writeFile(path.join(outputDirectory, 'data/suitors.json'), text);
  // 画像のパスはパッケージ（packages/turbowarp-kamishibai-samples-tekona/）からの相対。kimeAsset などは台本の素材IDでパスではない。
  const assets = [...new Set(suitors.flatMap((suitor) =>
    [suitor.sourceImage, suitor.standImage, suitor.rejectedImage].filter((value): value is string => typeof value === 'string')))].sort();
  for (const asset of assets) {
    const normalized = path.posix.normalize(asset);
    if (path.posix.isAbsolute(normalized) || normalized.startsWith('../') || normalized !== asset) {
      throw new Error(`求婚者設定の画像パスが不正です: ${asset}`);
    }
    const target = path.join(outputDirectory, 'story-assets', normalized);
    await mkdir(path.dirname(target), {recursive: true});
    await copyFile(path.join(packageRoot, normalized), target);
  }
  return {suitorsSource: 'package', assets};
}

/** 作品をブラウザで生成する材料の置き場所（ポータルからの相対）。sb3-adapter.js の config と揃える。 */
export const ws40BuildDirectory = 'build';
export const ws40MaterialsFile = 'build/materials.json';
export const ws40PlayerFile = 'player/index.html';
const vendorAppBrowser = 'vendor/kamishibai-app-browser';

export interface Ws40MaterialFile {path: string; size: number; sha256: string}
export interface Ws40Materials {
  formatVersion: 1;
  app: {package: string; version: string; bundle: string; runtimeExtension: Ws40MaterialFile};
  base: Ws40MaterialFile;
  story: Ws40MaterialFile;
  suitors: Ws40MaterialFile;
  workshop: Ws40MaterialFile;
  storyAdapter: string;
  storyFiles: Record<string, Ws40MaterialFile>;
}

export interface StagedWs40Builder {
  available: boolean;
  appVersion?: string;
  bytes?: number;
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** A blank project for the player page: one white backdrop, no extensions, nothing to run. */
function blankSb3(zipSync: (files: Record<string, Uint8Array>) => Uint8Array) {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360" viewBox="0 0 480 360"><rect width="480" height="360" fill="#ffffff"/></svg>');
  const md5 = createHash('md5').update(svg).digest('hex');
  const project = {
    targets: [{
      isStage: true, name: 'Stage', variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {},
      currentCostume: 0,
      costumes: [{name: 'backdrop1', dataFormat: 'svg', assetId: md5, md5ext: `${md5}.svg`, rotationCenterX: 240, rotationCenterY: 180}],
      sounds: [], volume: 100, layerOrder: 0, tempo: 60, videoTransparency: 50, videoState: 'on', textToSpeechLanguage: null,
    }],
    monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: ''},
  };
  return zipSync({'project.json': Buffer.from(JSON.stringify(project)), [`${md5}.svg`]: svg});
}

/**
 * 作品をブラウザで生成・試演する材料を公開ディレクトリへ置く（stageWs40Portal の後に呼ぶ）。
 *
 * - 生成：vendor/kamishibai-app-browser（npm公開版の ./browser。SOURCE.json で照合）がなければ置かない。
 *   そのときポータルは「まだ作品をつくれない」と案内する。
 * - 材料：ws40.lock.json が記録する土台SB3・台本・設定・台本が読むファイルを、記録と照合して build/ へ複製し、
 *   #61 の ws40.js（yaml を含めて束ねる）を build/ws40-story.js にする。一覧は build/materials.json。
 * - 試演：作品を読み込ませる空の再生ページ player/index.html を、手児奈のWeb版と同じ設定（Packager・
 *   CSS・音の解除）で作る。公開中の手児奈のWeb版は本編を埋め込み、旧版のランタイムを焼き込んでいるため使わない。
 */
export async function stageWs40Builder({projectRoot, packageRoot, outputDirectory}: StageWs40PortalOptions): Promise<StagedWs40Builder> {
  const vendor = path.join(projectRoot, 'site/ws40', vendorAppBrowser);
  const source = await checkBrowserPin(vendor, path.join(packageRoot, 'stories/tekona'));
  if (!source) {
    for (const directory of [vendorAppBrowser, ws40BuildDirectory, path.dirname(ws40PlayerFile)])
      await rm(path.join(outputDirectory, directory), {recursive: true, force: true});
    return {available: false};
  }

  // Everything the build reads is what ws40.lock.json records, and the lock pins this browser entry.
  const {assertWs40Lock, ws40LockPath} = await import('./tekona-ws40-lock.ts');
  await assertWs40Lock();
  const lock = JSON.parse(await readFile(ws40LockPath, 'utf8')) as {
    base: {path: string; size: number; sha256: string};
    sources: {path: string; size: number; sha256: string}[];
  };

  const build = path.join(outputDirectory, ws40BuildDirectory);
  await rm(build, {recursive: true, force: true});
  await mkdir(build, {recursive: true});
  let total = 0;
  const place = async (from: string, to: string, expected: {size: number; sha256: string}, label: string) => {
    const bytes = await readFile(from);
    assert.deepEqual({size: bytes.length, sha256: sha256(bytes)}, {size: expected.size, sha256: expected.sha256},
      `${label} differs from ws40.lock.json${label === lock.base.path ? '; run pnpm fetch:inputs' : ''}.`);
    await mkdir(path.dirname(path.join(outputDirectory, to)), {recursive: true});
    await writeFile(path.join(outputDirectory, to), bytes);
    total += bytes.length;
    return {path: to, size: bytes.length, sha256: expected.sha256};
  };
  const recorded = (name: string) => {
    const entry = lock.sources.find((item) => item.path === name);
    assert(entry, `ws40.lock.json does not record ${name}`);
    return entry;
  };
  const story = 'stories/tekona/';
  const {ws40StoryFiles} = await import('turbowarp-kamishibai-samples-tekona/ws40');
  const storyFiles: Record<string, Ws40MaterialFile> = {};
  for (const name of ws40StoryFiles)
    storyFiles[name] = await place(path.join(packageRoot, story, name), `${ws40BuildDirectory}/story/${name}`, recorded(story + name), story + name);
  const materials: Ws40Materials = {
    formatVersion: 1,
    app: {
      package: source.package,
      version: source.version,
      bundle: `${vendorAppBrowser}/kamishibai-app-browser.js`,
      runtimeExtension: {
        path: `${vendorAppBrowser}/dsl4-narrative-playback-runtime-extension.js`,
        ...source.files['dsl4-narrative-playback-runtime-extension.js']!,
      },
    },
    base: await place(path.join(projectRoot, lock.base.path), `${ws40BuildDirectory}/${path.basename(lock.base.path)}`, lock.base, lock.base.path),
    story: await place(path.join(packageRoot, story, 'tekona.k4.yml'), `${ws40BuildDirectory}/story/tekona.k4.yml`, recorded(`${story}tekona.k4.yml`), `${story}tekona.k4.yml`),
    suitors: await place(path.join(packageRoot, ws40SuitorsRelativePath), `${ws40BuildDirectory}/story/ws40/suitors.json`, recorded(ws40SuitorsRelativePath), ws40SuitorsRelativePath),
    workshop: await place(path.join(packageRoot, story, 'workshop.config.json'), `${ws40BuildDirectory}/story/workshop.config.json`, recorded(`${story}workshop.config.json`), `${story}workshop.config.json`),
    storyAdapter: `${ws40BuildDirectory}/ws40-story.js`,
    storyFiles,
  };

  // #61 の台本アダプターを、記録と同じ ws40.js・source-modules-core.js から yaml ごと1つのモジュールに束ねる。
  for (const name of ['ws40.js', 'source-modules-core.js', 'localization.js', 'stories/tekona/subtitles.json']) {
    const bytes = await readFile(path.join(packageRoot, name));
    assert.equal(sha256(bytes), recorded(name).sha256, `${name} differs from ws40.lock.json.`);
  }
  const {build: bundle} = await import('vite');
  const bundled = await bundle({
    configFile: false,
    logLevel: 'silent',
    root: packageRoot,
    build: {
      write: false,
      minify: false,
      reportCompressedSize: false,
      lib: {entry: path.join(packageRoot, 'ws40.js'), formats: ['es'], fileName: () => 'ws40-story.js'},
    },
  });
  const [output] = (Array.isArray(bundled) ? bundled[0]! : bundled as {output: {code?: string}[]}).output;
  assert(output?.code, 'Could not bundle ws40.js');
  await writeFile(path.join(outputDirectory, materials.storyAdapter), output.code);
  const playback = pinnedRuntime(source.version, 'playback');
  assert.equal(materials.app.runtimeExtension.sha256, playback.sha256);
  await writeFile(path.join(outputDirectory, ws40MaterialsFile), JSON.stringify(materials, null, 2) + '\n');

  // 試演用の再生ページ。作品は sb3-adapter.js が Scratch.vm.loadProject で読み込ませる。
  const [{buildPackagedWeb}, {tekonaWebConfig}, {zipSync}, {parse}] = await Promise.all([
    import('@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web'), import('./build-tekona.ts'), import('fflate'), import('yaml'),
  ]);
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'ws40-player-'));
  try {
    const blank = path.join(temporary, 'ws40-player.sb3');
    await writeFile(blank, blankSb3(zipSync));
    const config = tekonaWebConfig(parse(await readFile(path.join(packageRoot, story, 'tekona.k4.yml'), 'utf8')));
    const player = await buildPackagedWeb({
      vendoredExtensionsDirectory,
      inputSb3Path: blank,
      outputSampleDirectory: temporary,
      rawWebConfig: {
        ...config,
        outputDirectory: 'player',
        packager: {...config.packager, options: {...config.packager.options, app: {windowTitle: '真間の手児奈 試演 | 40分ワークショップ'}}},
      },
      enableSvgRenderCache: true,
    });
    assert.equal(player.enabled, true);
    await mkdir(path.join(outputDirectory, path.dirname(ws40PlayerFile)), {recursive: true});
    await copyFile(path.join(temporary, 'player/index.html'), path.join(outputDirectory, ws40PlayerFile));
  } finally {
    await rm(temporary, {recursive: true, force: true});
  }
  return {available: true, appVersion: source.version, bytes: total};
}
