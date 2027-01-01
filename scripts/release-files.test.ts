import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {test, type TestContext} from 'node:test';

import {missingFiles, publishFiles, type RecordedFile} from './release-files.ts';
import {work} from './app-dependency.ts';

const {repository} = work;
const tag = 'sb3-20261226-12345678';
const target = 'c'.repeat(40);
const notFound = Object.assign(new Error('failed'), {stderr: 'gh: Not Found (HTTP 404)\n'});

/** Two recorded files on disk; `broken` ones do not match their records. */
async function recorded(context: TestContext, broken: readonly string[] = []): Promise<RecordedFile[]> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'release-files-'));
  context.after(() => rm(root, {recursive: true, force: true}));
  return Promise.all(['a.sb3', 'b.sb3'].map(async (name) => {
    const filename = path.join(root, name);
    await writeFile(filename, broken.includes(name) ? 'other' : name);
    return {
      kind: 'sb3' as const, label: name, size: name.length,
      sha256: createHash('sha256').update(name).digest('hex'),
      url: `https://github.com/${repository}/releases/download/${tag}/${name}`,
      make: async () => filename,
    };
  }));
}

const asset = ({label, size, sha256}: RecordedFile) => ({name: label, size, digest: `sha256:${sha256}`});

/** Publish against a pretend GitHub and return the writes that were made. */
async function publish(files: RecordedFile[], view: object | Error): Promise<string[]> {
  const writes: string[] = [];
  const run = async (_command: string, args: readonly string[]) => {
    if (args[0] === 'api') {
      if (view instanceof Error) throw view;
      return JSON.stringify(view);
    }
    writes.push([...args.slice(1, 3), ...args.filter((arg) => arg.endsWith('.sb3')).map((arg) => path.basename(arg))].join(' '));
    return '';
  };
  await publishFiles(await missingFiles(files, run), {target, run});
  return writes;
}

test('Release がなければ、同じ Release のファイルをまとめて公開する', async (context) => {
  assert.deepEqual(await publish(await recorded(context), notFound), [`create ${tag} a.sb3 b.sb3`]);
});

test('足りないファイルだけを足し、公開済みのファイルには触らない', async (context) => {
  const files = await recorded(context);
  assert.deepEqual(await publish(files, {assets: [asset(files[0]!)]}), [`upload ${tag} b.sb3`]);
  assert.deepEqual(await publish(files, {assets: files.map(asset)}), []);
});

test('1つでも記録と違えば、何も公開しない', async (context) => {
  const writes: string[] = [];
  const files = await recorded(context, ['b.sb3']);
  await assert.rejects(publishFiles([{tag, exists: false, files}], {
    target, run: async (_command, args) => { writes.push(args.join(' ')); return ''; },
  }), /b\.sb3 differs from its record/u);
  assert.deepEqual(writes, []);
});

test('公開済みのファイルの食い違いと GitHub の障害では止める', async (context) => {
  const files = await recorded(context);
  await assert.rejects(publish(files, {assets: [{...asset(files[0]!), digest: `sha256:${'d'.repeat(64)}`}]}), /published file differs/u);
  await assert.rejects(publish(files, Object.assign(new Error('HTTP 503'), {stderr: 'HTTP 503'})), /503/u);
});
