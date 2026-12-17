import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import {parse} from 'yaml';

import {tekonaStoryRoot as storyRoot} from 'turbowarp-kamishibai-samples-tekona';
import {checkWs40Suitors, ws40PoseSections, ws40StoryModules} from 'turbowarp-kamishibai-samples-tekona/ws40';

const read = (name: string) => readFile(path.join(storyRoot, name), 'utf8');
const source = await read('tekona.k4.yml');
const projectAssets = await read('project-assets-dsl4.yml');
const config = JSON.parse(await read('ws40/suitors.json'));
const {sceneSwitches} = JSON.parse(await read('workshop.config.json'));
const modelUrl = 'https://teachablemachine.withgoogle.com/models/example/';

/** Read the composed story back from the split documents. */
function compose(files: Record<string, string>, entry = 'tekona.k4.yml') {
  const root = parse(files[entry]!);
  const scenes: Record<string, unknown> = {};
  const assets = {...root.assets};
  for (const name of root.include) Object.assign(scenes, parse(files[name]!).scenes ?? {});
  for (const guard of root.invalidate ?? [])
    for (const name of guard.then.include) Object.assign(scenes, parse(files[name]!).scenes ?? {});
  return {...root, assets, scenes};
}

test('suitors.json matches the story, its costumes, models and scenes', () => {
  assert.deepEqual(checkWs40Suitors(config, source, projectAssets), []);
  assert.deepEqual(config.suitors.map(({id}: {id: string}) => id),
    ['ryoshi', 'sato', 'utabito', 'hataori', 'kokufu', 'gunji', 'miyako', 'sakimori']);
  const scenes = Object.keys(parse(source).scenes);
  const order = config.suitors.map(({sceneIds}: {sceneIds: string[]}) => scenes.indexOf(sceneIds[0]));
  assert.deepEqual(order, order.toSorted((a: number, b: number) => a - b), 'suitors follow the story order');
  for (const suitor of config.suitors) {
    assert.equal(sceneSwitches[suitor.id], suitor.sceneSwitch ?? undefined, `${suitor.id} scene switch`);
  }
});

test('the check notices a suitor that no longer matches the story', () => {
  const broken = structuredClone(config);
  broken.suitors[0].kimeAsset = 'ryoshi-stand';
  broken.suitors[1].model = 'NoSuchPose';
  const problems = checkWs40Suitors(broken, source, projectAssets);
  assert(problems.some((problem: string) => problem.startsWith('ryoshi: kimeAsset')));
  assert(problems.some((problem: string) => problem.startsWith('sato: model NoSuchPose')));
});

test('appreciation keeps every pose recognition off and every scene', () => {
  const {files, summary} = ws40StoryModules(source, config, {mode: 'appreciation', switches: sceneSwitches});
  assert.deepEqual(summary.recognised, []);
  const story = compose(files);
  assert.deepEqual(Object.keys(story.scenes).toSorted(), Object.keys(parse(source).scenes).toSorted());
  const sections = ws40PoseSections(story);
  assert.equal(sections.length, 16);
  assert(sections.every(({guard}) => guard.condition === false));
  assert.throws(() => ws40StoryModules(source, config, {mode: 'appreciation', modelUrl}), /WS40-MODE/u);
});

for (const suitor of config.suitors) {
  test(`full and scene for ${suitor.id} recognise only its kime and replace only its kime image`, () => {
    for (const mode of ['full', 'scene']) {
      const {files, summary} = ws40StoryModules(source, config, {
        mode, suitorId: suitor.id, kimeFile: 'ws40/kime.png', modelUrl, switches: sceneSwitches,
      });
      const story = compose(files);
      const on = ws40PoseSections(story).filter(({guard}) => guard.condition !== false);
      assert.deepEqual(on.map(({sceneId, actor, poses}) => [sceneId, actor, poses]),
        [[suitor.sceneIds[0], suitor.sprite, ['kime']]], `${mode}: only the kime of ${suitor.id}`);
      assert.deepEqual(summary.recognised, [`${suitor.sceneIds[0]}:${suitor.sprite}:kime`]);
      assert.deepEqual(story.assets[suitor.kimeAsset],
        {kind: 'costume', target: suitor.sprite, file: 'ws40/kime.png', bitmapResolution: 2});
      assert.deepEqual(story.assets[suitor.standAsset], {kind: 'costume', target: suitor.sprite, name: 'stand'});
      assert.deepEqual(story.assets[suitor.rejectedAsset], {kind: 'costume', target: suitor.sprite, name: 'rejected'});
      assert.equal(story.assets[suitor.model].source.url, modelUrl);
      assert.deepEqual(story.assets[suitor.model].classOrder, ['stand', 'kime']);
      for (const other of config.suitors.filter(({id}: {id: string}) => id !== suitor.id)) {
        assert.deepEqual(story.assets[other.kimeAsset], {kind: 'costume', target: other.sprite, name: 'kime'});
        assert.notEqual(story.assets[other.model].source.url, modelUrl);
      }
      if (mode === 'scene') {
        assert.deepEqual(Object.keys(story.scenes), suitor.sceneIds);
        const actions = story.scenes[suitor.sceneIds[0]].actions;
        assert.equal(actions[0].bgm.loop, true, 'the scene starts the music it has in the story');
        assert.equal(actions[0].bgm.transition, undefined);
        assert.equal(story.invalidate, undefined, 'the chosen scene is not behind its switch');
      } else {
        assert.deepEqual(Object.keys(story.scenes).toSorted(), Object.keys(parse(source).scenes).toSorted());
      }
    }
  });
}

test('without a model the chosen kime image is kept but nothing waits for the camera', () => {
  const {files, summary} = ws40StoryModules(source, config, {mode: 'full', suitorId: 'gunji', kimeFile: 'ws40/kime.png'});
  assert.deepEqual(summary.recognised, []);
  assert(ws40PoseSections(compose(files)).every(({guard}) => guard.condition === false));
  assert.equal(compose(files).assets['gunji-kime'].file, 'ws40/kime.png');
});

test('a switched-off suitor is switched back on when chosen', () => {
  const off = source.replace('useSakimori: true', 'useSakimori: false');
  const {files} = ws40StoryModules(off, config, {mode: 'full', suitorId: 'sakimori', switches: sceneSwitches});
  assert.equal(parse(files['tekona.k4.yml']!).constants.useSakimori, true);
});

test('rejects unknown suitors and unsafe model URLs', () => {
  assert.throws(() => ws40StoryModules(source, config, {mode: 'full', suitorId: 'nobody'}), /WS40-SUITOR/u);
  assert.throws(() => ws40StoryModules(source, config, {mode: 'scene'}), /WS40-SUITOR/u);
  assert.throws(() => ws40StoryModules(source, config, {mode: 'full', suitorId: 'sato', modelUrl: 'http://example.com/m/'}), /WS40-MODEL-URL/u);
  assert.throws(() => ws40StoryModules(source, config, {mode: 'full', suitorId: 'sato', modelUrl: 'https://example.com/m'}), /WS40-MODEL-URL/u);
  assert.throws(() => ws40StoryModules(source, config, {mode: 'rehearsal' as 'full'}), /WS40-MODE/u);
  const closed = structuredClone(config);
  closed.suitors[0].selectable = false;
  assert.throws(() => ws40StoryModules(source, closed, {mode: 'full', suitorId: 'ryoshi'}), /not selectable/u);
});

test('ws40.js reaches no node: module, so browsers bundle it as it is', async () => {
  const packageRoot = path.resolve(storyRoot, '../..');
  const seen = new Set<string>();
  const bare = new Set<string>();
  const visit = async (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const text = await readFile(file, 'utf8');
    for (const [, specifier] of text.matchAll(/^\s*(?:import|export)\b[^'"]*?from\s*['"]([^'"]+)['"]/gmu)) {
      assert(!specifier!.startsWith('node:'), `${path.relative(packageRoot, file)} imports ${specifier}`);
      if (specifier!.startsWith('.')) await visit(path.resolve(path.dirname(file), specifier!));
      else bare.add(specifier!);
    }
    assert(!/\bimport\s*\(/u.test(text), `${path.relative(packageRoot, file)} uses a dynamic import`);
    assert(!/\b(?:require|process|Buffer)\b/u.test(text.replace(/\/\/.*$/gmu, '')),
      `${path.relative(packageRoot, file)} uses a Node global`);
  };
  await visit(path.join(packageRoot, 'ws40.js'));
  assert.deepEqual([...seen].map((file) => path.relative(packageRoot, file)).toSorted(), ['localization.js', 'source-modules-core.js', 'stories/tekona/subtitles.json', 'ws40.js']);
  assert.deepEqual([...bare], ['yaml']);
  // yaml itself ships a browser build.
  const yamlPackage = JSON.parse(await readFile(path.join(packageRoot, 'node_modules/yaml/package.json'), 'utf8'));
  assert.equal(typeof yamlPackage.browser, 'object');
});

test('the source split still matches its Node wrapper', async () => {
  const {tekonaSourceModules: fromWrapper} = await import('turbowarp-kamishibai-samples-tekona/source-modules');
  const {tekonaSourceModules: fromCore} = await import('../packages/turbowarp-kamishibai-samples-tekona/source-modules-core.js');
  assert.equal(fromWrapper, fromCore);
  assert.throws(() => fromCore('scenes: {}\ninclude: [a.k4.yml]\n'), {name: 'AssertionError'});
});

test('the check compares the stand and rejected image files too', () => {
  const broken = structuredClone(config);
  broken.suitors[2].standImage = 'stories/tekona/assets/sato-stand.svg';
  broken.suitors[3].rejectedImage = 'stories/tekona/assets/nothing.svg';
  const problems = checkWs40Suitors(broken, source, projectAssets);
  assert(problems.some((problem: string) => problem.startsWith('utabito: standImage')));
  assert(problems.some((problem: string) => problem.startsWith('hataori: rejectedImage')));
});

test('the kime image must stay a relative PNG inside the project', () => {
  for (const kimeFile of ['../kime.png', '/tmp/kime.png', 'ws40/../../kime.png', 'ws40//kime.png', 'C:/kime.png', 'ws40\\kime.png', 'ws40/kime.svg'])
    assert.throws(() => ws40StoryModules(source, config, {mode: 'full', suitorId: 'sato', kimeFile}), /WS40-KIME-FILE/u, kimeFile);
  assert.doesNotThrow(() => ws40StoryModules(source, config, {mode: 'full', suitorId: 'sato', kimeFile: 'ws40/kime.png'}));
});

test('advanced adds only the selected suitor’s rejected art and guard; no-model keeps the art without waits', () => {
  const suitor = config.suitors[0];
  const opts = {suitorId: suitor.id, kimeFile: 'ws40/kime.png', rejectedFile: 'ws40/rejected.png', switches: sceneSwitches};
  for (const mode of ['full', 'scene'] as const) {
    const {files, summary} = ws40StoryModules(source, config, {...opts, mode, modelUrl});
    const story = compose(files);
    assert.deepEqual(summary.recognised, [`${suitor.sceneIds[0]}:${suitor.sprite}:kime`, `${suitor.sceneIds[0]}:${suitor.sprite}:rejected`]);
    assert.deepEqual(story.assets[suitor.rejectedAsset], {kind: 'costume', target: suitor.sprite, file: opts.rejectedFile, bitmapResolution: 2});
    assert.deepEqual(story.assets[suitor.standAsset], {kind: 'costume', target: suitor.sprite, name: 'stand'});
    assert.deepEqual(story.assets[suitor.model].classOrder, ['stand', 'kime', 'rejected']);
    const recognised = ws40PoseSections(story).filter(({guard}) => guard.condition === true);
    assert.deepEqual(recognised.map(({actor, poses}) => [actor, poses]), [[suitor.sprite, ['kime']], [suitor.sprite, ['rejected']]]);
    const fallback = ws40StoryModules(source, config, {...opts, mode});
    assert.deepEqual(fallback.summary.recognised, []);
    assert.equal(compose(fallback.files).assets[suitor.rejectedAsset].file, opts.rejectedFile);
  }
  assert.throws(() => ws40StoryModules(source, config, {...opts, mode: 'scene', rejectedFile: opts.kimeFile}), /WS40-REJECTED-FILE/u);
});
