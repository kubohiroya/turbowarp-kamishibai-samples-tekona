import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {publishTekonaLatestPages} from './tekona-latest-pages.ts';

function hashed(body: string) {
  return {sha256: createHash('sha256').update(body).digest('hex'), size: Buffer.byteLength(body)};
}

test('moves the Tekona latest routes together when the published edition changes', async () => {
  const pages = await mkdtemp(path.join(os.tmpdir(), 'tekona-latest-pages-'));
  const read = (relative: string) => readFile(path.join(pages, relative), 'utf8');
  const write = async (relative: string, body: string) => {
    const file = path.join(pages, relative);
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, body);
  };
  try {
    await write('index.html', 'work details');
    for (const versionId of ['app-4.0.86-aaaaaaa', 'app-4.0.87-bbbbbbb']) {
      const publication = {edition: 'editions/' + versionId, story: 'tekona'};
      const story = publication.edition + '/stories/tekona/';
      const galleryPath = 'media/' + versionId + '/';
      const metadata = JSON.stringify({status: 'published', versionId});
      await Promise.all([
        write(story + 'web-4.0/index.html', versionId),
        write(story + 'tekona-blocks-4.0.sb3', versionId),
        write(story + 'tekona-4.0.sb3', versionId),
        write(story + 'tekona.k4.yml', versionId),
        write(story + 'LICENSES.md', versionId),
        write(versionId + '/metadata.json', metadata),
        write(galleryPath + 'card-scenes.gif', versionId),
        write(galleryPath + 'manifest.json', versionId),
        write(story + 'dsl4-artifacts.lock.json', JSON.stringify({
          runtime: {repository: 'https://github.com/kubohiroya/turbowarp-kamishibai-app', version: '4.0.93'},
          output: {path: 'tekona-4.0.sb3', ...hashed(versionId)},
          web: {path: 'web-4.0/index.html', ...hashed(versionId)},
        })),
      ]);

      await publishTekonaLatestPages(pages, publication, galleryPath);

      assert((await read('latest/index.html')).includes('url=../'));
      assert.equal(await read('latest/web/index.html'), versionId);
      assert.equal(await read('latest/metadata.json'), metadata);
      for (const filename of ['web-4.0/index.html', 'downloads/blocks.sb3', 'tekona-4.0.sb3', 'tekona.k4.yml', 'LICENSES.md',
        'gallery/card-scenes.gif', 'gallery/manifest.json']) {
        assert.equal(await read('latest/' + filename), versionId, filename);
      }
    }
  } finally {
    await rm(pages, {recursive: true, force: true});
  }
});
