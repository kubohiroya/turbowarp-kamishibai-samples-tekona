import type {AppRelease} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-release';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFile, mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

import {createDeterministicSb3, importSb3} from '@kubohiroya/sb3-toolchain';
import {parse, stringify} from 'yaml';

import {appBasePath, appRuntimeIdentity, readAppRelease, vendoredExtensionsDirectory} from './app-dependency.ts';
import {appCheckoutDirectory, resolveAppCheckout} from '@kubohiroya/turbowarp-kamishibai-work-tools/app-checkout';
import {buildEditableBlockSource} from './build-dsl4-block-source.ts';
import {arrangeSb3, arrangeSb3File} from './arrange-sb3.ts';
import {buildPackagedWeb} from '@kubohiroya/turbowarp-kamishibai-work-tools/build-packaged-web';
import {showScriptAsBlocks} from './show-script-as-blocks.ts';
import {placeSettingsHats} from './settings-hat-layout.ts';
import {layOutStageScripts, stageLayoutPath} from '@kubohiroya/turbowarp-kamishibai-work-tools/stage-layout';
import type {WebConfig} from '@kubohiroya/turbowarp-kamishibai-work-tools/story-config';
import {assertSameBytes} from '@kubohiroya/turbowarp-kamishibai-work-tools/same-bytes';
import {requireFresh} from '@kubohiroya/turbowarp-kamishibai-work-tools/artifact-freshness';
import {assertWs40Lock, writeWs40Lock} from './tekona-ws40-lock.ts';
import {composeDsl4Source, readExportedDsl4Source} from './simplify-published-dsl4-blocks.ts';
import {tekonaPackageRoot, tekonaSoundRoot, tekonaStoryRoot as storyRoot} from 'turbowarp-kamishibai-samples-tekona';
import {writeTekonaSourceModules} from 'turbowarp-kamishibai-samples-tekona/source-modules';
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import musicCredit from '../packages/turbowarp-kamishibai-samples-tekona/stories/tekona/music-credit.json' with {type: 'json'};
import {
  checkSubmission,
  composeParticipants,
  costumeNames,
  parseSubmission,
  placeholderModelUrl,
} from 'turbowarp-kamishibai-samples-tekona/compose-participants';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const artifactRoot = path.join(projectRoot, 'stories/tekona');
const storyFileAssets = ['assets/dialogue/next-a.svg', 'assets/dialogue/next-b.svg', 'assets/opening/moon-approach.mp4'];
const composeModule = 'resources/tekona-workshop/assistant/compose-participants.js';
const composeTemplate = 'resources/tekona-workshop/assistant/compose.template.html';
/** The assistant page, opened directly from a folder, so the module is inlined as a classic script. */
export const composePage = 'resources/tekona-workshop/assistant/compose.html';

export async function renderComposePage(): Promise<string> {
  const module = await readFile(path.join(tekonaPackageRoot, composeModule), 'utf8');
  const classic = module.replace(/^export (?=(?:async )?function |const )/gmu, '');
  assert(!/^\s*(?:export|import)\b/mu.test(classic), 'The compose module must inline as a classic script.');
  const template = await readFile(path.join(tekonaPackageRoot, composeTemplate), 'utf8');
  assert.equal(template.split('/*COMPOSE_PARTICIPANTS*/').length, 2);
  return template.replace('/*COMPOSE_PARTICIPANTS*/', () => classic.trimEnd());
}
/** Keep brightness on the actor so Scratch carries it across costume crossfades. */
function installActorDimmer(
  project: {targets: {name: string; blocks: Record<string, unknown>}[]},
  stage: {broadcasts: Record<string, string>},
  actorName: string,
  amount: number,
) {
  const actor = project.targets.find(({name}) => name === actorName);
  assert(actor, `Missing dimmer actor: ${actorName}`);

  const trigger = `tekona${actorName}DimmerMessage`;
  const message = `tekona.${actorName.toLowerCase()}.setDimmer`;
  const parameter = `tekona${actorName}DimmerAmount`;
  const signature = {
    tagName: 'mutation', children: [], proccode: 'setDimmer %s',
    argumentids: JSON.stringify([parameter]), warp: 'true',
  };
  assert(!Object.hasOwn(stage.broadcasts, trigger));
  stage.broadcasts[trigger] = message;

  const blocks = {
    [`tekona${actorName}DimmerReceive`]: {
      opcode: 'event_whenbroadcastreceived', next: `tekona${actorName}DimmerCall`, parent: null,
      inputs: {}, fields: {BROADCAST_OPTION: [message, trigger]},
      shadow: false, topLevel: true, x: 40, y: 40,
    },
    [`tekona${actorName}DimmerCall`]: {
      opcode: 'procedures_call', next: null, parent: `tekona${actorName}DimmerReceive`,
      inputs: {[parameter]: [1, [4, String(amount)]]}, fields: {}, mutation: signature, shadow: false, topLevel: false,
    },
    [`tekona${actorName}DimmerDefine`]: {
      opcode: 'procedures_definition', next: `tekona${actorName}DimmerSet`, parent: null,
      inputs: {custom_block: [1, `tekona${actorName}DimmerPrototype`]}, fields: {},
      shadow: false, topLevel: true, x: 40, y: 145,
    },
    [`tekona${actorName}DimmerPrototype`]: {
      opcode: 'procedures_prototype', next: null, parent: `tekona${actorName}DimmerDefine`,
      inputs: {[parameter]: [1, `tekona${actorName}DimmerLabel`]}, fields: {},
      mutation: {...signature, argumentnames: '["amount"]', argumentdefaults: '["0"]'},
      shadow: true, topLevel: false,
    },
    [`tekona${actorName}DimmerLabel`]: {
      opcode: 'argument_reporter_string_number', next: null, parent: `tekona${actorName}DimmerPrototype`,
      inputs: {}, fields: {VALUE: ['amount', null]}, shadow: true, topLevel: false,
    },
    [`tekona${actorName}DimmerSet`]: {
      opcode: 'looks_seteffectto', next: null, parent: `tekona${actorName}DimmerDefine`,
      inputs: {VALUE: [3, `tekona${actorName}DimmerNegate`, [4, '0']]},
      fields: {EFFECT: ['BRIGHTNESS', null]}, shadow: false, topLevel: false,
    },
    [`tekona${actorName}DimmerNegate`]: {
      opcode: 'operator_subtract', next: null, parent: `tekona${actorName}DimmerSet`,
      inputs: {NUM1: [1, [4, '0']], NUM2: [3, `tekona${actorName}DimmerArgument`, [4, '0']]},
      fields: {}, shadow: false, topLevel: false,
    },
    [`tekona${actorName}DimmerArgument`]: {
      opcode: 'argument_reporter_string_number', next: null, parent: `tekona${actorName}DimmerNegate`,
      inputs: {}, fields: {VALUE: ['amount', null]}, shadow: false, topLevel: false,
    },
  };
  if (actorName === 'Tekona') {
    const restore = 'tekona.tekona.restoreLight';
    const id = 'tekonaRestoreLightMessage';
    stage.broadcasts[id] = restore;
    Object.assign(blocks, {
      tekonaRestoreReceive: {...blocks[`tekona${actorName}DimmerReceive`], next: 'tekonaRestoreCall',
        fields: {BROADCAST_OPTION: [restore, id]}, y: 260},
      tekonaRestoreCall: {...blocks[`tekona${actorName}DimmerCall`], parent: 'tekonaRestoreReceive',
        inputs: {[parameter]: [1, [4, '0']]}},
    });
  }
  for (const id of Object.keys(blocks)) assert(!Object.hasOwn(actor.blocks, id));
  Object.assign(actor.blocks, blocks);
}

const sourceName = 'tekona.k4.yml';
const projectAssetsName = 'project-assets-dsl4.yml';
/** Workshop SB3: story sprites, costumes and sounds only; the YAML is opened from the menu. */
export const tekonaWorkshopOutput = 'tekona-workshop-4.0.sb3';
/** The half-finished story embedded for direct playback. */
export const tekonaYamlOutput = 'tekona-4.0.sb3';
/** The half-finished story as script blocks, for reading and editing the existing scenes. */
export const tekonaBlocksOutput = 'tekona-blocks-4.0.sb3';
/**
 * Block-script workshop SB3. Participants bring back a sleeping suitor: they set its model URL and
 * turn its story constant (useRyoshi, ...) on. It is the block story itself, kept under its own
 * name for the workshop handouts.
 */
export const tekonaBlockWorkshopOutput = 'tekona-workshop-blocks-4.0.sb3';
const workshopConfigName = 'workshop.config.json';
/** The prepared suitors in story order; participants precede the final defender. */
export const preparedScenes = ['ryoshi', 'sato', 'utabito', 'hataori', 'kokufu', 'gunji', 'miyako', 'sakimori'];

interface WorkshopConfig {
  formatVersion: 1;
  blockWorkshop: {
    slots: number;
    sampleModelUrl: string;
    /** Optional pre-uploaded model per seat ("01": URL); other seats use the sample model. */
    slotModelUrls?: Record<string, string>;
    slotCostumes: {stand: string; kime: string; rejected: string};
  };
  /** Scenes kept behind "use this part" switched by a boolean story constant of tekona.k4.yml. */
  sceneSwitches?: Record<string, string>;
}

/** Seat numbers 01…NN of the block-script workshop slots. */
export function slotSeats(count: number): string[] {
  return Array.from({length: count}, (_, index) => String(index + 1).padStart(2, '0'));
}

/** A board submission in the handout format, used to check that the template still composes. */
export const sampleSubmission = `席番号：01
作者の名前（紙芝居に表示してよい名前）：リハーサル
求婚者の名前：入江の漁師
決めポーズの説明：網を投げるように、両うでを斜め上へ！
落胆のポーズの説明：両手で頭をかかえて、うなだれる……。
求婚の言葉：この入江でいちばんの魚を、毎朝とどけよう！
手児奈の断りの言葉：お魚はうれしいけれど、心はさしあげられません。
断られたときの一言：……魚は逃げても、またとれるさ。
手児奈の心は揺れたか（揺れた／揺れなかった）：揺れた
モデルのリンク：${placeholderModelUrl}`;

async function record(root: string, filename: string) {
  const bytes = await readFile(path.join(root, filename));
  return {
    path: filename,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

interface TekonaPreview {
  appRoot: string;
  basePath: string;
  outputDirectory: string;
}

/** The offline Web player of the Tekona story; ws40 packages its rehearsal builds the same way. */
export function tekonaWebConfig(story: {textStyles: {openingCaption: {color: string}}}): WebConfig {
  return {
    enabled: true,
    inputProfile: 'dsl4-offline',
    outputDirectory: 'web-4.0',
    outputFilename: 'index.html',
    maxOutputBytes: 64 * 1024 * 1024,
    scriptMode: 'embedded',
    assets: 'embedded',
    audioUnlock: {enabled: true},
    packager: {
      package: '@turbowarp/packager',
      version: '3.13.0',
      options: {
        target: 'html',
        autoplay: true,
        customCss: [
          '[data-bubble-layer="body"][data-bubble-style="NORMAL"] { opacity: 0.8; }',
          '[data-bubble-layer="body"][data-bubble-style="NARRATION"] path { fill: #404040; fill-opacity: 0.75; stroke: none; }',
          '[data-bubble-layer="body"][data-bubble-style="NARRATION"] ~ [data-bubble-layer="text"] :is(text, tspan) { fill: #e6e6e6; }',
          // Keep the opening quotation above the ridge without changing its fade or line layout.
          '[data-bubble-surface]:has(> [data-bubble-style="NO_BUBBLE"]) { translate: 0 -60px; }',
          // The rich-text bubble uses its own SVG text, including the ruby annotations.
          `[data-bubble-layer="body"][data-bubble-style="NO_BUBBLE"] ~ [data-bubble-layer="text"] :is(text, tspan) {
              fill: ${story.textStyles.openingCaption.color};
              stroke: #1d2b43;
              stroke-width: 0.85px;
              stroke-linejoin: round;
              paint-order: stroke fill;
            }`,
        ].join('\n'),
        app: {windowTitle: '市川市国府台の伝承物語　真間の手児奈 | TurboWarp紙芝居'},
        cloudVariables: {mode: 'disabled'},
      },
    },
    allowedOnlineDependencies: [],
    runtimeCapabilities: [],
  };
}

/** Published builds use the pin; an explicit local preview writes only to .tmp. */
export async function buildTekona({writeLock = false, writeSb3 = false, outputDirectory, preview, webRelease}: {
  writeLock?: boolean;
  /** Write the SB3 files that the lock already records, instead of comparing them with local ones. */
  writeSb3?: boolean;
  outputDirectory?: string; preview?: TekonaPreview; webRelease?: AppRelease;
} = {}) {
  const release = await readAppRelease(storyRoot);
  const defaults = await readAppRelease();
  const tekonaAppRoot = release.commit === defaults.commit ? undefined : (
    process.env.TURBOWARP_KAMISHIBAI_TEKONA_APP_ROOT ??
    path.join(projectRoot, '.tmp/turbowarp-kamishibai-app-tekona')
  );
  const builder = preview ? {
    root: path.resolve(preview.appRoot),
    cli: path.join(path.resolve(preview.appRoot), 'bin/turbowarp-kamishibai.mjs'),
    authorOptions: ['--block-sections', 'true'],
  } : resolveAppCheckout(tekonaAppRoot ?? appCheckoutDirectory(projectRoot), {runtime: appRuntimeIdentity(release)});
  const packageJson = JSON.parse(await readFile(path.join(builder.root, 'package.json'), 'utf8'));
  if (!preview) assert.equal(packageJson.version, release.version);
  const basePath = preview ? path.resolve(preview.basePath) : appBasePath(release.version);
  const destination = preview ? path.resolve(preview.outputDirectory) : artifactRoot;
  if (preview) {
    assert(destination.startsWith(path.join(projectRoot, '.tmp') + path.sep), 'Preview output must stay under .tmp.');
    assert(writeLock, 'A local preview must explicitly write its separate outputs.');
    await mkdir(destination, {recursive: true});
  }
  const base = await readFile(basePath);
  if (!preview) {
    assert.equal(base.length, release.artifact.size);
    assert.equal(createHash('sha256').update(base).digest('hex'), release.artifact.sha256);
  }
  const temporary = await mkdtemp(path.join(tmpdir(), 'kamishibai-tekona-'));
  const run = (args: string[], cli = builder.cli) =>
    execFileSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
  const build = (projectDirectory: string, base: string, output: string, localized: boolean, webCli?: string) =>
    run([
      'build-dsl4', '--embedded-source-documents',
      ...(localized ? ['--localized-story'] : []),
      '--base', base,
      '--project-root', projectDirectory,
      '--source', sourceName,
      '--output', output,
      '--control-profile', 'production',
      // The keymap rewinds with history.previousAction/previousScene (App 4.0.40+).
      '--history-navigation-available',
      '--channel', 'bundled',
      '--replace-existing',
      // Keep assets inside the project: since 4.0.105 Standard remote-cacheable builds default to root
      // binary entries, which need the App's own Packager entry source that buildRemoteWeb does not install.
      ...(webCli ? ['--runtime-binding', 'remote-cacheable', '--runtime-version', 'latest-compatible',
        '--disable-root-binary-entries'] : []),
    ], webCli);
  try {
    let released: ReturnType<typeof unzipSync> | undefined;
    const musicBytes = await Promise.all(musicCredit.tracks.map(async (track) => {
      const local = path.join(storyRoot, track.file);
      let bytes = writeLock ? await readFile(local).catch(error => {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        return undefined;
      }) : undefined;
      if (!bytes) {
        released ??= unzipSync(await readFile(path.join(artifactRoot, tekonaYamlOutput)));
        const project = JSON.parse(strFromU8(released['project.json']!)) as {
          targets: {sounds: {name: string; md5ext: string}[]}[];
        };
        const sound = project.targets.flatMap(target => target.sounds).find(({name}) => name === track.title);
        assert(sound, `The released Tekona SB3 does not contain ${track.title}. Run prepare-music.mjs.`);
        assert(released[sound.md5ext], `The released Tekona SB3 is missing ${sound.md5ext}.`);
        bytes = Buffer.from(released[sound.md5ext]);
      }
      assert.equal(createHash('sha256').update(bytes).digest('hex'), track.encodedSha256,
        `${track.title}: the soundtrack does not match music-credit.json.`);
      return bytes;
    }));
    const installBgmAssets = (original: Uint8Array) => {
      const archive = unzipSync(original);
      const project = JSON.parse(strFromU8(archive['project.json']!));
      const stage = project.targets.find((target: {isStage: boolean}) => target.isStage);
      assert(stage, 'The App base must have a stage for its BGM assets.');
      installActorDimmer(project, stage, 'Stork', 54);
      installActorDimmer(project, stage, 'Tekona', 24);
      for (const [index, track] of musicCredit.tracks.entries()) {
        const bytes = musicBytes[index]!;
        const assetId = createHash('md5').update(bytes).digest('hex');
        const md5ext = assetId + '.mp3';
        const rate = 44100;
        archive[md5ext] = bytes;
        stage.sounds.push({
          name: track.title, assetId, md5ext, dataFormat: 'mp3', format: '', rate,
          sampleCount: Math.round(track.seconds * rate),
        });
      }
      archive['project.json'] = strToU8(JSON.stringify(project));
      return zipSync(archive, {mtime: new Date(1980, 0, 1)});
    };
    const imported = path.join(temporary, 'base-source');
    await importSb3({inputPath: basePath, outputDirectory: imported});
    const allowedAssetRoots = [
      path.join(storyRoot, 'assets'),
      tekonaSoundRoot,
    ];
    // The story without participants: Tekona, the prepared suitors and the narration.
    const storyBase = await createDeterministicSb3(imported, {
      allowedAssetRoots,
      projectAssetsPath: path.join(storyRoot, projectAssetsName),
    });
    const storyBasePath = path.join(temporary, 'story-base.sb3');
    await writeFile(storyBasePath, installBgmAssets(storyBase.archive));

    // Workshop base: one sprite SuitorNN per seat, with placeholder costumes stand/kime/rejected.
    const config = JSON.parse(await readFile(path.join(storyRoot, workshopConfigName), 'utf8')) as WorkshopConfig;
    assert.equal(config.formatVersion, 1);
    const {slots, slotCostumes} = config.blockWorkshop;
    const manifest = parse(await readFile(path.join(storyRoot, projectAssetsName), 'utf8'));
    // The slot manifest is written elsewhere, so resolve every file from the story directory.
    const fromSlotManifest = (file: string) => path.relative(temporary, path.resolve(storyRoot, file));
    for (const asset of Object.values(manifest.assets) as {file: string}[])
      asset.file = fromSlotManifest(asset.file);
    const narration = manifest.sprites.Narration;
    delete manifest.sprites.Narration;
    let layer = Math.max(...Object.values(manifest.sprites as Record<string, {layerOrder: number}>)
      .map(({layerOrder}) => layerOrder));
    for (const nn of slotSeats(slots)) {
      assert(!manifest.sprites[`Suitor${nn}`], `Slot sprite Suitor${nn} is already declared.`);
      manifest.sprites[`Suitor${nn}`] = {...manifest.sprites.Sato, layerOrder: ++layer};
      for (const costume of costumeNames) {
        assert(!manifest.assets[`s${nn}-${costume}`], `Slot costume s${nn}-${costume} is already declared.`);
        manifest.assets[`s${nn}-${costume}`] = {
          ...manifest.assets[`sato-${costume}`],
          target: `Suitor${nn}`,
          name: costume,
          file: fromSlotManifest(slotCostumes[costume as keyof typeof slotCostumes]),
        };
      }
    }
    manifest.sprites.Narration = {...narration, layerOrder: ++layer};
    const slotManifestPath = path.join(temporary, 'slot-project-assets.yml');
    await writeFile(slotManifestPath, stringify(manifest));
    const workshop = await createDeterministicSb3(imported, {allowedAssetRoots, projectAssetsPath: slotManifestPath});
    const workshopPath = path.join(temporary, tekonaWorkshopOutput);
    await writeFile(workshopPath, arrangeSb3(installBgmAssets(workshop.archive)));

    const sourcePath = path.join(storyRoot, sourceName);
    const source = await readFile(sourcePath, 'utf8');
    run(['validate-dsl4', '--input', sourcePath]);
    const authoringRoot = path.join(temporary, 'authoring');
    const switches = config.sceneSwitches ?? {};
    await writeTekonaSourceModules(authoringRoot, source, switches, {localized: true});
    for (const asset of storyFileAssets) {
      const destination = path.join(authoringRoot, asset);
      await mkdir(path.dirname(destination), {recursive: true});
      await copyFile(path.join(storyRoot, asset), destination);
    }
    // The localized CLI keeps its input runtime. Build the standard narrative
    // base first so it also supports disabled recognition and its preload guard.
    const playbackBasePath = path.join(temporary, 'playback-base.sb3');
    build(storyRoot, storyBasePath, playbackBasePath, false);
    const yamlPath = path.join(temporary, tekonaYamlOutput);
    build(authoringRoot, playbackBasePath, yamlPath, true);
    await arrangeSb3File(yamlPath);

    // Use the same track documents in the remote player.
    const carrier = path.join(temporary, 'tekona-remote.sb3');
    if (webRelease) {
      assert(outputDirectory && !preview && !writeLock);
      const {verifiedWebCli} = await import('./tekona-remote-web.ts');
      build(authoringRoot, yamlPath, carrier, true, await verifiedWebCli(webRelease));
      await arrangeSb3File(carrier);
    }

    const arrangement = {arrange: arrangeSb3, placeScripts: placeSettingsHats};
    // Open the distributed story as blocks. The remote player above keeps the plain YAML view.
    await writeFile(yamlPath, await layOutStageScripts(
      await showScriptAsBlocks(await readFile(yamlPath), builder.root),
      {layoutPath: stageLayoutPath(preview ? destination : storyRoot, tekonaYamlOutput), writeLock, ...arrangement},
    ));

    // The participant template must still compose into a valid story.
    const submission = parseSubmission(sampleSubmission);
    assert.deepEqual(checkSubmission(submission), []);
    const composedPath = path.join(temporary, 'composed.k4.yml');
    await writeFile(composedPath, composeParticipants(source, [submission]));
    run(['validate-dsl4', '--input', composedPath]);

    // Keep the original Japanese narration and ruby for block editing.
    await writeTekonaSourceModules(authoringRoot, source, switches, {splitAssets: true});
    const authoringBasePath = path.join(temporary, 'block-authoring-base.sb3');
    build(authoringRoot, storyBasePath, authoringBasePath, false);
    const authoredPath = path.join(temporary, 'authored-blocks.sb3');
    run([
      'author-block-dsl',
      '--base', authoringBasePath,
      '--input', path.join(authoringRoot, sourceName),
      '--output', authoredPath,
      ...builder.authorOptions,
    ]);
    // The legacy reader collects separate configuration hats into the entry. Attach their
    // declarations to the owning documents before the App validates and migrates them.
    const {mergeKamishibaiConfigurationDeclarations} = await import(pathToFileURL(path.join(
      builder.root, 'dist/dsl4/embedded-yaml-include-views.js',
    )).href);
    const authored = unzipSync(await readFile(authoredPath));
    const withDocumentBodies = mergeKamishibaiConfigurationDeclarations(
      JSON.parse(strFromU8(authored['project.json']!)),
    );
    authored['project.json'] = strToU8(JSON.stringify(withDocumentBodies));
    await writeFile(authoredPath, zipSync(authored, {mtime: new Date(1980, 0, 1)}));
    const blocksPath = path.join(temporary, tekonaBlocksOutput);
    await writeFile(blocksPath, await layOutStageScripts(await buildEditableBlockSource(
      authoredPath,
      path.join(temporary, 'block-source'),
      await readFile(authoringBasePath),
      builder.root,
      sourceName,
    ), {layoutPath: stageLayoutPath(preview ? destination : storyRoot, tekonaBlocksOutput), writeLock, ...arrangement}));
    const exported = path.join(temporary, 'exported');
    const exportResult = run(['export-block-dsl', '--input', blocksPath, '--output-dir', exported, '--name', 'tekona', '--format', 'json']);
    const project = JSON.parse(strFromU8(unzipSync(await readFile(blocksPath))['project.json']!));
    const exportedStory = parse(await readExportedDsl4Source(exportResult, builder.root, project));
    const authoringStory = parse(await composeDsl4Source(
      await readFile(path.join(authoringRoot, sourceName), 'utf8'), builder.root, authoringRoot, project,
    ));
    assert.deepEqual(exportedStory.assets, authoringStory.assets, 'The block source must preserve every asset declaration.');
    // A switched scene whose constant is off stays in the SB3 but is not composed.
    const story = parse(source);
    assert.deepEqual(
      Object.keys(exportedStory.scenes),
      Object.keys(story.scenes).filter((scene) =>
        switches[scene] === undefined || story.constants?.[switches[scene]] === true),
      'The block scenes must match the half-finished source.',
    );

    // Block-script workshop: the block story itself (see tekonaBlockWorkshopOutput).
    await copyFile(blocksPath, path.join(temporary, tekonaBlockWorkshopOutput));

    const lock = {
      formatVersion: 1,
      runtime: preview ? {
        unpublished: true,
        version: packageJson.version,
        basedOn: appRuntimeIdentity(release),
        baseSize: base.length,
        baseSha256: createHash('sha256').update(base).digest('hex'),
      } : appRuntimeIdentity(release),
      builder: {
        package: packageJson.name,
        version: packageJson.version,
        commit: preview ? execFileSync('git', ['rev-parse', 'HEAD'], {cwd: builder.root, encoding: 'utf8'}).trim() : release.commit,
        ...(preview ? {unpublished: true, sourceFiles: await Promise.all([
          'package.json', 'schema/dsl-4-narrative-control.schema.json', 'schema/dsl-4-editor.schema.json',
          'src/dsl4/narrative-control.ts', 'src/dsl4/structured-block-source-codec.ts',
          'src/dsl4/definition-references.ts',
        ].map((name) => record(builder.root, name)))} : {}),
      },
      sources: [
        ...(await Promise.all([sourceName, projectAssetsName, 'app-release.json', 'music-credit.json', ...storyFileAssets]
          .map((name) => record(storyRoot, name)))),
        await record(tekonaPackageRoot, composeModule),
        await record(tekonaPackageRoot, composeTemplate),
        await record(storyRoot, workshopConfigName),
        await record(tekonaPackageRoot, 'source-modules.js'),
        await record(tekonaPackageRoot, 'source-modules-core.js'),
        await record(tekonaPackageRoot, 'localization.js'),
        await record(storyRoot, 'subtitles.json'),
      ],
      outputs: {
        workshop: await record(temporary, tekonaWorkshopOutput),
        yaml: await record(temporary, tekonaYamlOutput),
        blocks: await record(temporary, tekonaBlocksOutput),
        blockWorkshop: await record(temporary, tekonaBlockWorkshopOutput),
      },
    };
    // オフラインで遊ぶ向けのWeb版。台本・素材・実行基盤をすべてHTMLへ埋め込む。
    // ワークショップ用のSB3は参加者が編集するためのものなので、Web版は作らない。
    const webConfig = tekonaWebConfig(story);
    const web = await buildPackagedWeb({
      vendoredExtensionsDirectory,
      inputSb3Path: path.join(temporary, tekonaYamlOutput),
      outputSampleDirectory: temporary,
      rawWebConfig: webConfig,
      // Applies to this packaged Web player, never the SB3 or other stories.
      enableSvgRenderCache: !preview,
    });
    assert.equal(web.enabled, true, 'The tekona Web artifact must be built.');
    (lock as Record<string, unknown>).web = web;
    const outputNames = [
      tekonaWorkshopOutput,
      tekonaYamlOutput,
      tekonaBlocksOutput,
      tekonaBlockWorkshopOutput,
    ];
    const lockPath = path.join(preview ? destination : storyRoot, 'dsl4-artifacts.lock.json');
    const page = await renderComposePage();
    if (writeLock) {
      await mkdir(destination, {recursive: true});
      await writeFile(preview ? path.join(destination, 'compose.html') : path.join(tekonaPackageRoot, composePage), page);
      for (const name of outputNames)
        await copyFile(path.join(temporary, name), path.join(destination, name));
      await mkdir(path.join(destination, 'web-4.0'), {recursive: true});
      await copyFile(path.join(temporary, 'web-4.0/index.html'), path.join(destination, 'web-4.0/index.html'));
      await writeFile(lockPath, JSON.stringify(lock, null, 2) + '\n');
      // ws40 builds on the workshop SB3 written here, so its record moves with this lock.
      if (!preview) await writeWs40Lock(lock);
    } else {
      await requireFresh(() => assertWs40Lock(lock));
      await requireFresh(async () =>
        assert.deepEqual(
          lock,
          JSON.parse(await readFile(lockPath, 'utf8')),
          'Tekona workshop artifacts are stale; run update:tekona.',
        ),
      );
      await requireFresh(async () =>
        assertSameBytes(
          Buffer.from(page),
          await readFile(path.join(tekonaPackageRoot, composePage)),
          `${composePage} is stale; run update:tekona.`,
        ),
      );
      // The lock comparison above covers what this build produced. The files beside the story are
      // a separate thing: they are what sb3:publish uploads and what the site and the checks read,
      // and only --write-lock ever wrote them. They went two App generations stale without anything
      // noticing, so compare them too.
      for (const name of outputNames) {
        if (writeSb3) {
          await copyFile(path.join(temporary, name), path.join(artifactRoot, name));
          continue;
        }
        await requireFresh(async () =>
          assertSameBytes(
            await readFile(path.join(temporary, name)),
            await readFile(path.join(artifactRoot, name)),
            `${name} is stale; run pnpm update:tekona.`,
          ),
        );
      }
    }
    if (outputDirectory && !preview) {
      await mkdir(outputDirectory, {recursive: true});
      const copy = async (from: string, name: string) => {
        await mkdir(path.dirname(path.join(outputDirectory, name)), {recursive: true});
        await copyFile(path.join(from, name), path.join(outputDirectory, name));
      };
      for (const name of [
        'README.md',
        'LICENSES.md',
        'music-credit.json',
        'prepare-music.mjs',
        sourceName,
        'subtitles.json',
        projectAssetsName,
        workshopConfigName,
        'dsl4-artifacts.lock.json',
        'assets/title-card.svg',
        ...storyFileAssets,
        'card-scenes.gif',
        'card-scenes/01.webp',
        'card-scenes/02.webp',
        'card-scenes/03.webp',
        'card-scenes/04.webp',
      ]) await copy(storyRoot, name);
      for (const name of [
        tekonaYamlOutput,
        tekonaBlocksOutput,
        tekonaWorkshopOutput,
        tekonaBlockWorkshopOutput,
        'web-4.0/index.html',
      ]) await copy(temporary, name);
    }
    if (outputDirectory && webRelease) {
      const {buildRemoteWeb} = await import('./tekona-remote-web.ts');
      const remote = await buildRemoteWeb(carrier, outputDirectory, webConfig, webRelease);
      const published = {...lock, web: {...remote, carrier: {sha256: remote.input.sha256, size: remote.input.size}, input: web.input}};
      await writeFile(path.join(outputDirectory, 'dsl4-artifacts.lock.json'), JSON.stringify(published, null, 2) + '\n');
    }
    return lock;
  } finally {
    await rm(temporary, {recursive: true, force: true});
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const value = (name: string) => process.argv[process.argv.indexOf(name) + 1];
  const preview = process.argv.includes('--preview-app') ? {
    appRoot: value('--preview-app'), basePath: value('--preview-base'), outputDirectory: value('--output-dir'),
  } : undefined;
  if (preview) for (const name of ['--preview-app', '--preview-base', '--output-dir'])
    assert(process.argv.includes(name) && value(name) && !value(name).startsWith('--'), `Missing ${name}.`);
  const outputDirectory = process.argv.includes('--work-package')
    ? path.join(projectRoot, '.tmp/work-packages/tekona')
    : undefined;
  assert(!(process.argv.includes('--write-lock') && process.argv.includes('--write-sb3')),
    '--write-sb3 rebuilds what the lock records; --write-lock replaces the record.');
  const lock = await buildTekona({
    writeLock: process.argv.includes('--write-lock'), writeSb3: process.argv.includes('--write-sb3'),
    outputDirectory, preview,
  });
  console.log(`Built tekona ${preview ? 'unpublished local preview' : 'workshop artifacts'} with ${lock.builder.version}.`);
}
