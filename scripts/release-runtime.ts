// SPDX-License-Identifier: MPL-2.0
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {runtimeReference} from './kamishibai-loader.ts';
import assets from '../runtime-assets.json' with {type: 'json'};

type Profile = keyof typeof assets;

export function pinnedRuntime(version: string, profile: Profile) {
  const asset = assets[profile];
  const spec = runtimeReference(version, profile, asset.sha256);
  assert.equal(asset.url, spec.source.url, 'The runtime lock does not match the selected App release');
  return spec;
}

/**
 * The App's own base SB3 embeds the narrative runtime without the leading capability comments, so
 * its bytes differ from the published JS. Accept only these verified pairs (embedded → published):
 * the same code apart from those comment lines, checked when each release was pinned.
 */
const baseRuntimes: Record<string, string> = {
  // 4.0.123
  '8cf18ac533fc92471de60e9e167b5bd17877cbf408e5046aee1336bdf9cbf3d3':
    'b27230204fa5cc2e03614ad27c252e9bb7f180b9879b925154475a1032875b4f',
};

export function identifyRuntime(version: string, hash: string) {
  for (const profile of Object.keys(assets) as Profile[]) {
    const spec = pinnedRuntime(version, profile);
    if (spec.sha256 === hash) return spec;
    if (baseRuntimes[hash] === spec.sha256) return spec;
  }
  throw new Error('Unrecognised App build');
}

export async function readRuntime(root: string, version: string, profile: Profile) {
  const spec = pinnedRuntime(version, profile);
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, '@kubohiroya/turbowarp-kamishibai-app');
  assert.equal(pkg.version, version);
  const file = spec.source.url.split('@' + version + '/')[1]!;
  const bytes = await readFile(path.join(root, file));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), spec.sha256);
  return {spec, source: bytes.toString('utf8'), record: {profile, size: bytes.length, sha256: spec.sha256, url: spec.source.url}};
}
