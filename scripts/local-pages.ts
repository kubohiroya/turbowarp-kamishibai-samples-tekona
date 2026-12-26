import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {unzipSync} from 'fflate';
import {projectRoot} from './app-dependency.ts';
import {withAppFavicon} from './app-favicon.ts';
import {branch, cache, checkSite, git, publishSite, remoteHead, repository, siteDigest, treeDigest} from './pages-publication.ts';
import {stageWs40Handouts} from './ws40-handouts.ts';

const output = path.join(projectRoot, 'dist/pages');
const temp = path.join(projectRoot, '.tmp');
const record = path.join(temp, 'pages-verified.json');
const sourceGit = (...args: string[]) => git(projectRoot, ...args);

function sourceTree() {
  assert.equal(sourceGit('status', '--porcelain', '--untracked-files=normal'), '',
    'Commit your changes before preparing or publishing Pages.');
  return sourceGit('rev-parse', 'HEAD^{tree}');
}

function runWithEnv(overrides: NodeJS.ProcessEnv, ...args: string[]) {
  const app = path.join(temp, 'app');
  const env = {...process.env, ...overrides, TZ: 'Asia/Tokyo', WS40_BASE_URL: '',
    TURBOWARP_KAMISHIBAI_APP_ROOT: app, TURBOWARP_KAMISHIBAI_BLOCK_AUTHORING_ROOT: app};
  execFileSync(process.execPath, args, {cwd: projectRoot, stdio: 'inherit', env});
}

function run(...args: string[]) {
  runWithEnv({}, ...args);
}

export function handoutOnly(name: string) {
  if (name === 'packages/turbowarp-kamishibai-samples-tekona/resources/tekona-workshop/research-notes.md') return true;
  return /^packages\/turbowarp-kamishibai-samples-tekona\/resources\/tekona-workshop-ws40\/[^/]+\.md$/u.test(name)
    || /^(?:README\.md|site\/ws40\/index\.html|scripts\/(?:ws40-handouts|local-pages|pages-publication|[^/]+\.test)\.ts)$/u.test(name);
}

async function rebuildHandouts(previous: string) {
  assert(previous, 'No published baseline. Run pnpm pages:prepare.');
  let checkout = cache;
  try {
    assert.equal(git(cache, 'rev-parse', 'HEAD'), previous);
  } catch {
    sourceGit('fetch', '--no-tags', repository, 'refs/heads/' + branch);
    checkout = projectRoot;
  }
  const message = git(checkout, 'show', '-s', '--format=%s', previous);
  const base = /^deploy: publish verified Pages from ([a-f0-9]{40})$/u.exec(message)?.[1];
  assert(base, 'Unknown baseline. Run pnpm pages:prepare.');
  sourceGit('merge-base', '--is-ancestor', base, 'HEAD');
  const changed = sourceGit('diff', '--name-only', '--no-renames', '-z', base, 'HEAD').split('\0').filter(Boolean);
  const other = changed.filter(name => !handoutOnly(name));
  assert(!other.length, 'Run pnpm pages:prepare for changes outside the handouts: ' + other.join(', '));

  // Reuse only the exact published tree, including the archived editions and packaged players.
  const dir = await mkdtemp(path.join(temp, 'pages-source-'));
  try {
    const archive = path.join(dir, 'site.tar');
    git(checkout, 'archive', '--format=tar', '-o', archive, previous);
    await rm(output, {recursive: true, force: true});
    await mkdir(output, {recursive: true});
    execFileSync('tar', ['-xf', archive, '-C', output]);
    assert.equal(await siteDigest(output), treeDigest(checkout, previous));
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
  const workshop = path.join(output, 'ws40');
  let html = withAppFavicon(await readFile(path.join(projectRoot, 'site/ws40/index.html'), 'utf8'));
  const old = await readFile(path.join(workshop, 'index.html'), 'utf8');
  if (old.includes('id="builder-notice" class="ws40-notice">')) {
    html = html.replace('id="builder-notice" class="ws40-notice" hidden', 'id="builder-notice" class="ws40-notice"');
  }
  await writeFile(path.join(workshop, 'index.html'), html);
  await rm(path.join(workshop, 'handouts'), {recursive: true, force: true});
  await stageWs40Handouts(workshop);
}

async function prepare(handouts: boolean) {
  const tree = sourceTree();
  await mkdir(temp, {recursive: true});
  await rm(record, {force: true});
  const previous = remoteHead(branch);
  if (handouts) {
    await rebuildHandouts(previous);
    run('--test', 'scripts/pages-publication.test.ts', 'scripts/ws40-portal.test.ts');
  } else {
    run('scripts/sb3-assets.ts', 'fetch');
    run('scripts/tekona-ws40-lock.ts');
    run('scripts/ws40-vendor-app-browser.ts', '--check');
    run('--test', 'scripts/pages-publication.test.ts', 'scripts/thumbnail-gallery.test.ts',
      'scripts/previous-pages.test.ts', 'scripts/edition-pages.test.ts', 'scripts/latest-pages.test.ts',
      'scripts/tekona-ws40.test.ts', 'scripts/tekona-localization.test.ts', 'scripts/ws40-english.test.ts',
      'scripts/ws40-portal.test.ts', 'scripts/ws40-sb3.test.ts', 'scripts/settings-hat-layout.test.ts',
      'scripts/show-script-as-blocks.test.ts', 'scripts/release-files.test.ts');
    run('scripts/build-work-pages.ts');
  }
  const digest = await checkSite(output);
  const folder = path.join(output, 'ws40');
  const archive = unzipSync(await readFile(path.join(folder, 'handouts.zip')));
  for (const [name, bytes] of Object.entries(archive)) {
    assert.equal(path.basename(name), name);
    assert((await readFile(path.join(folder, 'handouts', name))).equals(bytes), name);
  }
  const tests = ['scripts/ws40-viewing.test.ts'];
  if (!handouts) {
    tests.push('scripts/tekona-remote-web.e2e.test.ts', 'scripts/ws40-portal.e2e.test.ts', 'scripts/ws40-language.e2e.test.ts');
    if (!(await readFile(path.join(folder, 'index.html'), 'utf8')).includes('id="builder-notice" class="ws40-notice">')) {
      tests.push('scripts/ws40-e2e.test.ts');
    }
  }
  // The packaged players and PoseNet use substantial browser/GPU memory.
  // Run Chromium suites serially and keep their temporary files on the workspace
  // filesystem rather than a potentially memory-backed system temp directory.
  const browserTemp = await mkdtemp(path.join(temp, 'browser-tests-'));
  try {
    runWithEnv({TMPDIR: browserTemp, TMP: browserTemp, TEMP: browserTemp},
      '--test', '--test-concurrency=1', ...tests);
  } finally {
    await rm(browserTemp, {recursive: true, force: true});
  }
  assert.equal(await siteDigest(output), digest);
  assert.equal(sourceTree(), tree);
  await writeFile(record, JSON.stringify({tree, digest, previous}) + '\n');
  console.log('Verified dist/pages', digest);
}

async function deploy() {
  const verified = JSON.parse(await readFile(record, 'utf8'));
  assert.equal(sourceGit('branch', '--show-current'), 'main');
  assert.equal(sourceTree(), verified.tree, 'Source changed since verification.');
  // The pages link to these files, so they must be published first.
  run('scripts/release-files.ts', 'status', '--require-all');
  const commit = await publishSite(output, verified.digest, sourceGit('rev-parse', 'HEAD'), verified.previous);
  console.log('Published gh-pages commit', commit);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  switch (process.argv[2]) {
    case 'prepare': await prepare(false); break;
    case 'handouts': await prepare(true); break;
    case 'deploy': await deploy(); break;
    default: throw Error('Use prepare, handouts or deploy.');
  }
}
