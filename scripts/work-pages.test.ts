import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

import {unzipSync} from 'fflate';

test('only official JS for the selected release can be referenced', async () => {
  const {pinnedRuntime, identifyRuntime} = await import('./release-runtime.ts');
  const {readAppRelease, appBasePath} = await import('./app-dependency.ts');
  const {version, artifact} = await readAppRelease();
  for (const profile of ['playback', 'narrative'] as const) {
    const spec = pinnedRuntime(version, profile);
    assert.equal(spec.source.type, 'remote-cacheable');
    assert(spec.source.url.includes('turbowarp-kamishibai-app@' + version + '/'));
    assert.deepEqual(identifyRuntime(version, spec.sha256), spec);
    assert.throws(() => pinnedRuntime('latest', profile));
    assert.throws(() => pinnedRuntime('4.0.999999', profile));
    assert.throws(() => identifyRuntime(version, '0'.repeat(64)));
  }
  const bytes = await readFile(appBasePath(version));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), artifact.sha256);
  const project = JSON.parse(new TextDecoder().decode(unzipSync(bytes)['project.json']));
  const url = project.extensionURLs.kubohiroyakamishibai4;
  assert.match(url, /^data:text\/javascript;base64,/u);
  const base = createHash('sha256').update(Buffer.from(url.split(',')[1], 'base64')).digest('hex');
  assert.deepEqual(identifyRuntime(version, base), pinnedRuntime(version, 'narrative'));
});
