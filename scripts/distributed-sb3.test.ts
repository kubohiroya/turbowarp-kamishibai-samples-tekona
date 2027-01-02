import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {test} from 'node:test';

import {strFromU8, unzipSync} from 'fflate';
import {parse} from 'yaml';
import {tekonaStoryRoot} from 'turbowarp-kamishibai-samples-tekona';

import type {ScratchProject} from '@kubohiroya/turbowarp-kamishibai-work-tools/scratch-project';
import {appCheckoutDirectory} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-checkout';
import {loadWorkSb3, projectRoot} from './app-dependency.ts';

const {assertShownAsBlocks} = await loadWorkSb3(appCheckoutDirectory(projectRoot));
const archive = unzipSync(await readFile(path.join(projectRoot, 'stories/tekona/tekona-4.0.sb3')),
  {filter: ({name}) => name === 'project.json'});
const project = JSON.parse(strFromU8(archive['project.json']!)) as ScratchProject;
const storyComponent = ({extensionStorage}: ScratchProject) => extensionStorage!.kubohiroyakamishibai4!
  .components!.kubohiroyakamishibairuntime4 as unknown as {
    sourceDocuments: {entryPath: string; files: Record<string, {source: string}>};
    editorViews: {views: Record<string, {activeKind: string}>};
  };
const stage = project.targets.find(({isStage}) => isStage)!;

test('配布する SB3 は、本編と日英の字幕がすべてブロックで開く', () => {
  assertShownAsBlocks(project);
  const {files, entryPath} = storyComponent(project).sourceDocuments;
  const source = (name: string) => parse(files[name]!.source);
  const {localization} = source(entryPath);
  assert.deepEqual(Object.keys(localization.tracks), ['ja', 'en']);
  // A subtitle is shown as the text of a block, not only inside the embedded YAML.
  const literals = new Set(Object.values(stage.blocks).flatMap(({inputs, fields}) =>
    [...Object.values(inputs ?? {}), ...Object.values(fields ?? {})].flat(2)));
  for (const track of Object.values(localization.tracks) as string[]) {
    const {lines} = source(track);
    for (const scene of Object.values(lines) as Record<string, {subtitle: string}>[])
      for (const {subtitle} of Object.values(scene))
        assert(literals.has(subtitle) || literals.has(JSON.stringify(subtitle)) ||
          literals.has(JSON.stringify(subtitle).slice(1, -1)), `${track}: ${subtitle}`);
  }
});

test('YAML のまま残った文書があれば、配布前に止める', () => {
  const broken = structuredClone(project);
  Object.values(storyComponent(broken).editorViews.views)[0]!.activeKind = 'source';
  assert.throws(() => assertShownAsBlocks(broken), /must open as blocks/u);
});

test('記録した配置は、設定と台本を文書ごとに隣り合わせる', async () => {
  const layout = JSON.parse(await readFile(path.join(tekonaStoryRoot, 'tekona-4.0.stage-layout.json'), 'utf8'));
  const hats = Object.entries(stage.blocks).filter(([, {topLevel, opcode}]) =>
    topLevel && /__embeddedYaml(?:Config)?$/u.test(opcode));
  let pairs = 0;
  for (const [id, hat] of hats.filter(([, {opcode}]) => opcode.endsWith('Config'))) {
    const script = hats.find(([, {opcode, fields}]) =>
      opcode.endsWith('__embeddedYaml') && fields?.DOCUMENT?.[0] === hat.fields?.DOCUMENT?.[0]);
    assert(script);
    const [a, b] = [layout.scripts[id], layout.scripts[script[0]]];
    assert((a.x === b.x && a.y < b.y) || (a.y === b.y && a.x < b.x), String(hat.fields?.DOCUMENT?.[0]));
    pairs++;
  }
  assert(pairs > 0);
});
