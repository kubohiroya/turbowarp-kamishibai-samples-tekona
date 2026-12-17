// 40分個人改変型ワークショップ（ws40）の台本アダプター。
//
// 既存の台本 tekona.k4.yml と求婚者設定 stories/tekona/ws40/suitors.json から、
// 鑑賞・個人完成版・選択シーンの試演の台本文書を作る。新しい生成器は持たず、出力は
// 既存の分割（tekonaSourceModules）と同じ文書の組で、App の build-dsl4 か
// `@kubohiroya/turbowarp-kamishibai-app/browser` の buildDsl4RuntimeComponent に渡す。
// node:* を使わず、読み込むのは yaml と source-modules-core.js だけなので、ブラウザでもそのまま束ねられる。
import {parse, stringify} from 'yaml';

import {tekonaSourceModules} from './source-modules-core.js';

/** appreciation: 認識待ちなしの鑑賞。full: 個人完成版。scene: 選んだ求婚者の場面だけの試演。 */
export const ws40Modes = Object.freeze(['appreciation', 'full', 'scene']);
/** 台本が参照する、ブラウザでも用意するファイル（build-tekona.ts の storyFileAssets と同じ）。 */
export const ws40StoryFiles = Object.freeze([
  'assets/dialogue/next-a.svg',
  'assets/dialogue/next-b.svg',
  'assets/opening/moon-approach.mp4',
]);

function fail(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
}

function sceneActions(scene) {
  return Array.isArray(scene) ? scene : scene?.actions;
}

/** Find the `{X.pose: {steps}}` action that an `invalidate` keeps off, with its actor and pose names. */
function guardedPose(action) {
  const guard = action?.invalidate;
  if (!guard || !Array.isArray(guard.then)) return undefined;
  for (const inner of guard.then) {
    for (const [key, value] of Object.entries(inner ?? {})) {
      const match = /^([A-Z][A-Za-z0-9]*)\.pose$/u.exec(key);
      if (!match) continue;
      const poses = (value?.steps ?? []).map((step) => step.pose);
      return {guard, actor: match[1], poses};
    }
  }
  return undefined;
}

/** Every pose recognition kept behind an `invalidate`, in story order. */
export function ws40PoseSections(story) {
  const sections = [];
  for (const [sceneId, scene] of Object.entries(story.scenes ?? {})) {
    const visit = (actions) => {
      for (const action of actions ?? []) {
        const found = guardedPose(action);
        if (found) sections.push({sceneId, ...found});
        if (action && typeof action === 'object' && !found) {
          for (const value of Object.values(action)) {
            if (Array.isArray(value)) visit(value);
            else if (value && typeof value === 'object')
              for (const nested of Object.values(value)) if (Array.isArray(nested)) visit(nested);
          }
        }
      }
    };
    visit(sceneActions(scene));
  }
  return sections;
}

/** Pose actions not behind an `invalidate` would wait for recognition in every mode. */
function unguardedPoses(story) {
  const found = [];
  const visit = (sceneId, actions, guarded) => {
    for (const action of actions ?? []) {
      if (!action || typeof action !== 'object') continue;
      for (const [key, value] of Object.entries(action)) {
        if (/\.pose$/u.test(key) && !guarded) found.push(`${sceneId}:${key}`);
        const inner = key === 'invalidate';
        if (Array.isArray(value)) visit(sceneId, value, guarded || inner);
        else if (value && typeof value === 'object')
          for (const nested of Object.values(value))
            if (Array.isArray(nested)) visit(sceneId, nested, guarded || inner);
      }
    }
  };
  for (const [sceneId, scene] of Object.entries(story.scenes ?? {})) visit(sceneId, sceneActions(scene), false);
  return found;
}

/** The last `bgm` before a scene in story order, so a scene played alone keeps its music. */
function bgmBefore(story, sceneId) {
  let current;
  for (const [id, scene] of Object.entries(story.scenes)) {
    if (id === sceneId) return current;
    for (const action of sceneActions(scene) ?? []) {
      if (action?.bgm) current = action.bgm;
      if (action && Object.hasOwn(action, 'stopBgm')) current = undefined;
    }
  }
  return current;
}

/** Check that suitors.json still describes tekona.k4.yml and project-assets-dsl4.yml. */
export function checkWs40Suitors(config, source, projectAssets) {
  const story = typeof source === 'string' ? parse(source) : source;
  const manifest = typeof projectAssets === 'string' ? parse(projectAssets) : projectAssets;
  const problems = [];
  if (config?.formatVersion !== 1) problems.push('formatVersion must be 1');
  const ids = new Set();
  const sections = ws40PoseSections(story);
  for (const suitor of config?.suitors ?? []) {
    const at = (message) => problems.push(`${suitor.id}: ${message}`);
    if (ids.has(suitor.id)) at('duplicate id');
    ids.add(suitor.id);
    if (!manifest?.sprites?.[suitor.sprite]) at(`sprite ${suitor.sprite} is not in project-assets`);
    for (const [field, costume] of [['standAsset', 'stand'], ['kimeAsset', suitor.kimeCostume], ['rejectedAsset', 'rejected']]) {
      const declared = story.assets?.[suitor[field]];
      if (declared?.kind !== 'costume' || declared.target !== suitor.sprite || declared.name !== costume)
        at(`${field} ${suitor[field]} must name costume ${suitor.sprite}/${costume} in the story`);
      const registered = manifest?.assets?.[suitor[field]];
      if (registered?.target !== suitor.sprite || registered?.name !== costume)
        at(`${field} ${suitor[field]} is not registered as ${suitor.sprite}/${costume}`);
    }
    for (const [field, asset] of [['sourceImage', 'kimeAsset'], ['standImage', 'standAsset'], ['rejectedImage', 'rejectedAsset']]) {
      if (`stories/tekona/${manifest?.assets?.[suitor[asset]]?.file}` !== suitor[field])
        at(`${field} ${suitor[field]} is not the registered file of ${suitor[asset]}`);
    }
    if (story.assets?.[suitor.model]?.kind !== 'recognitionModel') at(`model ${suitor.model} is not declared`);
    for (const sceneId of suitor.sceneIds) {
      const scene = story.scenes?.[sceneId];
      if (!scene) at(`scene ${sceneId} is missing`);
      else if (scene.recognitionModel !== suitor.model) at(`scene ${sceneId} does not use ${suitor.model}`);
    }
    const own = sections.filter((section) => section.actor === suitor.sprite);
    const kime = own.filter((section) => section.poses.includes('kime'));
    const rejected = own.filter((section) => section.poses.includes('rejected'));
    if (kime.length !== 1 || rejected.length !== 1)
      at(`needs one guarded kime and one guarded rejected recognition, found ${kime.length} and ${rejected.length}`);
    if (own.some((section) => !suitor.sceneIds.includes(section.sceneId)))
      at('recognises a pose outside its scenes');
    for (const constant of [suitor.sceneSwitch, suitor.poseSwitch])
      if (constant && typeof story.constants?.[constant] !== 'boolean') at(`constant ${constant} is not boolean`);
  }
  const unguarded = unguardedPoses(story);
  if (unguarded.length) problems.push(`pose recognition outside an invalidate: ${unguarded.join(', ')}`);
  return problems;
}

/** A participant image goes beside the story documents: a plain relative path, never outside them. */
function checkKimeFile(kimeFile) {
  const parts = kimeFile.split('/');
  if (kimeFile.startsWith('/') || kimeFile.includes('\\') || /^[A-Za-z]:/u.test(kimeFile) ||
    parts.some((part) => part === '' || part === '.' || part === '..'))
    fail('WS40-KIME-FILE', `the kime image must be a relative path inside the project: ${kimeFile}`);
  if (!/\.png$/iu.test(kimeFile)) fail('WS40-KIME-FILE', `the kime image must be a PNG: ${kimeFile}`);
  return kimeFile;
}

function checkModelUrl(modelUrl) {
  let url;
  try {
    url = new URL(modelUrl);
  } catch {
    fail('WS40-MODEL-URL', `not a URL: ${modelUrl}`);
  }
  if (url.protocol !== 'https:') fail('WS40-MODEL-URL', 'the model URL must use https');
  if (!url.pathname.endsWith('/')) fail('WS40-MODEL-URL', 'the Teachable Machine model URL must end with /');
  return url.href;
}

/**
 * Write the story documents for one ws40 mode.
 *
 * - appreciation: every pose recognition is off; nothing waits for the camera.
 * - full: the whole story; recognises only the chosen suitor's kime by default, with modelUrl.
 * - scene: the chosen suitor's scene alone, with the music that plays there in the story.
 *
 * rejectedFile optionally adds a costume and, with modelUrl, enables the rejected pose guard.
 * Without modelUrl no pose guards wait for the camera.
 */
export function ws40StoryModules(source, config, {
  mode,
  suitorId,
  kimeFile,
  rejectedFile,
  participants = [],
  modelUrl,
  modelFile,
  switches = {},
  entryPath = 'tekona.k4.yml',
} = {}) {
  if (!ws40Modes.includes(mode)) fail('WS40-MODE', `unknown mode ${mode}`);
  const story = parse(source);
  const suitor = suitorId === undefined ? undefined : config.suitors.find(({id}) => id === suitorId);
  if (mode !== 'appreciation' || suitorId !== undefined) {
    if (!suitor) fail('WS40-SUITOR', `unknown suitor ${suitorId}`);
    if (!suitor.selectable) fail('WS40-SUITOR', `${suitorId} is not selectable`);
  }
  if (!Array.isArray(participants) || participants.length > 7 || (mode !== 'full' && participants.length))
    fail('WS40-SUITOR', 'additional suitors are only allowed in a full story, up to eight including the current suitor');
  if (mode === 'appreciation' && (kimeFile || rejectedFile || modelUrl || modelFile))
    fail('WS40-MODE', 'appreciation plays the story as it is, without replacement images or a model');
  const selected = new Map();
  const assignedFiles = new Set();
  function add(person, {kimeFile, rejectedFile, modelUrl, modelFile}) {
    if (!person?.selectable || selected.has(person.sprite))
      fail('WS40-SUITOR', 'unknown or duplicate additional suitor');
    for (const file of [kimeFile, rejectedFile]) {
      if (file === undefined) continue;
      checkKimeFile(file);
      if (assignedFiles.has(file)) fail('WS40-REJECTED-FILE', 'costume file paths must be distinct');
      assignedFiles.add(file);
    }
    if (modelFile && (modelUrl || !/^ws40\/(?:roster\/[a-z][a-z0-9-]*\/)?model\.zip$/u.test(modelFile)))
      fail('WS40-MODEL-FILE', 'invalid local pose model');
    selected.set(person.sprite, {person, kimeFile, rejectedFile, modelFile, url: modelUrl ? checkModelUrl(modelUrl) : undefined});
  }
  if (suitor) add(suitor, {kimeFile, rejectedFile, modelUrl, modelFile});
  for (const entry of participants) {
    if (!entry?.kimeFile) fail('WS40-SUITOR', 'additional suitors need a kime image');
    add(config.suitors.find(person => person.id === entry.suitorId), entry);
  }
  const url = suitor && selected.get(suitor.sprite)?.url;
  const recognised = [];
  for (const section of ws40PoseSections(story)) {
    const entry = selected.get(section.actor);
    const pose = section.poses.includes('kime') ? 'kime'
      : entry?.rejectedFile && section.poses.includes('rejected') ? 'rejected' : undefined;
    const on = Boolean((entry?.url || entry?.modelFile) && pose) && mode !== 'appreciation';
    section.guard.condition = on;
    if (on) recognised.push(`${section.sceneId}:${section.actor}:${pose}`);
  }
  for (const other of config.suitors) if (other.poseSwitch) story.constants[other.poseSwitch] = false;
  for (const {person, kimeFile, rejectedFile, url, modelFile} of selected.values()) {
    if (person.sceneSwitch) story.constants[person.sceneSwitch] = true;
    if (url || modelFile) story.assets[person.model] = {
      ...story.assets[person.model], ...(modelFile ? {file: modelFile, delivery: 'embedded', source: undefined}
        : {source: {url}, classOrder: rejectedFile ? ['stand', 'kime', 'rejected'] : ['stand', 'kime']}),
    };
    const bitmapResolution = config.kimeImage?.bitmapResolution ?? 2;
    if (kimeFile) story.assets[person.kimeAsset] = {kind: 'costume', target: person.sprite, file: kimeFile, bitmapResolution};
    if (rejectedFile) story.assets[person.rejectedAsset] = {kind: 'costume', target: person.sprite, file: rejectedFile, bitmapResolution};
  }

  let sceneSwitches = switches;
  if (mode === 'scene') {
    const music = bgmBefore(story, suitor.sceneIds[0]);
    const scenes = {};
    for (const [index, sceneId] of suitor.sceneIds.entries()) {
      const scene = story.scenes[sceneId];
      const actions = [...sceneActions(scene)];
      if (index === 0 && music) {
        const {transition: _transition, ...start} = music;
        actions.unshift({bgm: start});
      }
      scenes[sceneId] = Array.isArray(scene) ? actions : {...scene, actions};
    }
    story.scenes = scenes;
    sceneSwitches = {};
  }
  const files = tekonaSourceModules(stringify(story, {lineWidth: 0}), entryPath, sceneSwitches, {localized: true});
  return {
    files,
    entryPath,
    summary: {
      mode,
      suitorId: suitor?.id,
      scenes: Object.keys(story.scenes),
      recognised,
      kimeReplaced: Boolean(suitor && kimeFile),
      modelUrl: url,
    },
  };
}
