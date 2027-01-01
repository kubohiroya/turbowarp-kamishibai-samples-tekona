import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {unzipSync, strFromU8} from 'fflate';

import {withAppFavicon} from './app-favicon.ts';
import {projectRoot, vendoredExtensionsDirectory} from './app-dependency.ts';
import {buildPackagedWeb} from '@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web';
import type {WebConfig} from '@kubohiroya/turbowarp-kamishibai-work-tools/story-config';
import type {AppRelease} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-release';

export const webAppRoot = path.join(projectRoot, '.tmp/web-app');

export async function verifiedWebCli(release: AppRelease) {
  const git = (...args: string[]) => execFileSync('git', ['-C', webAppRoot, ...args], {encoding: 'utf8'}).trim();
  assert.equal(git('rev-parse', 'HEAD'), release.commit);
  assert.equal(git('status', '--porcelain', '--untracked-files=no'), '');
  assert.match(release.version, /^4\.0\.\d+$/u);
  const metadata = JSON.parse(await readFile(path.join(webAppRoot, 'release-metadata', release.version + '.json'), 'utf8'));
  assert.equal(metadata.sourceIdentity, release.sourceIdentity);
  assert.deepEqual(metadata.artifact, release.artifact);
  return path.join(webAppRoot, 'bin/turbowarp-kamishibai.mjs');
}

const sha256 = (data: Uint8Array) => createHash('sha256').update(data).digest('hex');

export async function buildRemoteWeb(
  inputSb3Path: string, outputSampleDirectory: string, config: WebConfig, release: AppRelease,
) {
  const pkg = JSON.parse(await readFile(path.join(webAppRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@kubohiroya/turbowarp-kamishibai-app');
  assert.equal(pkg.version, release.version);
  const archive = unzipSync(await readFile(inputSb3Path), {filter: file => file.name === 'project.json'});
  const project = JSON.parse(strFromU8(archive['project.json']!));
  const {parseDsl4RuntimeContract} = await import(pathToFileURL(path.join(webAppRoot, 'dist/dsl4/runtime-contract.js')).href);
  const contract = parseDsl4RuntimeContract(project.kamishibaiRuntime);
  assert.equal(contract.version, 'latest-compatible');
  assert.deepEqual(project.extensionURLs, {});
  const web = await buildPackagedWeb({
    vendoredExtensionsDirectory,
    inputSb3Path, outputSampleDirectory, enableSvgRenderCache: true,
    rawWebConfig: {...config, allowedOnlineDependencies: [
      {urlPrefix: 'https://api.github.com/repos/kubohiroya/turbowarp-kamishibai-app/releases', purpose: '公開安定版の確認'},
      {urlPrefix: 'https://data.jsdelivr.com/v1/packages/npm/', purpose: 'サイズと SHA-256 の確認'},
      {urlPrefix: 'https://cdn.jsdelivr.net/npm/', purpose: '再生ランタイムの取得'},
    ]},
  });
  assert(web.enabled);
  assert.deepEqual(web.packager.projectExtensions, []);
  const {build} = createRequire(path.join(webAppRoot, 'package.json'))('esbuild');
  const bundle = await build({
    alias: {'kamishibai-web/runtime-adapter': path.join(webAppRoot, 'dist/runtime-adapter.js')},
    entryPoints: [fileURLToPath(new URL('./tekona-runtime.js', import.meta.url))],
    bundle: true, platform: 'browser', format: 'iife', globalName: 'tekonaRuntime',
    target: 'es2022', minify: true, write: false, legalComments: 'none',
  });
  // Bind the decoded SB3 before Packager 3.13.0 opens its zip for the VM and storage.
  const output = path.join(outputSampleDirectory, web.output.path);
  const shell = withAppFavicon(await readFile(output, 'utf8'));
  const hook = 'zip = await Scaffolding.JSZip.loadAsync(data);';
  assert.equal(shell.split(hook).length, 2, 'Packager project loader changed');
  const html = Buffer.from(shell.replace(hook, () => bundle.outputFiles[0]!.text +
    '\nzip = await Scaffolding.JSZip.loadAsync(await tekonaRuntime.bind(data));'));
  assert(html.length <= config.maxOutputBytes);
  await writeFile(output, html);
  await copyFile(new URL('../site/tekona-player-worker.js', import.meta.url),
    path.join(path.dirname(output), 'player-worker.js'));
  return {
    ...web,
    builder: {package: pkg.name, version: release.version, commit: release.commit, sourceIdentity: release.sourceIdentity},
    contract,
    output: {...web.output, size: html.length, sha256: sha256(html)},
  };
}
