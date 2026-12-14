// ws40 の固定記録。ブラウザでの生成（#62）とリハーサル生成が同じ入力・同じ公開版を使うよう、
// App の公開版、ベースSB3の公開記録、台本・設定・アダプターのハッシュを1つのファイルに残す。
//   node scripts/tekona-ws40-lock.ts --write   記録を書き直す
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

async function record(root: string, name: string) {
  const bytes = await readFile(path.join(root, name));
  return {path: name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')};
}

export async function ws40Lock() {
  const release = await readAppRelease(storyRoot);
  const assets = JSON.parse(await readFile(path.join(projectRoot, 'sb3-assets.json'), 'utf8')) as {
    files: {path: string; size: number; sha256: string; url: string; runtime: {version: string; commit: string}}[];
  };
  const base = assets.files.find(({path: file}) => file === baseSb3);
  assert(base, `sb3-assets.json must record ${baseSb3}.`);
  assert.equal(base.runtime.commit, release.commit, 'The workshop base must come from the pinned App release.');
  return {
    formatVersion: 1,
    runtime: appRuntimeIdentity(release),
    // The browser entry is in the App's main branch but not yet in a published release. Until one
    // is pinned here, browser builds are not published, and rehearsal builds use the pinned CLI.
    browserEntry: {
      package: '@kubohiroya/turbowarp-kamishibai-app',
      export: './browser',
      publishedVersion: null,
    },
    base: {path: base.path, size: base.size, sha256: base.sha256, url: base.url},
    sources: [
      ...(await Promise.all(['tekona.k4.yml', 'project-assets-dsl4.yml', 'workshop.config.json', 'ws40/suitors.json',
        'assets/dialogue/next-a.svg', 'assets/dialogue/next-b.svg', 'assets/opening/moon-approach.mp4']
        .map((name) => record(storyRoot, name)))).map((entry) => ({...entry, path: `stories/tekona/${entry.path}`})),
      ...(await Promise.all(['ws40.js', 'source-modules.js'].map((name) => record(tekonaPackageRoot, name)))),
    ],
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lock = await ws40Lock();
  if (process.argv.includes('--write')) await writeFile(ws40LockPath, JSON.stringify(lock, null, 2) + '\n');
  else assert.deepEqual(lock, JSON.parse(await readFile(ws40LockPath, 'utf8')), 'ws40.lock.json is stale; run node scripts/tekona-ws40-lock.ts --write.');
  console.log('ws40.lock.json is up to date.');
}
