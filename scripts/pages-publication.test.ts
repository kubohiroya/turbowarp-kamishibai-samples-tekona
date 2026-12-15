import assert from 'node:assert/strict';
import {mkdir, mkdtemp, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {git, siteDigest, treeDigest} from './pages-publication.ts';
import {handoutOnly} from './local-pages.ts';

test('local Pages verification covers hidden markers and binary files, and detects stale output', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tekona-pages-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const pages = path.join(dir, 'pages');
  await mkdir(pages);
  await writeFile(path.join(pages, '.nojekyll'), '');
  await writeFile(path.join(pages, 'index.html'), '<h1>手児奈</h1>');
  const file = path.join(pages, 'sample.sb3');
  await writeFile(file, new Uint8Array([0, 13, 10, 255]));
  git(dir, 'init', '-q');
  git(dir, 'add', '-f', 'pages');
  const tree = git(dir, 'write-tree');
  const expected = treeDigest(dir, tree + ':pages');
  assert.equal(await siteDigest(pages), expected);
  await rm(path.join(pages, '.nojekyll'));
  assert.notEqual(await siteDigest(pages), expected);
  await writeFile(path.join(pages, '.nojekyll'), '');
  await writeFile(file, 'changed');
  assert.notEqual(await siteDigest(pages), expected);
  await symlink(file, path.join(pages, 'link'));
  await assert.rejects(siteDigest(pages), /regular file/u);
});

test('handout updates cannot silently reuse a stale builder, source, theme or publication record', () => {
  assert(handoutOnly('site/ws40/index.html'));
  assert(handoutOnly('packages/turbowarp-kamishibai-samples-tekona/resources/tekona-workshop-ws40/staff.md'));
  for (const file of ['site/ws40/js/app.js', 'site/publication.json', 'scripts/build-work-pages.ts',
    'pnpm-lock.yaml', 'site/ws40/ws40.css', 'site/previous-pages.json', 'app-release.json', 'site/details.html']) {
    assert(!handoutOnly(file), file);
  }
});
