// 40分ワークショップ（ws40）の各モードを、公開版Appの build-dsl4 で実際にSB3へ生成して確かめる。
//
// 台本は ws40.js（既存の台本と分割を使うアダプター）、ベースは ws40.lock.json が記録する
// 公開済みの tekona-workshop-4.0.sb3、CLI は app-release.json が固定する版。出力は .tmp/ws40 にだけ書き、
// 公開物・lockは変えない。ブラウザの buildDsl4RuntimeComponent にも同じ文書の組を渡せる。
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {deflateSync} from 'node:zlib';

import {strFromU8, unzipSync} from 'fflate';
import {parse} from 'yaml';

import {appRuntimeIdentity, readAppRelease, vendoredExtensionsDirectory} from './app-dependency.ts';
import {assertWs40Lock, ws40LockPath} from './tekona-ws40-lock.ts';
import {appCheckoutDirectory, resolveAppCheckout} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-checkout';
import {buildPackagedWeb} from '@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web';
import {tekonaWebConfig} from './build-tekona.ts';
import {tekonaStoryRoot as storyRoot} from 'turbowarp-kamishibai-samples-tekona';
import {ws40StoryFiles, ws40StoryModules, checkWs40Suitors} from 'turbowarp-kamishibai-samples-tekona/ws40';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const rehearsalRoot = path.join(projectRoot, '.tmp/ws40');
const sampleModelUrl = 'https://example.invalid/ws40-rehearsal-model/';

/** A plain 720x720 PNG, the size stick-figure-draw exports, standing in for a participant's kime. */
export function rehearsalKimePng(size = 720, color = 0x202020ff): Buffer {
  const crcTable = Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  const rows = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // A dark stick figure: a vertical body line and a head, on transparency.
      const onBody = Math.abs(x - size / 2) < 6 && y > size * 0.3 && y < size * 0.85;
      const onHead = Math.abs(Math.hypot(x - size / 2, y - size * 0.22) - size * 0.08) < 6;
      if (onBody || onHead) rows.writeUInt32BE(color, y * (size * 4 + 1) + 1 + x * 4);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export async function buildWs40({suitorIds, web = () => false, outputRoot = rehearsalRoot}: {
  outputRoot?: string;
  suitorIds?: string[];
  /** Package these builds as the offline Web player too, for playback checks. */
  web?: (name: string) => boolean;
} = {}) {
  // Everything below follows ws40.lock.json; a stale record stops here, before anything is built.
  await assertWs40Lock();
  const lock = JSON.parse(await readFile(ws40LockPath, 'utf8')) as {base: {path: string; size: number; sha256: string}};
  const release = await readAppRelease(storyRoot);
  const defaults = await readAppRelease();
  // The same App resolution as build-tekona.ts: Tekona's own pin, from its own checkout when it differs.
  const tekonaAppRoot = release.commit === defaults.commit ? undefined : (
    process.env.TURBOWARP_KAMISHIBAI_TEKONA_APP_ROOT ??
    path.join(projectRoot, '.tmp/turbowarp-kamishibai-app-tekona')
  );
  const builder = resolveAppCheckout(tekonaAppRoot ?? appCheckoutDirectory(projectRoot), {runtime: appRuntimeIdentity(release)});
  const appVersion = JSON.parse(await readFile(path.join(builder.root, 'package.json'), 'utf8')).version;
  assert.equal(appVersion, release.version, 'The ws40 build uses the App release pinned for Tekona.');

  const basePath = path.join(projectRoot, lock.base.path);
  const base = await readFile(basePath);
  assert.equal(base.length, lock.base.size, 'Run pnpm fetch:inputs: the workshop base differs from ws40.lock.json.');
  assert.equal(createHash('sha256').update(base).digest('hex'), lock.base.sha256,
    'Run pnpm fetch:inputs: the workshop base differs from ws40.lock.json.');

  const source = await readFile(path.join(storyRoot, 'tekona.k4.yml'), 'utf8');
  const config = JSON.parse(await readFile(path.join(storyRoot, 'ws40/suitors.json'), 'utf8'));
  const workshop = JSON.parse(await readFile(path.join(storyRoot, 'workshop.config.json'), 'utf8'));
  assert.deepEqual(checkWs40Suitors(config, source, await readFile(path.join(storyRoot, 'project-assets-dsl4.yml'), 'utf8')), []);

  const kime = rehearsalKimePng(config.kimeImage.width);
  const story = parse(source);
  const selected = (config.suitors as {id: string; selectable: boolean}[])
    .filter(({id, selectable}) => selectable && (!suitorIds || suitorIds.includes(id)));
  const jobs: {name: string; options: Parameters<typeof ws40StoryModules>[2]}[] = [
    {name: 'appreciation', options: {mode: 'appreciation'}},
  ];
  for (const {id} of selected) {
    const kimeFile = config.kimeImage.file;
    jobs.push(
      {name: `full-${id}`, options: {mode: 'full', suitorId: id, kimeFile, modelUrl: sampleModelUrl}},
      {name: `scene-${id}`, options: {mode: 'scene', suitorId: id, kimeFile, modelUrl: sampleModelUrl}},
      // The fallback: no model, so the kime recognition stays off and nothing waits.
      {name: `full-${id}-fallback`, options: {mode: 'full', suitorId: id, kimeFile}},
      {name: `scene-${id}-fallback`, options: {mode: 'scene', suitorId: id, kimeFile}},
    );
  }

  if (outputRoot === rehearsalRoot) await rm(outputRoot, {recursive: true, force: true});
  // The localized CLI retains the base runtime, including its pose preload
  // capability. Prepare that base once with the regular narrative build.
  await mkdir(outputRoot, {recursive: true});
  const playbackBase = path.join(outputRoot, 'playback-base.sb3');
  execFileSync(process.execPath, [
    builder.cli, 'build-dsl4', '--embedded-source-documents',
    '--base', basePath, '--project-root', storyRoot, '--source', 'tekona.k4.yml',
    '--output', playbackBase, '--control-profile', 'production',
    '--history-navigation-available', '--channel', 'bundled', '--replace-existing',
  ]);
  const results = [];
  for (const job of jobs) {
    const root = path.join(outputRoot, job.name);
    const {files, entryPath, summary} = ws40StoryModules(source, config, {...job.options, switches: workshop.sceneSwitches});
    for (const [name, text] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, name)), {recursive: true});
      await writeFile(path.join(root, name), text);
    }
    for (const asset of ws40StoryFiles) {
      await mkdir(path.dirname(path.join(root, asset)), {recursive: true});
      await copyFile(path.join(storyRoot, asset), path.join(root, asset));
    }
    if (job.options?.kimeFile) {
      await mkdir(path.dirname(path.join(root, job.options.kimeFile)), {recursive: true});
      await writeFile(path.join(root, job.options.kimeFile), kime);
    }
    const output = path.join(outputRoot, `${job.name}.sb3`);
    execFileSync(process.execPath, [
      builder.cli, 'build-dsl4', '--embedded-source-documents', '--localized-story',
      '--base', playbackBase,
      '--project-root', root,
      '--source', entryPath,
      '--output', output,
      '--control-profile', 'production',
      '--history-navigation-available',
      '--channel', 'bundled',
      '--replace-existing',
    ], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
    const bytes = await readFile(output);
    const project = JSON.parse(strFromU8(unzipSync(bytes)['project.json']!)) as {
      targets: {name: string; costumes: {name: string; dataFormat: string; bitmapResolution?: number}[]}[];
    };
    const costumes = Object.fromEntries(project.targets.map(({name, costumes}) => [name, costumes]));
    let html: string | undefined;
    if (web(job.name)) {
      const directory = path.join(outputRoot, `${job.name}-web`);
      const packaged = await buildPackagedWeb({
        vendoredExtensionsDirectory,
        inputSb3Path: output,
        outputSampleDirectory: directory,
        rawWebConfig: tekonaWebConfig(story),
        enableSvgRenderCache: true,
      });
      assert.equal(packaged.enabled, true);
      html = path.join(directory, 'web-4.0/index.html');
    }
    results.push({name: job.name, size: bytes.length, summary, costumes, html});
  }
  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const only = process.argv.slice(2).filter((value) => !value.startsWith('--'));
  const webPattern = process.argv.find((value) => value.startsWith('--web='))?.slice('--web='.length);
  const results = await buildWs40({
    suitorIds: only.length ? only : undefined,
    web: webPattern ? (name) => new RegExp(webPattern, 'u').test(name) : undefined,
  });
  for (const {name, size, summary, html} of results)
    console.log(`${name}: ${size} bytes, scenes ${summary.scenes.length}, recognised ${summary.recognised.join(' ') || 'none'}${html ? `, web ${path.relative(projectRoot, html)}` : ''}`);
  await writeFile(path.join(rehearsalRoot, 'builds.json'), JSON.stringify(
    results.map(({name, size, summary, html}) => ({name, size, summary, html})), null, 2) + '\n');
}
