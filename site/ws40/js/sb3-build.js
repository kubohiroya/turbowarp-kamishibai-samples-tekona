import {t} from './i18n.js';
import {suitorName} from './suitor-profiles.js';
// 作品SB3の組み立て（Web Workerの中で動く。ページ・Nodeのテストからも読める）。
//
// 新しいビルダーは持たない。台本は #61 の ws40StoryModules（packages/turbowarp-kamishibai-samples-tekona/ws40.js）が
// 求婚者・モード・決めポーズの絵・モデルURLを当てはめて書き、SB3 は App の ./browser の
// buildDsl4RuntimeComponent が組み立てる。渡す設定は scripts/build-tekona-ws40.ts の CLI 呼び出し
//   build-dsl4 --embedded-source-documents --localized-story --control-profile production --history-navigation-available
//              --channel bundled --replace-existing
// と同じにする（buildOptions）。ここに書くのは、その間の受け渡しだけ。

import {
  PROJECT_ROOT, WorkshopBuildError as Ws40BuildError, buildOptions as workshopBuildOptions, describeBuildError,
  projectFiles as collectFiles,
} from '@kubohiroya/turbowarp-kamishibai-ws/sb3-build.js';
import {detectImageFormat} from '@kubohiroya/turbowarp-kamishibai-ws/image-format.js';

export {PROJECT_ROOT, Ws40BuildError, describeBuildError};

// Enable track resolution both when reading the source graph and when building the runtime.
export function buildOptions(app, input) {
  const options = workshopBuildOptions({
    __proto__: app,
    createDsl4ProductionSourceFrontend: (schema, settings) =>
      app.createDsl4ProductionSourceFrontend(schema, {...settings, localizedStoryEnabled: true}),
  }, input);
  options.featureFlags.dsl4LocalizedStory = true;
  return options;
}

/**
 * 生成要求を ws40StoryModules の引数に直す。modelUrl が空文字ならモデルなし（kimeの認識はしない、#61 の fallback）。
 * 場面の切り替え（sceneSwitches）は workshop.config.json のもの。scene モードでは ws40StoryModules が使わない。
 * @param {{suitorId: string, rejectedPng?: Blob, modelUrl: string, mode: 'full'|'scene', participants?: Array<{suitorId: string, kimePng: Blob, rejectedPng?: Blob, modelUrl: string}>}} request
 * @param {{config: {kimeImage: {file: string}}, workshop: {sceneSwitches?: Record<string, string>}}} materials
 */
function extraOptions(person) {
  if (!/^[a-z][a-z0-9-]*$/u.test(person.suitorId)) throw new Ws40BuildError('WS40-SUITOR', t('求婚者IDが正しくありません。', 'Invalid suitor ID.'));
  const base = `ws40/roster/${person.suitorId}`;
  return {suitorId: person.suitorId, kimeFile: base + '/kime.png', ...(person.rejectedPng ? {rejectedFile: base + '/rejected.png'} : {}),
    ...(person.modelZip ? {modelFile: base + '/model.zip'} : person.modelUrl ? {modelUrl: person.modelUrl} : {})};
}
export function storyModuleOptions(request, {config, workshop}) {
  return {
    mode: request.mode,
    suitorId: request.suitorId,
    kimeFile: config.kimeImage.file,
    ...(request.rejectedPng ? {rejectedFile: 'ws40/rejected.png'} : {}),
    ...(request.modelZip ? {modelFile: 'ws40/model.zip'} : request.modelUrl ? {modelUrl: request.modelUrl} : {}),
    ...(request.mode === 'full' && request.participants?.length ? {participants: request.participants.map(extraOptions)} : {}),
    switches: workshop.sceneSwitches ?? {},
  };
}

export function projectFiles({documents, storyFiles, kimeFile, kimeBytes, rejectedFile, rejectedBytes, extra = {}}) {
  return collectFiles(documents, storyFiles, {[kimeFile]: kimeBytes, ...(rejectedFile ? {[rejectedFile]: rejectedBytes} : {}), ...extra});
}

export function isPng(bytes) {
  return bytes.length > 8 && detectImageFormat(bytes) === 'image/png';
}

/**
 * @typedef {{baseSb3Bytes: Uint8Array, storyText: string, config: any, workshop: any,
 *   storyFiles: Record<string, Uint8Array>, runtimeExtensionSource: string}} Ws40BuildMaterials
 */

/**
 * 作品SB3を1つ組み立てる。
 * @param {{app: any, ws40StoryModules: Function, materials: Ws40BuildMaterials,
 *   request: {suitorId: string, kimePng: Blob, rejectedPng?: Blob, modelUrl: string, mode: 'full'|'scene', participants?: Array<{suitorId: string, kimePng: Blob, rejectedPng?: Blob, modelUrl: string}>}}} input
 * @returns {Promise<{bytes: Uint8Array, summary: any}>}
 */
export async function buildWs40Sb3({app, ws40StoryModules, materials, request}) {
  const kimeBytes = new Uint8Array(await request.kimePng.arrayBuffer());
  if (!isPng(kimeBytes)) throw new Ws40BuildError('WS40-KIME-PNG', t('決めポーズの絵がPNGではありません。', 'The proposal pose must be a PNG.'));
  const rejectedBytes = request.rejectedPng ? new Uint8Array(await request.rejectedPng.arrayBuffer()) : undefined;
  if (rejectedBytes && !isPng(rejectedBytes)) throw new Ws40BuildError('WS40-REJECTED-PNG', t('断られたときのポーズの絵がPNGではありません。', 'The rejection pose must be a PNG.'));
  const options = storyModuleOptions(request, materials);
  const {files: documents, entryPath, summary} = ws40StoryModules(materials.storyText, materials.config, options);
  const extra = {};
  if (options.modelFile) extra[options.modelFile] = new Uint8Array(await request.modelZip.arrayBuffer());
  if (options.participants) for (const [index, person] of options.participants.entries()) {
    const requestPerson = request.participants[index];
    if (person.modelFile) extra[person.modelFile] = new Uint8Array(await requestPerson.modelZip.arrayBuffer());
    for (const [name, blob] of [[person.kimeFile, requestPerson.kimePng], [person.rejectedFile, requestPerson.rejectedPng]]) {
      if (!name) continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!isPng(bytes)) {
        const suitor = materials.config.suitors.find(item => item.id === person.suitorId);
        const who = suitor ? suitorName(suitor) : person.suitorId;
        const image = name === person.rejectedFile ? t('「B. 発展」の2枚目の絵', 'the second image for B. Advanced') : t('決めポーズの絵', 'Proposal pose');
        throw new Ws40BuildError('WS40-ROSTER-PNG', t(
          `②で「${who}」を選び、⑥で${image}を取り込み直してください。⑦で進め方を選び、「次へ」を押してください。`,
          `Choose ${who} in ② and import ${image} again in ⑥. Choose how to play in ⑦ and select “Next”.`,
        ));
      }
      extra[name] = bytes;
    }
  }
  const files = projectFiles({documents, storyFiles: materials.storyFiles, kimeFile: options.kimeFile, kimeBytes, rejectedFile: options.rejectedFile, rejectedBytes, extra});
  const built = await app.buildDsl4RuntimeComponent(buildOptions(app, {
    baseSb3Bytes: materials.baseSb3Bytes,
    entryPath,
    runtimeExtensionSource: materials.runtimeExtensionSource,
    files,
  }));
  return {bytes: built.bytes, summary};
}

function detail(record) {
  const first = record.diagnostics?.find((item) => item && typeof item.message === 'string');
  const text = first?.message ?? record.message;
  return record.code && !text.includes(record.code) ? `${record.code}: ${text}` : text;
}

/**
 * The portal uses the word “model” or “モデル” to route students to the trainer.
 * @param {ReturnType<typeof describeBuildError>} record
 */
export function buildMessage(record) {
  const code = record.code ?? '';
  const text = `${record.message} ${JSON.stringify(record.diagnostics ?? [])}`;
  if (code === 'WS40-MODEL-URL') return t(
    'モデルのURLが正しくありません。https:// で始まり / で終わる共有URLを確かめてください。',
    'Check the model sharing URL. It should start with https:// and end with /.',
  );
  if (code.startsWith('WS40-REJECTED-')) return t('⑥の「B. 発展」で2枚目の「断られたときのポーズの絵」を取り込み直してください。', 'In ⑥, import the second image (rejection pose) again for B. Advanced.');
  if (code === 'WS40-KIME-PNG' || code === 'WS40-KIME-FILE') return t(
    '決めポーズの絵を作品に入れられませんでした。絵を取り込み直してください。',
    'Could not add the proposal pose to the story. Import the image again.',
  );
  if (code === 'WS40-SUITOR') return t('この求婚者では作品をつくれません。求婚者を選び直してください。', 'Cannot build the story with this suitor. Choose a suitor again.');
  if (code === 'WS-NETWORK' || code === 'WS40-NETWORK') return record.message;
  if (/^K4-/u.test(code) || record.name === 'Dsl4BuildError' || record.name === 'Sb3BuilderError') {
    if (/model|teachable/iu.test(text))
      return t(
        `ポーズのモデルの設定を作品に入れられませんでした（${detail(record)}）。モデルのURLを確かめてください。`,
        `Could not add the pose model (${detail(record)}). Check the model URL.`,
      );
    if (/K4-IMAGE|costume|\.png/iu.test(text))
      return t(
        `決めポーズの絵を作品に入れられませんでした（${detail(record)}）。絵を取り込み直してください。`,
        `Could not add the proposal pose (${detail(record)}). Import the image again.`,
      );
    return t(`台本を作品に組み立てられませんでした（${detail(record)}）。`, `Could not build the story from the script (${detail(record)}).`);
  }
  return record.message || t('原因の分からないエラーです。', 'An unknown error occurred.');
}

// Preserve the previous API for Japanese callers.
export {buildMessage as japaneseBuildMessage};
