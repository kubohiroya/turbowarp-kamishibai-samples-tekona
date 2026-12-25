import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {unzipSync} from 'fflate';

import {assertLatestProject, publishLatestPages} from './latest-pages.ts';

const runtime = {repository: 'https://github.com/kubohiroya/turbowarp-kamishibai-app', version: '4.0.88'};

function entry(file: string, bytes: string) {
  return {path: file, sha256: createHash('sha256').update(bytes).digest('hex'), size: Buffer.byteLength(bytes)};
}

async function fixture(): Promise<{pages: string; story: string}> {
  const pages = await mkdtemp(path.join(tmpdir(), 'latest-pages-'));
  const story = 'editions/app-4.0.88-0123456/stories/work';
  const directory = path.join(pages, story);
  await mkdir(path.join(directory, 'web-4.0'), {recursive: true});
  await Promise.all([
    writeFile(path.join(pages, 'index.html'), '<h1>work</h1>'),
    writeFile(path.join(directory, 'index.html'), '<link href="../../site-shell.css">'),
    writeFile(path.join(directory, 'work-4.0.sb3'), 'sb3'),
    writeFile(path.join(directory, 'web-4.0/index.html'), 'web'),
    writeFile(path.join(directory, 'dsl4-artifacts.lock.json'),
      JSON.stringify({runtime, output: entry('work-4.0.sb3', 'sb3'), web: entry('web-4.0/index.html', 'web')})),
  ]);
  return {pages, story};
}

test('latest/ keeps the current story files and records under a fixed URL', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const latest = await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work');
  assert.equal(await readFile(path.join(latest, 'work-4.0.sb3'), 'utf8'), 'sb3');
  assert.equal(await readFile(path.join(latest, 'web-4.0/index.html'), 'utf8'), 'web');
  const redirect = await readFile(path.join(latest, 'index.html'), 'utf8');
  assert.match(redirect, /url=\.\.\//u);
  assert.match(redirect, /location\.hash/u);
});

test('latest/ refuses a project its records do not vouch for', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  await writeFile(path.join(pages, story, 'work-4.0.sb3'), 'changed');
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work'), /size differs/u);
  await assert.rejects(publishLatestPages(pages, story, ['other-4.0.sb3'], 'work'), /does not list/u);
});

test('latest/ reads a separate DSL 4 Web lock linked to the SB3', async (t) => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const directory = path.join(pages, story);
  await writeFile(path.join(directory, 'dsl4-artifacts.lock.json'),
    JSON.stringify({runtime, outputs: {player: entry('work-4.0.sb3', 'sb3')}}));
  await writeFile(path.join(directory, 'dsl4-web-artifacts.lock.json'),
    JSON.stringify({input: entry('work-4.0.sb3', 'other'), output: entry('web-4.0/index.html', 'web')}));
  await assert.rejects(publishLatestPages(pages, story, ['work-4.0.sb3'], 'work'), /not built from/u);
  await writeFile(path.join(directory, 'dsl4-web-artifacts.lock.json'),
    JSON.stringify({input: entry('work-4.0.sb3', 'sb3'), output: entry('web-4.0/index.html', 'web')}));
  await publishLatestPages(pages, story, ['work-4.0.sb3'], 'work');
});

test('latest/ records the Web builder separately from the embedded SB3 runtime', async t => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const root = path.join(pages, story);
  const output = entry('work-4.0.sb3', 'sb3');
  const web = {
    input: output, output: entry('web-4.0/index.html', 'web'),
    builder: {package: '@kubohiroya/turbowarp-kamishibai-app', version: '4.0.99'},
  };
  await writeFile(path.join(root, 'dsl4-artifacts.lock.json'), JSON.stringify({runtime, output, web}));
  assert.deepEqual(await assertLatestProject(root, output.path), {sb3: runtime.version, web: '4.0.99'});
});

test('a loader download must match both its delivery digest and the original Web input', async t => {
  const {pages, story} = await fixture();
  t.after(() => rm(pages, {recursive: true, force: true}));
  const dir = path.join(pages, story);
  const name = 'work-4.0.sb3';
  const output = entry(name, 'sb3');
  const delivery = {...entry(name, 'small'), inputSha256: output.sha256};
  const save = () => writeFile(path.join(dir, 'dsl4-artifacts.lock.json'), JSON.stringify({
    runtime, output, deliveries: {[name]: delivery}, web: {input: output, output: entry('web-4.0/index.html', 'web')},
  }));
  await save();
  await assert.rejects(assertLatestProject(dir, name));
  await writeFile(path.join(dir, name), 'small');
  assert.equal((await assertLatestProject(dir, name)).sb3, runtime.version);
  delivery.inputSha256 = '0'.repeat(64);
  await save();
  await assert.rejects(assertLatestProject(dir, name));
});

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
