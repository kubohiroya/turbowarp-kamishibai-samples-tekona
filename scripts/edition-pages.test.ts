import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {access, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {publishEditionPages, renderEditionHistory} from './edition-pages.ts';
import {publishTekonaLatestPages} from './tekona-latest-pages.ts';
import {readPreviousEditions} from './previous-pages.ts';

test('keeps active and archived edition URLs, with archived downloads taken from the release record', async () => {
  const root = path.resolve(import.meta.dirname, '..');
  const publication = JSON.parse(await readFile(path.join(root, 'site/publication.json'), 'utf8'));
  const history = await readPreviousEditions(root);
  const pages = await mkdtemp(path.join(os.tmpdir(), 'edition-pages-'));
  const webEntryPoint = 'web-4.0/index.html';
  const rendered = renderEditionHistory(history);
  const read = (relative: string) => readFile(path.join(pages, relative), 'utf8');

  try {
    for (const {edition, retainUrl} of history) {
      if (!retainUrl) continue;
      const directory = path.join(pages, edition, 'stories', publication.story);
      await mkdir(directory, {recursive: true});
      await writeFile(path.join(directory, 'index.html'), 'retained online page');
    }
    await publishEditionPages(pages, publication, history, webEntryPoint);

    const siteUrl = new URL(publication.publicUrl).origin + '/'
      + new URL(publication.publicUrl).pathname.split('/')[1] + '/';
    const currentId = path.posix.basename(publication.edition);
    const current = JSON.parse(await read(currentId + '/metadata.json'));
    assert.equal(current.status, 'published');
    assert.equal(current.publicUrl, siteUrl + currentId + '/');
    assert.deepEqual(current.publication, publication);
    assert((await read(currentId + '/index.html')).includes(publication.publicUrl));

    for (const record of history) {
      assert(record.archive);
      const id = path.posix.basename(record.edition);
      if (record.edition.startsWith('media/')) {
        assert(rendered.includes('href="' + record.archive.url + '">場面画像の保存版 ' + id));
        await assert.rejects(access(path.join(pages, id)), {code: 'ENOENT'});
        continue;
      }

      const pageUrl = siteUrl + id + '/';
      const archivePage = await read(id + '/index.html');
      const metadata = JSON.parse(await read(id + '/metadata.json'));
      const legacyPath = record.edition + '/stories/' + publication.story + '/';
      assert(rendered.includes('href="' + id + '/"'), id);
      assert(archivePage.includes('href="' + record.archive.url + '"'), id);
      assert(archivePage.includes('href="metadata.json"'), id);
      assert(archivePage.includes(record.archive.sha256), id);
      assert.equal(metadata.status, 'archived');
      assert.equal(metadata.versionId, id);
      assert.equal(metadata.publicUrl, pageUrl);
      assert.deepEqual(metadata.archive, {...record.archive, entryPoint: legacyPath + webEntryPoint});
      assert.equal(metadata.snapshot.commit, record.commit);
      assert(archivePage.includes(metadata.snapshot.publicationUrl), id);
      assert.equal(await read(legacyPath + 'index.html').then(
        html => record.retainUrl ? html : html.includes('url=' + pageUrl),
      ), record.retainUrl ? 'retained online page' : true, id);
      if (record.retainUrl) {
        assert.equal(metadata.onlineWorkPage, siteUrl + legacyPath);
      } else {
        await assert.rejects(access(path.join(pages, legacyPath, webEntryPoint)), {code: 'ENOENT'});
      }
    }
  } finally {
    await rm(pages, {recursive: true, force: true});
  }
});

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
