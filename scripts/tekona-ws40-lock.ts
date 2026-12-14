// ws40 の固定記録。ブラウザでの生成（#62）とリハーサル生成が同じ入力・同じ公開版を使うよう、
// App の公開版、ベースSB3の公開記録、台本・設定・アダプターのハッシュを1つのファイルに残す。
//   node scripts/tekona-ws40-lock.ts --write   記録を書き直す（build-tekona.ts --write-lock も書く）
//   node scripts/tekona-ws40-lock.ts           記録が入力と一致するか確かめる
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {appRuntimeIdentity, readAppRelease} from './app-dependency.ts';
import {tekonaPackageRoot, tekonaStoryRoot as storyRoot} from 'turbowarp-kamishibai-samples-tekona';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
export const ws40LockPath = path.join(storyRoot, 'ws40/ws40.lock.json');
const baseSb3 = 'stories/tekona/tekona-workshop-4.0.sb3';

/** The version of the vendored App browser entry, or null while none is vendored. */
async function vendoredBrowserVersion(): Promise<string | null> {
  try {
    const source = JSON.parse(await readFile(path.join(projectRoot, 'site/ws40/vendor/kamishibai-app-browser/SOURCE.json'), 'utf8'));
    assert.equal(source.package, '@kubohiroya/turbowarp-kamishibai-app');
    assert.match(source.version, /^\d+\.\d+\.\d+$/u);
    return source.version;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function record(root: string, name: string) {
  const bytes = await readFile(path.join(root, name));
  return {path: name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
}

/**
 * The base is the workshop SB3 that the Tekona lock records: the same bytes sb3:publish uploads and
 * sb3-assets.json then points to, so the record never waits on a publish.
 */
export async function ws40Lock(tekonaLock?: {
  runtime: Record<string, unknown>;
  outputs: {workshop: {path: string; size: number; sha256: string}};
}) {
  const release = await readAppRelease(storyRoot);
  const recorded = tekonaLock ?? JSON.parse(await readFile(path.join(storyRoot, 'dsl4-artifacts.lock.json'), 'utf8'));
  assert.deepEqual(recorded.runtime, appRuntimeIdentity(release), 'The Tekona lock must come from the pinned App release.');
  const {size, sha256} = recorded.outputs.workshop;
  assert.equal(recorded.outputs.workshop.path, path.basename(baseSb3));
  return {
    formatVersion: 1,
    runtime: appRuntimeIdentity(release),
    // The browser entry the portal builds with: the published version vendored into
    // site/ws40/vendor/kamishibai-app-browser (scripts/ws40-vendor-app-browser.ts). Until one is
    // vendored, browser builds are not published, and rehearsal builds use the pinned CLI.
    browserEntry: {
      package: '@kubohiroya/turbowarp-kamishibai-app',
      export: './browser',
      publishedVersion: await vendoredBrowserVersion(),
    },
    // Fetched by `pnpm fetch:inputs` from the release that sb3-assets.json records for this path.
    base: {path: baseSb3, size, sha256},
    sources: [
      ...(await Promise.all(['tekona.k4.yml', 'project-assets-dsl4.yml', 'workshop.config.json', 'ws40/suitors.json',
        'assets/dialogue/next-a.svg', 'assets/dialogue/next-b.svg', 'assets/opening/moon-approach.mp4']
        .map((name) => record(storyRoot, name)))).map((entry) => ({...entry, path: `stories/tekona/${entry.path}`})),
      ...(await Promise.all(['ws40.js', 'source-modules-core.js'].map((name) => record(tekonaPackageRoot, name)))),
    ],
  };
}

export async function writeWs40Lock(tekonaLock?: Parameters<typeof ws40Lock>[0]) {
  await writeFile(ws40LockPath, JSON.stringify(await ws40Lock(tekonaLock), null, 2) + '\n');
}

export async function assertWs40Lock(tekonaLock?: Parameters<typeof ws40Lock>[0]) {
  assert.deepEqual(await ws40Lock(tekonaLock), JSON.parse(await readFile(ws40LockPath, 'utf8')),
    'ws40.lock.json is stale; run pnpm update:tekona or node scripts/tekona-ws40-lock.ts --write.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--write')) await writeWs40Lock();
  else await assertWs40Lock();
  console.log('ws40.lock.json is up to date.');
}
