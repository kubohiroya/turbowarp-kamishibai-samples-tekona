// 40分WSポータルが作品をブラウザで生成するための App のブラウザ向けエントリー（./browser）を、
// npm に公開された版の tarball から束ね直して site/ws40/vendor/kamishibai-app-browser/ に置く。
//
//   node scripts/ws40-vendor-app-browser.ts --version 4.0.96   公開版から束ねて書き出す
//   node scripts/ws40-vendor-app-browser.ts --check             記録（SOURCE.json）どおりに再現できるか確かめる
//
// 束ねる対象は tarball の dist/browser/index.js と、それが読み込む npm パッケージだけ。各パッケージの版は
// 同じ場所の package-lock.json に固定し、2回目以降は npm ci でその版を入れて同じバイト列になることを確かめる。
// 作品に埋め込むランタイム（./browser/dsl4-narrative-playback-runtime-extension.js）は tarball から
// そのまま複製する。未公開の main やローカルの dist からは書き出さない（AGENTS.md：未公開版を使わない）。
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const run = promisify(execFile);
const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const appPackage = '@kubohiroya/turbowarp-kamishibai-app';
export const vendorDirectory = path.join(projectRoot, 'site/ws40/vendor/kamishibai-app-browser');
/** The esbuild that bundles it; the App's own e2e test bundles the browser entry with the same. */
export const esbuildVersion = '0.28.2';
export const bundleFilename = 'kamishibai-app-browser.js';
export const runtimeFilename = 'dsl4-narrative-playback-runtime-extension.js';
const entry = 'dist/browser/index.js';
const runtimeEntry = 'dist/builder/generated/dsl4-narrative-playback-runtime-extension.js';
export const esbuildOptions = Object.freeze({
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  keepNames: true,
  charset: 'utf8',
  legalComments: 'none',
  sourcemap: false,
});

export interface VendoredAppBrowserSource {
  package: string;
  version: string;
  export: './browser';
  registry: {tarball: string; integrity: string; shasum: string; tarballSha256: string};
  build: {
    tool: string;
    command: string;
    options: typeof esbuildOptions;
    entry: string;
    inputs: Record<string, {size: number; sha256: string}>;
    /** Bundled npm packages by install path, as package-lock.json resolves them. */
    bundledPackages: Record<string, {version: string; license: string}>;
  };
  runtimeExtension: {export: string; from: string};
  files: Record<string, {size: number; sha256: string}>;
}

const sha256 = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const record = (bytes: Uint8Array | string) => ({size: Buffer.byteLength(bytes), sha256: sha256(bytes)});

async function npm(args: string[], cwd: string) {
  const {stdout} = await run('npm', args, {cwd, maxBuffer: 64 * 1024 * 1024, env: {...process.env, npm_config_update_notifier: 'false'}});
  return stdout;
}

/** The published tarball's registry record, or undefined while the version is not on npm. */
export async function publishedDist(version: string) {
  try {
    const out = await npm(['view', `${appPackage}@${version}`, 'dist', '--json'], os.tmpdir());
    if (!out.trim()) return undefined;
    return JSON.parse(out) as {tarball: string; integrity: string; shasum: string};
  } catch {
    return undefined;
  }
}

function packageName(specifier: string) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]!;
}

async function licenseText(directory: string) {
  const names = (await readdir(directory)).filter((name) => /^(licen[cs]e|copying)(\.|$)/iu.test(name)).sort();
  assert(names.length > 0, `No license file in ${directory}`);
  return readFile(path.join(directory, names[0]!), 'utf8');
}

/**
 * Bundle the published version. `lock` (the package-lock.json of an earlier run) fixes the npm packages
 * the bundle takes in; without it the App's own dependency ranges decide and the new lock records them.
 */
export async function buildVendoredAppBrowser(version: string, lock?: string) {
  const dist = await publishedDist(version);
  assert(dist, `${appPackage}@${version} is not published on npm; the portal vendors published versions only.`);
  const work = await mkdtemp(path.join(os.tmpdir(), 'ws40-app-browser-'));
  try {
    // The tarball, checked against the registry's record.
    const [packed] = JSON.parse(await npm(['pack', `${appPackage}@${version}`, '--json', '--pack-destination', work], work)) as
      {filename: string; integrity: string; shasum: string}[];
    assert(packed);
    assert.equal(packed.integrity, dist.integrity, 'npm pack integrity differs from the registry');
    assert.equal(packed.shasum, dist.shasum, 'npm pack shasum differs from the registry');
    const tarball = await readFile(path.join(work, path.basename(packed.filename)));
    await run('tar', ['-xzf', path.join(work, path.basename(packed.filename)), '-C', work]);
    const appRoot = path.join(work, 'package');
    const manifest = JSON.parse(await readFile(path.join(appRoot, 'package.json'), 'utf8')) as {
      version: string; license: string; exports: Record<string, unknown>; dependencies: Record<string, string>;
    };
    assert.equal(manifest.version, version);
    assert(manifest.exports['./browser'], `${appPackage}@${version} has no ./browser export`);
    assert.equal(manifest.exports['./browser/dsl4-narrative-playback-runtime-extension.js'], `./${runtimeEntry}`);

    // esbuild itself, at the recorded version, apart from what is bundled.
    const tools = path.join(work, 'tools');
    await mkdir(tools);
    await writeFile(path.join(tools, 'package.json'), JSON.stringify({private: true, dependencies: {esbuild: esbuildVersion}}));
    await npm(['install', '--no-audit', '--no-fund', '--no-package-lock'], tools);
    const esbuild = await import(path.join(tools, 'node_modules/esbuild/lib/main.js')) as typeof import('esbuild');
    assert.equal(esbuild.version, esbuildVersion);

    // The packages the entry imports: every bare import that leaves the tarball, at the App's ranges.
    // package-lock.json (kept beside the bundle) pins what they resolve to, so a rebuild takes in the same files.
    const scan = await esbuild.build({
      absWorkingDir: work, entryPoints: [path.join(appRoot, entry)], bundle: true, write: false,
      format: 'esm', platform: 'browser', packages: 'external', metafile: true, logLevel: 'silent',
    });
    const direct = new Set<string>();
    for (const input of Object.values(scan.metafile.inputs))
      for (const imported of input.imports) if (imported.external) direct.add(packageName(imported.path));
    const dependencies = Object.fromEntries([...direct].sort().map((name) => {
      assert(manifest.dependencies[name], `${name} is imported by ./browser but not a dependency of the App`);
      return [name, manifest.dependencies[name]!];
    }));
    await writeFile(path.join(work, 'package.json'), JSON.stringify({name: 'ws40-app-browser-bundle', private: true, dependencies}, null, 2) + '\n');
    if (lock) {
      await writeFile(path.join(work, 'package-lock.json'), lock);
      await npm(['ci', '--no-audit', '--no-fund', '--ignore-scripts', '--omit=dev'], work);
    } else {
      await npm(['install', '--no-audit', '--no-fund', '--ignore-scripts', '--omit=dev'], work);
    }
    const packageLock = await readFile(path.join(work, 'package-lock.json'), 'utf8');

    const built = await esbuild.build({
      absWorkingDir: work,
      entryPoints: [path.join(appRoot, entry)],
      outfile: path.join(work, 'out', bundleFilename),
      write: false,
      metafile: true,
      logLevel: 'silent',
      ...esbuildOptions,
    } as Parameters<typeof esbuild.build>[0]);
    const bundle = built.outputFiles![0]!.contents;

    const inputs: Record<string, {size: number; sha256: string}> = {};
    const bundledPackages: Record<string, {version: string; license: string}> = {};
    const notices: string[] = [];
    for (const input of Object.keys(built.metafile!.inputs).sort()) {
      const file = path.join(work, input);
      if (input.startsWith('package/')) {
        inputs[input.slice('package/'.length)] = record(await readFile(file));
        continue;
      }
      const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//u.exec(input);
      assert(match, `Unexpected bundle input ${input}`);
      const directory = match[1]!;
      if (bundledPackages[directory]) continue;
      const own = JSON.parse(await readFile(path.join(work, directory, 'package.json'), 'utf8')) as {name: string; version: string; license: string};
      bundledPackages[directory] = {version: own.version, license: own.license};
      notices.push(`== ${own.name}@${own.version} (${own.license}) ==\n\n${(await licenseText(path.join(work, directory))).trim()}\n`);
    }
    const sortedPackages = Object.fromEntries(Object.entries(bundledPackages).sort(([a], [b]) => (a < b ? -1 : 1)));
    notices.sort();

    const runtime = await readFile(path.join(appRoot, runtimeEntry));
    const appLicense = await licenseText(appRoot);
    const thirdParty = `Packages bundled into ${bundleFilename} with ${appPackage}@${version}.\n\n${notices.join('\n')}`;
    const files: Record<string, Uint8Array | string> = {
      [bundleFilename]: bundle,
      [runtimeFilename]: runtime,
      LICENSE: appLicense,
      'THIRD_PARTY_LICENSES.txt': thirdParty,
      'package-lock.json': packageLock,
    };
    const source: VendoredAppBrowserSource = {
      package: appPackage,
      version,
      export: './browser',
      registry: {tarball: dist.tarball, integrity: dist.integrity, shasum: dist.shasum, tarballSha256: sha256(tarball)},
      build: {
        tool: `esbuild@${esbuildVersion}`,
        command: `node scripts/ws40-vendor-app-browser.ts --version ${version}`,
        options: esbuildOptions,
        entry,
        inputs,
        bundledPackages: sortedPackages,
      },
      runtimeExtension: {export: './browser/dsl4-narrative-playback-runtime-extension.js', from: runtimeEntry},
      files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, record(bytes)]).sort(([a], [b]) => (a! < b! ? -1 : 1))),
    };
    return {source, files};
  } finally {
    await rm(work, {recursive: true, force: true});
  }
}

export async function readVendoredSource(directory = vendorDirectory): Promise<VendoredAppBrowserSource | undefined> {
  try {
    return JSON.parse(await readFile(path.join(directory, 'SOURCE.json'), 'utf8'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const value = (name: string) => {
    const index = process.argv.indexOf(name);
    return index < 0 ? undefined : process.argv[index + 1];
  };
  const current = await readVendoredSource();
  if (process.argv.includes('--check') && !current) {
    console.log(`No ${appPackage} browser entry is vendored yet; nothing to check.`);
  } else if (process.argv.includes('--check') && current) {
    const {source} = await buildVendoredAppBrowser(current.version, await readFile(path.join(vendorDirectory, 'package-lock.json'), 'utf8'));
    assert.deepEqual(source, current, 'The vendored App browser bundle does not rebuild from its npm tarball.');
    for (const [name, expected] of Object.entries(current.files))
      assert.deepEqual(record(await readFile(path.join(vendorDirectory, name))), expected, `${name} differs from SOURCE.json`);
    console.log(`${appPackage}@${current.version}: the vendored files rebuild byte for byte.`);
  } else {
    const version = value('--version');
    assert(version && /^\d+\.\d+\.\d+$/u.test(version), 'Give --version <published version>.');
    // The same version keeps its lock unless --update asks to resolve the App's ranges again.
    const lock = current?.version === version && !process.argv.includes('--update')
      ? await readFile(path.join(vendorDirectory, 'package-lock.json'), 'utf8')
      : undefined;
    const {source, files} = await buildVendoredAppBrowser(version, lock);
    await rm(vendorDirectory, {recursive: true, force: true});
    await mkdir(vendorDirectory, {recursive: true});
    for (const [name, bytes] of Object.entries(files)) await writeFile(path.join(vendorDirectory, name), bytes);
    await writeFile(path.join(vendorDirectory, 'SOURCE.json'), JSON.stringify(source, null, 2) + '\n');
    console.log(`Vendored ${appPackage}@${version} ./browser into ${path.relative(projectRoot, vendorDirectory)}.`);
  }
}
