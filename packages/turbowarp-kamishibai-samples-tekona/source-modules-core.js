// 台本の分割（ブラウザでも使える部分）。node:* を使わない。ws40.js もここだけを読む。
import {parse, stringify} from 'yaml';
import {localizeTekona} from './localization.js';

/** Throw an AssertionError-like error without node:assert, so browsers can bundle this module. */
function check(condition, message) {
  if (condition) return;
  const error = new Error(message);
  error.name = 'AssertionError';
  error.code = 'ERR_ASSERTION';
  throw error;
}

const assetModuleNames = new Map([
  ['image', 'images'],
  ['backdrop', 'backdrops'],
  ['costume', 'costumes'],
  ['sound', 'sounds'],
  ['recognitionModel', 'recognition-models'],
]);

/** Declarations per block-script document, so that one Stage script stays about 50 blocks at most. */
const definitionChunkSize = 40;

/** Split `entries` into numbered documents of at most definitionChunkSize declarations. */
function chunked(stem, entries) {
  if (entries.length <= definitionChunkSize) return [[`${stem}.k4.yml`, entries]];
  return Array.from({length: Math.ceil(entries.length / definitionChunkSize)}, (_, index) => [
    `${stem}-${index + 1}.k4.yml`,
    entries.slice(index * definitionChunkSize, (index + 1) * definitionChunkSize),
  ]);
}

function assetModules(assets = {}) {
  const groups = new Map();
  for (const [id, asset] of Object.entries(assets)) {
    const kind = typeof asset === 'string' ? asset.split(':', 1)[0] : asset?.kind;
    const family = kind === 'costume' && /^([a-z][a-z0-9-]+)-[0-9]{2}$/u.exec(id)?.[1];
    const name = family ? `motion-${family}` : assetModuleNames.get(kind) ?? 'other';
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push([id, asset]);
  }
  const modules = new Map();
  for (const [name, entries] of groups)
    for (const [filename, chunk] of chunked(`assets-${name}`, entries))
      modules.set(filename, {assets: Object.fromEntries(chunk)});
  return modules;
}

/**
 * The block build's definition documents: assets by kind (motion families apart, large kinds in
 * chunks), actors in chunks, and the text and bubble styles. The entry includes them through one
 * index document, so that its own script does not list every definition document.
 */
function definitionModules(definitions) {
  const modules = assetModules(definitions.assets);
  delete definitions.assets;
  for (const [filename, chunk] of chunked('actors', Object.entries(definitions.actors ?? {})))
    if (chunk.length) modules.set(filename, {actors: Object.fromEntries(chunk)});
  delete definitions.actors;
  const styles = Object.fromEntries(['textStyles', 'bubbleStyles']
    .filter((key) => Object.hasOwn(definitions, key))
    .map((key) => [key, definitions[key]]));
  if (Object.keys(styles).length) modules.set('styles.k4.yml', styles);
  for (const key of Object.keys(styles)) delete definitions[key];
  return modules;
}

const definitionIndex = 'definitions.k4.yml';

/**
 * Split scenes into documents. The block build also opts into separate definition documents
 * (assets, actors and styles) behind one index document.
 *
 * `switches` maps a scene to a boolean story constant. That scene's include is kept behind "use
 * this part" switched by the constant (a top-level `invalidate` placed `after` the plain include
 * before it), so turning the constant on composes the scene back in its story position.
 */
export function tekonaSourceModules(
  source,
  entryPath = 'tekona.k4.yml',
  switches = {},
  {splitAssets = false, localized = false} = {},
) {
  const document = parse(source);
  check(document.scenes && !document.include && !document.invalidate,
    'Tekona input must be the composed authoring source.');
  const tracks = localized ? localizeTekona(document, switches) : {};
  const {scenes, ...definitions} = document;
  const byAssetGroup = splitAssets ? definitionModules(definitions) : new Map();
  if (byAssetGroup.size) byAssetGroup.set(definitionIndex, {include: [...byAssetGroup.keys()]});
  const entries = Object.entries(scenes);
  check(entries.length > 0, 'Tekona input needs a scene.');
  for (const [scene] of entries) check(/^[a-z][a-z0-9-]*$/u.test(scene), 'Unsafe scene filename.');
  const include = [];
  const invalidate = [];
  for (const [scene] of entries) {
    const file = `${scene}.k4.yml`;
    check(!byAssetGroup.has(file), `Scene ${scene} uses a generated asset document name.`);
    const constant = switches[scene];
    if (constant === undefined) {
      include.push(file);
      continue;
    }
    check(typeof definitions.constants?.[constant] === 'boolean',
      `Scene ${scene} needs the boolean story constant ${constant}.`);
    const after = include.at(-1);
    check(after, `Switched scene ${scene} cannot come before every other scene.`);
    invalidate.push({condition: {constant}, after, then: {include: [file]}});
  }
  for (const scene of Object.keys(switches))
    check(Object.hasOwn(scenes, scene), `Switched scene ${scene} is not in the story.`);
  check(!byAssetGroup.has(entryPath), 'The entry uses a generated asset document name.');
  return {
    ...tracks,
    [entryPath]: stringify(
      {
        ...definitions,
        include: [...(byAssetGroup.size ? [definitionIndex] : []), ...include],
        ...(invalidate.length ? {invalidate} : {}),
      },
      {lineWidth: 0},
    ),
    ...Object.fromEntries(Array.from(byAssetGroup, ([filename, module]) => [
      filename, stringify(module, {lineWidth: 0}),
    ])),
    ...Object.fromEntries(entries.map(([scene, body]) => [
      `${scene}.k4.yml`, stringify({scenes: {[scene]: body}}, {lineWidth: 0}),
    ])),
  };
}
