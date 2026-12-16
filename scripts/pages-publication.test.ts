import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {git, siteDigest, treeDigest, verbatimGitEnvironment} from './pages-publication.ts';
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

test('staging keeps CRLF text as verified even when git is set to convert line endings', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'tekona-pages-crlf-'));
  t.after(() => rm(dir, {recursive: true, force: true}));
  const pages = path.join(dir, 'pages');
  await mkdir(pages);
  await writeFile(path.join(pages, '.nojekyll'), '');
  await writeFile(path.join(pages, 'LICENSES.txt'), 'line one\r\nline two\r\n');
  await writeFile(path.join(dir, 'attributes'), '* text eol=lf\n');
  git(dir, 'init', '-q');
  // A user's settings that rewrite line endings while staging (as core.autocrlf=input did).
  git(dir, 'config', 'core.autocrlf', 'input');
  git(dir, 'config', 'core.attributesFile', path.join(dir, 'attributes'));
  git(dir, 'add', '-f', 'pages');
  const tree = git(dir, 'write-tree');
  assert.equal(treeDigest(dir, tree + ':pages'), await siteDigest(pages));
  assert.equal(git(dir, 'cat-file', 'blob', tree + ':pages/LICENSES.txt'),
    (await readFile(path.join(pages, 'LICENSES.txt'), 'utf8')).trimEnd());
});

test('the verbatim git settings follow any GIT_CONFIG_* entries already set', () => {
  const env = verbatimGitEnvironment({GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'x'});
  assert.equal(env.GIT_CONFIG_COUNT, '3');
  assert.equal(env.GIT_CONFIG_KEY_0, 'user.name');
  assert.equal(env.GIT_CONFIG_KEY_1, 'core.autocrlf');
  assert.equal(env.GIT_CONFIG_VALUE_1, 'false');
  assert.equal(env.GIT_CONFIG_KEY_2, 'core.attributesFile');
});
