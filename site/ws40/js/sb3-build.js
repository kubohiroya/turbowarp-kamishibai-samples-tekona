// 作品SB3の組み立て（Web Workerの中で動く。ページ・Nodeのテストからも読める）。
//
// 新しいビルダーは持たない。台本は #61 の ws40StoryModules（packages/turbowarp-kamishibai-samples-tekona/ws40.js）が
// 求婚者・モード・決めポーズの絵・モデルURLを当てはめて書き、SB3 は App の ./browser の
// buildDsl4RuntimeComponent が組み立てる。渡す設定は scripts/build-tekona-ws40.ts の CLI 呼び出し
//   build-dsl4 --embedded-source-documents --control-profile production --history-navigation-available
//              --channel bundled --replace-existing
// と同じにする（buildOptions）。ここに書くのは、その間の受け渡しだけ。

/** メモリ上のプロジェクトの置き場所（CLI の --project-root にあたる）。 */
export const PROJECT_ROOT = '/project';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 生成の失敗。code は WS40-…（入力）か、App の K4-…（台本・素材）。 */
export class Ws40BuildError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'Ws40BuildError';
    this.code = code;
  }
}

/**
 * 生成要求を ws40StoryModules の引数に直す。modelUrl が空文字ならモデルなし（kimeの認識はしない、#61 の fallback）。
 * 場面の切り替え（sceneSwitches）は workshop.config.json のもの。scene モードでは ws40StoryModules が使わない。
 * @param {{suitorId: string, modelUrl: string, mode: 'full'|'scene'}} request
 * @param {{config: {kimeImage: {file: string}}, workshop: {sceneSwitches?: Record<string, string>}}} materials
 */
export function storyModuleOptions(request, {config, workshop}) {
  return {
    mode: request.mode,
    suitorId: request.suitorId,
    kimeFile: config.kimeImage.file,
    ...(request.modelUrl ? {modelUrl: request.modelUrl} : {}),
    switches: workshop.sceneSwitches ?? {},
  };
}

/** 台本からの相対パス（"../" や絶対パスを含まない）か。 */
function isProjectPath(name) {
  return typeof name === 'string' && name !== '' && !name.startsWith('/') && !name.includes('\\') &&
    name.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/**
 * CLI がプロジェクトのフォルダーに書くもの（台本文書・台本が file: で読む素材・決めポーズのPNG）を、
 * createDsl4MemoryFileSystem に渡す形（絶対パス → 中身）にまとめる。
 * @param {{documents: Record<string, string>, storyFiles: Record<string, Uint8Array>, kimeFile: string, kimeBytes: Uint8Array, root?: string}} input
 * @returns {Record<string, string | Uint8Array>}
 */
export function projectFiles({documents, storyFiles, kimeFile, kimeBytes, root = PROJECT_ROOT}) {
  /** @type {Record<string, string | Uint8Array>} */
  const files = {};
  const add = (name, contents) => {
    if (!isProjectPath(name)) throw new Ws40BuildError('WS40-PROJECT-FILE', `プロジェクトに置けないファイル名です: ${name}`);
    const key = `${root}/${name}`;
    if (Object.hasOwn(files, key)) throw new Ws40BuildError('WS40-PROJECT-FILE', `同じ名前のファイルが2つあります: ${name}`);
    files[key] = contents;
  };
  for (const [name, text] of Object.entries(documents)) add(name, text);
  for (const [name, bytes] of Object.entries(storyFiles)) add(name, bytes);
  add(kimeFile, kimeBytes);
  return files;
}

/** @param {Uint8Array} bytes */
export function isPng(bytes) {
  return bytes.length > PNG_SIGNATURE.length && PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

/**
 * buildDsl4RuntimeComponent の引数。CLI の build-dsl4（上記のフラグ）と同じ値にする。
 * - --source <entryPath>：マニフェストのない --project-root と同じ外部台本の記述（sourceId main）
 * - 台本の読み取りは narrative control 有効・action macros 無効（CLI の既定）
 * - ランタイムは同じ版の ./browser/dsl4-narrative-playback-runtime-extension.js（CLI の既定の narrative 版）
 * - PoseNet は紙芝居サイトから取得させる記述子（ネットワークを使う作品での CLI の既定）
 * @param {any} app ./browser の名前空間
 * @param {{baseSb3Bytes: Uint8Array, entryPath: string, runtimeExtensionSource: string, files: Record<string, string | Uint8Array>}} input
 */
export function buildOptions(app, {baseSb3Bytes, entryPath, runtimeExtensionSource, files}) {
  const limits = app.dsl4BuildDefaultLimits;
  return {
    baseSb3Bytes,
    projectRoot: PROJECT_ROOT,
    sourceManifest: app.validateDsl4ExternalSourceManifest({formatVersion: 1, mode: 'external', sourceId: 'main', path: entryPath}),
    sourceFrontend: app.createDsl4ProductionSourceFrontend(app.dsl4Schema, {
      actionMacrosEnabled: false,
      narrativeControlEnabled: true,
      localizedStoryEnabled: false,
      limits: {maxCanonicalSourceBytes: limits.maxSourceBytes},
    }),
    controlProfile: 'production',
    channel: 'bundled',
    ...limits,
    featureFlags: {dsl4NarrativeControl: true, dsl4ActionMacros: false},
    historyNavigationAvailable: true,
    replaceExisting: true,
    embeddedSourceDocuments: true,
    runtimeExtensionSource,
    poseNetBundle: async ({network}) => {
      // ws40 の台本はネットワークを禁じる素材設定を持たない。持ったら CLI と同じく埋め込みが要る。
      if (network === 'forbidden') throw new Ws40BuildError('WS40-NETWORK', 'ネットワークを使わない作品はブラウザでは作れません。');
      return app.createDsl4PoseNetRemoteDescriptor();
    },
    fileSystem: app.createDsl4MemoryFileSystem(files),
  };
}

/**
 * @typedef {{baseSb3Bytes: Uint8Array, storyText: string, config: any, workshop: any,
 *   storyFiles: Record<string, Uint8Array>, runtimeExtensionSource: string}} Ws40BuildMaterials
 */

/**
 * 作品SB3を1つ組み立てる。
 * @param {{app: any, ws40StoryModules: Function, materials: Ws40BuildMaterials,
 *   request: {suitorId: string, kimePng: Blob, modelUrl: string, mode: 'full'|'scene'}}} input
 * @returns {Promise<{bytes: Uint8Array, summary: any}>}
 */
export async function buildWs40Sb3({app, ws40StoryModules, materials, request}) {
  const kimeBytes = new Uint8Array(await request.kimePng.arrayBuffer());
  if (!isPng(kimeBytes)) throw new Ws40BuildError('WS40-KIME-PNG', '決めポーズの絵がPNGではありません。');
  const options = storyModuleOptions(request, materials);
  const {files: documents, entryPath, summary} = ws40StoryModules(materials.storyText, materials.config, options);
  const files = projectFiles({documents, storyFiles: materials.storyFiles, kimeFile: options.kimeFile, kimeBytes});
  const built = await app.buildDsl4RuntimeComponent(buildOptions(app, {
    baseSb3Bytes: materials.baseSb3Bytes,
    entryPath,
    runtimeExtensionSource: materials.runtimeExtensionSource,
    files,
  }));
  return {bytes: built.bytes, summary};
}

/**
 * Worker からページへ送れる形にする（postMessage は Error の独自の項目を落とすため）。
 * @returns {{name: string, message: string, code: string | null, stage: string | null, diagnostics: any[] | null}}
 */
export function describeBuildError(error) {
  const failure = typeof error === 'object' && error !== null ? /** @type {any} */ (error) : {};
  let diagnostics = null;
  if (Array.isArray(failure.diagnostics)) {
    try {
      diagnostics = JSON.parse(JSON.stringify(failure.diagnostics));
    } catch {
      diagnostics = null;
    }
  }
  return {
    name: typeof failure.name === 'string' ? failure.name : 'Error',
    message: typeof failure.message === 'string' ? failure.message : String(error),
    code: typeof failure.code === 'string' ? failure.code : null,
    stage: typeof failure.stage === 'string' ? failure.stage : null,
    diagnostics,
  };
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
  if (code === 'WS40-KIME-PNG' || code === 'WS40-KIME-FILE') return '決めポーズの絵を作品に入れられませんでした。絵を取り込み直してください。';
  if (code === 'WS40-SUITOR') return 'この求婚者では作品をつくれません。求婚者を選び直してください。';
  if (code === 'WS40-NETWORK') return record.message;
  if (/^K4-/u.test(code) || record.name === 'Dsl4BuildError' || record.name === 'Sb3BuilderError') {
    if (/model|teachable/iu.test(text))
      return `ポーズのモデルの設定を作品に入れられませんでした（${detail(record)}）。モデルのURLを確かめてください。`;
    if (/K4-IMAGE|costume|\.png/iu.test(text))
      return `決めポーズの絵を作品に入れられませんでした（${detail(record)}）。絵を取り込み直してください。`;
    return `台本を作品に組み立てられませんでした（${detail(record)}）。`;
  }
  return record.message || '原因の分からないエラーです。';
}
