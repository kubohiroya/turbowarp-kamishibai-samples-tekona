import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import './edition-pages.test.ts';
import {readThumbnailGallery} from './thumbnail-gallery.ts';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');

test('publishes verified media separately and rejects stale art or damaged images', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'thumbnail-gallery-test-'));
  try {
    const source = path.join(root, 'site/thumbnails');
    await mkdir(path.join(source, 'card-scenes'), {recursive: true});
    await writeFile(path.join(root, 'art.svg'), 'current art');
    const lockPath = path.join(root, 'dsl4-artifacts.lock.json');
    const capturePath = path.join(source, 'capture-dsl4-artifacts.lock.json');
    const lock = {
      runtime: {version: '4.0.77'},
      builder: {version: '4.0.77'},
      sources: [{path: 'compose-participants.js', sha256: sha('old assistant')}],
      outputs: {yaml: {sha256: sha('playback SB3')}},
      web: {output: {sha256: sha('playback HTML')}},
    };
    const captured = JSON.stringify(lock);
    await writeFile(lockPath, captured);
    await writeFile(capturePath, captured);
    const files = Object.fromEntries(['card-scenes.gif', ...['01','02','03','04'].map(n => `card-scenes/${n}.webp`)]
      .map(name => [name, sha(name)]));
    for (const name of Object.keys(files)) await writeFile(path.join(source, name), name);
    await writeFile(path.join(source, 'manifest.json'), JSON.stringify({
      formatVersion: 1, captureUrl: 'https://example.org/published-work/',
      sourceFiles: {'art.svg': sha('current art'), 'dsl4-artifacts.lock.json': sha(captured)}, files,
    }));
    const gallery = await readThumbnailGallery(root);
    assert.match(gallery.href, /^media\/card-scenes-[a-f0-9]{16}\/$/u);
    const pages = path.join(root, 'dist/pages');
    await mkdir(path.join(pages, 'editions/old'), {recursive: true});
    await writeFile(path.join(pages, 'editions/old/card-scenes.gif'), 'historic');
    await gallery.publish(pages);
    assert.equal(await readFile(path.join(pages, gallery.href, 'card-scenes.gif'), 'utf8'), 'card-scenes.gif');
    assert.equal(await readFile(path.join(pages, 'editions/old/card-scenes.gif'), 'utf8'), 'historic');
    lock.sources[0]!.sha256 = sha('new assistant');
    await writeFile(lockPath, JSON.stringify(lock));
    assert.equal((await readThumbnailGallery(root)).href, gallery.href);
    await writeFile(capturePath, 'wrong capture record');
    await assert.rejects(readThumbnailGallery(root), /source changed; recapture/u);
    await writeFile(capturePath, captured);
    lock.web.output.sha256 = sha('new playback HTML');
    await writeFile(lockPath, JSON.stringify(lock));
    await assert.rejects(readThumbnailGallery(root), /source changed; recapture/u);
    await writeFile(lockPath, captured);
    await writeFile(path.join(root, 'art.svg'), 'new art');
    await assert.rejects(readThumbnailGallery(root), /source changed; recapture/u);
    await writeFile(path.join(root, 'art.svg'), 'current art');
    await writeFile(path.join(source, 'card-scenes.gif'), 'damaged');
    await assert.rejects(readThumbnailGallery(root), /checksum mismatch/u);
  } finally {
    await rm(root, {recursive: true, force: true});
  }
});
