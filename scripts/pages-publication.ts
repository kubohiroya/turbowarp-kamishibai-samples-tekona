import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {devNull} from 'node:os';
import path from 'node:path';
import ghPages from 'gh-pages';
import {assertLatestProject} from '@kubohiroya/turbowarp-kamishibai-work-tools/latest-pages';
import {projectRoot} from './app-dependency.ts';

export const repository = 'https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona.git';
export const branch = 'gh-pages';
export const cache = ghPages.getCacheDir(repository);
/**
 * Git settings that make a commit store the site's bytes as they are.
 *
 * A user's or repository's `core.autocrlf` (for example `input`) or attributes file would rewrite
 * line endings while staging, so the gh-pages commit would no longer match the verified site (a
 * vendored CRLF license text did). Passed as GIT_CONFIG_* variables, these override every config
 * file without changing one, and they reach the git processes gh-pages spawns.
 */
const verbatimGitConfig: [string, string][] = [['core.autocrlf', 'false'], ['core.attributesFile', devNull]];

export function verbatimGitEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const count = Number(env.GIT_CONFIG_COUNT ?? 0);
  assert(Number.isSafeInteger(count) && count >= 0, 'GIT_CONFIG_COUNT must be a count.');
  const added = Object.fromEntries(verbatimGitConfig.flatMap(([key, value], index) => [
    ['GIT_CONFIG_KEY_' + (count + index), key],
    ['GIT_CONFIG_VALUE_' + (count + index), value],
  ]));
  return {...env, ...added, GIT_CONFIG_COUNT: String(count + verbatimGitConfig.length)};
}

export const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {
    cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, env: verbatimGitEnvironment(),
  }).trimEnd();

function digest(entries: string[]) {
  return createHash('sha256').update(JSON.stringify(entries.sort())).digest('hex');
}

// Compare the local site with the actual Git blobs, including ignored and hidden files.
export async function siteDigest(root: string) {
  const entries: string[] = [];
  let total = 0;
  for (const file of await readdir(root, {recursive: true, withFileTypes: true})) {
    assert(!file.name.startsWith('.') || file.name === '.nojekyll', 'Unexpected hidden file: ' + file.name);
    if (file.isDirectory()) continue;
    assert(file.isFile(), 'Expected a regular file: ' + file.name);
    const filename = path.join(file.parentPath, file.name);
    const name = path.relative(root, filename).split(path.sep).join('/').normalize('NFC');
    const data = await readFile(filename);
    assert(data.length < 100 * 1024 * 1024, 'GitHub file size limit: ' + name);
    total += data.length;
    const blob = createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
    entries.push(blob + ' ' + name);
  }
  assert(total > 0 && total <= 1024 ** 3, 'Unexpected Pages site size: ' + total);
  return digest(entries);
}

export function treeDigest(cwd: string, ref: string) {
  const files = git(cwd, 'ls-tree', '-rz', ref).split('\0').filter(Boolean);
  return digest(files.map(line => {
    const match = /^100(?:644|755) blob ([\da-f]{40})\t(.+)$/u.exec(line);
    assert(match, 'Unexpected Git tree entry: ' + line);
    return match[1] + ' ' + match[2];
  }));
}

export async function checkSite(root: string) {
  const read = (file: string) => readFile(path.join(root, file), 'utf8');
  const json = async (name: string) => JSON.parse(await readFile(path.join(projectRoot, name), 'utf8'));
  const publication = await json('site/publication.json');
  const latest = await assertLatestProject(path.join(root, 'latest'), 'tekona-4.0.sb3');
  assert.deepEqual(latest, {sb3: publication.sb3AppVersion, web: publication.appVersion});
  assert.deepEqual(JSON.parse(await read('latest/metadata.json')).publication, publication);
  for (const item of await json('site/previous-pages.json')) {
    if (!item.edition.startsWith('editions/')) continue;
    const id = path.basename(item.edition);
    const metadata = JSON.parse(await read(id + '/metadata.json'));
    assert.equal(metadata.archive.sha256, item.archive.sha256, id);
    await read(id + '/index.html');
    if (item.retainUrl) await read(item.edition + '/stories/tekona/index.html');
  }
  assert.equal(await read('.nojekyll'), '');
  assert((await read('index.html')).includes('href="ws40/"'));
  assert((await read('ws40/index.html')).includes('href="handouts.zip"'));
  const lock = await json('packages/turbowarp-kamishibai-samples-tekona/stories/tekona/ws40/ws40.lock.json');
  if (lock.browserEntry.publishedVersion !== null) {
    const materials = JSON.parse(await read('ws40/build/materials.json'));
    assert.equal(materials.app.version, lock.browserEntry.publishedVersion);
    assert.equal(materials.base.sha256, lock.base.sha256);
    const base = await readFile(path.join(root, 'ws40', materials.base.path));
    assert.equal(createHash('sha256').update(base).digest('hex'), lock.base.sha256);
  }
  return siteDigest(root);
}

export function remoteHead(name: string) {
  return git(projectRoot, 'ls-remote', repository, 'refs/heads/' + name).split('\t')[0];
}

/** Commit the site to gh-pages' cached clone of `repo`, replacing every file there, without pushing. */
export async function stageSite(root: string, repo: string, message: string) {
  // gh-pages spawns git with this process's environment, so stage with the verbatim settings.
  const environment = process.env;
  process.env = verbatimGitEnvironment(environment);
  try {
    await new Promise<void>((resolve, reject) => {
      ghPages.publish(root, {
        branch, repo, dotfiles: true, nojekyll: true, push: false,
        // The first orphan checkout still contains the default branch's dotfiles.
        // globby looks up an ignored path in the working directory, not in the clone. In a git
        // worktree `.git` is a file, and `!.git/**` fails there with ENOTDIR; `**/.git/**` does not.
        remove: ['.', '**/.*', '**/.*/**', '!**/.git/**'],
        message,
      }, (error?: Error) => error ? reject(error) : resolve());
    });
  } finally {
    process.env = environment;
  }
}

export async function publishSite(root: string, expected: string, source: string, previous: string) {
  assert.match(source, /^[0-9a-f]{40}$/u);
  assert.equal(git(projectRoot, 'remote', 'get-url', '--push', 'origin'), repository);
  assert.equal(remoteHead('main'), source, 'origin/main has changed');
  assert.equal(remoteHead(branch), previous, 'The published branch has changed');
  assert.equal(await siteDigest(root), expected, 'The verified files have changed');
  // gh-pages 6 also pushes tags by default. Stage with the package, then push just the audited ref.
  await stageSite(root, repository, 'deploy: publish verified Pages from ' + source);
  assert.equal(git(cache, 'remote', 'get-url', '--push', 'origin'), repository);
  assert.equal(git(cache, 'branch', '--show-current'), branch);
  assert.equal(treeDigest(cache, 'HEAD'), expected, 'gh-pages output differs from verified site');
  const commit = git(cache, 'rev-parse', 'HEAD');
  if (commit === previous) return commit;
  assert.equal(git(cache, 'show', '-s', '--format=%P', 'HEAD'), previous);
  assert.equal(remoteHead('main'), source);
  git(cache, 'push', 'origin', commit + ':refs/heads/' + branch);
  assert.equal(remoteHead(branch), commit);
  return commit;
}
