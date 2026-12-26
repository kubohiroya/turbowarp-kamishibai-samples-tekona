import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, symlink, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {projectRoot} from './app-dependency.ts';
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

for (const checkout of ['worktree', 'clone']) {
  test('the site replaces the published files when run from a ' + checkout, async t => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tekona-pages-stage-'));
    t.after(() => rm(dir, {recursive: true, force: true}));
    const identity = ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid'];
    const published = path.join(dir, 'published');
    await mkdir(path.join(published, '.old'), {recursive: true});
    for (const name of ['old.html', '.hidden', '.old/file', 'index.html']) await writeFile(path.join(published, name), 'old');
    git(published, 'init', '-q', '-b', 'gh-pages');
    git(published, 'add', '-A');
    git(published, ...identity, 'commit', '-qm', 'old');
    const previous = git(published, 'rev-parse', 'HEAD');

    const pages = path.join(dir, 'pages');
    await mkdir(pages);
    await writeFile(path.join(pages, '.nojekyll'), '');
    await writeFile(path.join(pages, 'index.html'), 'new');

    // gh-pages resolves its cache, and globby its ignored paths, from the working directory.
    const work = path.join(dir, 'work');
    await mkdir(work);
    await writeFile(path.join(work, 'package.json'), '{}');
    if (checkout === 'worktree') await writeFile(path.join(work, '.git'), 'gitdir: ../elsewhere\n');
    else await mkdir(path.join(work, '.git'));
    const module = pathToFileURL(path.resolve('scripts/pages-publication.ts')).href;
    const script = `const {stageSite} = await import(${JSON.stringify(module)});
      const {default: ghPages} = await import(${JSON.stringify(import.meta.resolve('gh-pages'))});
      const [root, repo] = process.argv.slice(1);
      await stageSite(root, repo, 'new');
      console.log(ghPages.getCacheDir(repo));`;
    const clone = execFileSync(process.execPath, ['--input-type=module', '-e', script, pages, published], {
      cwd: work, encoding: 'utf8',
      env: {...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid',
        GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid'},
    }).trim();
    assert.equal(treeDigest(clone, 'HEAD'), await siteDigest(pages));
    assert.equal(git(clone, 'show', '-s', '--format=%P', 'HEAD'), previous);
    assert.equal(git(published, 'rev-parse', 'gh-pages'), previous, 'staging must not push');
  });
}

test('The work pages offer the story as one SB3, not one file per script view', async () => {
  // The editor shows the same embedded script as blocks or YAML. The block file stays published
  // for its fixed URL and the workshop, but the pages must not present it as another edition.
  for (const name of ['details.html', 'story.html']) {
    const html = await readFile(path.join(projectRoot, 'site', name), 'utf8');
    const files = new Set(Array.from(html.matchAll(/tekona-(?!workshop-)[a-z0-9.-]*\.sb3/gu), ([file]) => file));
    assert.deepEqual([...files], ['tekona-4.0.sb3'], name);
  }
});
