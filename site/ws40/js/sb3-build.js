// 作品SB3の組み立て（Web Workerの中で動く。ページ・Nodeのテストからも読める）。
//
// 新しいビルダーは持たない。台本は #61 の ws40StoryModules（packages/turbowarp-kamishibai-samples-tekona/ws40.js）が
// 求婚者・モード・決めポーズの絵・モデルURLを当てはめて書き、SB3 は App の ./browser の
// buildDsl4RuntimeComponent が組み立てる。渡す設定は scripts/build-tekona-ws40.ts の CLI 呼び出し
//   build-dsl4 --embedded-source-documents --control-profile production --history-navigation-available
//              --channel bundled --replace-existing
// と同じにする（buildOptions）。ここに書くのは、その間の受け渡しだけ。

import {
  PROJECT_ROOT, WorkshopBuildError as Ws40BuildError, buildOptions, describeBuildError,
  projectFiles as collectFiles,
} from '@kubohiroya/turbowarp-kamishibai-ws/sb3-build.js';
import {detectImageFormat} from '@kubohiroya/turbowarp-kamishibai-ws/image-format.js';

export {PROJECT_ROOT, Ws40BuildError, buildOptions, describeBuildError};

/**
 * 生成要求を ws40StoryModules の引数に直す。modelUrl が空文字ならモデルなし（kimeの認識はしない、#61 の fallback）。
 * 場面の切り替え（sceneSwitches）は workshop.config.json のもの。scene モードでは ws40StoryModules が使わない。
 * @param {{suitorId: string, rejectedPng?: Blob, modelUrl: string, mode: 'full'|'scene', participants?: Array<{suitorId: string, kimePng: Blob, rejectedPng?: Blob, modelUrl: string}>}} request
 * @param {{config: {kimeImage: {file: string}}, workshop: {sceneSwitches?: Record<string, string>}}} materials
 */
function extraOptions(person) {
  if (!/^[a-z][a-z0-9-]*$/u.test(person.suitorId)) throw new Ws40BuildError('WS40-SUITOR', '求婚者IDが正しくありません。');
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
  if (!isPng(kimeBytes)) throw new Ws40BuildError('WS40-KIME-PNG', '決めポーズの絵がPNGではありません。');
  const rejectedBytes = request.rejectedPng ? new Uint8Array(await request.rejectedPng.arrayBuffer()) : undefined;
  if (rejectedBytes && !isPng(rejectedBytes)) throw new Ws40BuildError('WS40-REJECTED-PNG', '断られたときのポーズの絵がPNGではありません。');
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
        const who = materials.config.suitors.find(item => item.id === person.suitorId)?.displayName ?? person.suitorId;
        const image = name === person.rejectedFile ? '「B. 発展」の2枚目の絵' : '決めポーズの絵';
        throw new Ws40BuildError('WS40-ROSTER-PNG', `②で「${who}」を選び、⑥で${image}を取り込み直してください。⑦で進め方を選び、「次へ」を押してください。`);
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
 * 失敗を、参加者が次に何をすればよいか分かる日本語にする。モデルに関わるものは「モデル」を含め、
 * app.js の showBuildError がTMの工程へ案内する。絵に関わるものは取り込みの工程へ案内される。
 * @param {ReturnType<typeof describeBuildError>} record
 */
export function japaneseBuildMessage(record) {
  const code = record.code ?? '';
  const text = `${record.message} ${JSON.stringify(record.diagnostics ?? [])}`;
  if (code === 'WS40-MODEL-URL') return 'モデルのURLが正しくありません。https:// で始まり / で終わる共有URLを確かめてください。';
  if (code.startsWith('WS40-REJECTED-')) return '⑥の「B. 発展」で2枚目の「断られたときのポーズの絵」を取り込み直してください。';
  if (code === 'WS40-KIME-PNG' || code === 'WS40-KIME-FILE') return '決めポーズの絵を作品に入れられませんでした。絵を取り込み直してください。';
  if (code === 'WS40-SUITOR') return 'この求婚者では作品をつくれません。求婚者を選び直してください。';
  if (code === 'WS-NETWORK' || code === 'WS40-NETWORK') return record.message;
  if (/^K4-/u.test(code) || record.name === 'Dsl4BuildError' || record.name === 'Sb3BuilderError') {
    if (/model|teachable/iu.test(text))
      return `ポーズのモデルの設定を作品に入れられませんでした（${detail(record)}）。モデルのURLを確かめてください。`;
    if (/K4-IMAGE|costume|\.png/iu.test(text))
      return `決めポーズの絵を作品に入れられませんでした（${detail(record)}）。絵を取り込み直してください。`;
    return `台本を作品に組み立てられませんでした（${detail(record)}）。`;
  }
  return record.message || '原因の分からないエラーです。';
}
