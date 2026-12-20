import {previewProject} from './runtime-reference.js';
import {language, t} from './i18n.js';
// SB3生成・再生のアダプター（契約2）。
//
// 生成：#61 の ws40StoryModules が台本を書き、App の ./browser（npm公開版を vendor/kamishibai-app-browser に同梱）の
// buildDsl4RuntimeComponent が SB3 を組み立てる。組み立ては sb3-build.js、それを Web Worker（sb3-worker.js）で動かし、
// 画面を止めない。中止は Worker の terminate。新しいビルダーはここに書かない。
// 再生：同じオリジンの空の再生ページ（player/index.html、Packager製）を iframe で開き、Scratch.vm.loadProject で読ませる。
import {SB3_MATERIALS_URL, SB3_PLAYER_TIMEOUT_MS, SB3_PLAYER_URL, SB3_WORKER_URL} from './config.js';
import {buildMessage} from './sb3-build.js';
import {fetchVerifiedFile} from '@kubohiroya/turbowarp-kamishibai-ws/materials.js';
import {buildInWorker, untilAborted} from '@kubohiroya/turbowarp-kamishibai-ws/worker.js';
import {playSb3 as playWorkshopSb3} from '@kubohiroya/turbowarp-kamishibai-ws/player.js';

/**
 * modelUrl が空文字ならモデルなし（決めポーズの認識をしない作品）。
 * @typedef {{suitorId: string, kimePng: Blob, rejectedPng?: Blob, modelZip?: Blob, modelUrl: string, mode: 'full'|'scene', signal?: AbortSignal, participants?: Array<{suitorId: string, kimePng: Blob, rejectedPng?: Blob, modelZip?: Blob, modelUrl: string}>}} BuildWorkSb3Request
 */

function checkModelZip(person) {
  const blob = person.modelZip;
  if (blob != null && (!(blob instanceof Blob) || blob.type !== 'application/zip' ||
      blob.size === 0 || blob.size > 13 * 1024 * 1024 || person.modelUrl))
    throw new TypeError(t('作品に入れるモデルは登録済みのZIPか、以前のモデルURLのどちらかにしてください。', 'Choose either a registered model ZIP or an existing model URL.'));
}

/** @param {BuildWorkSb3Request} request */
export function validateBuildRequest(request) {
  if (!request || typeof request.suitorId !== 'string' || !request.suitorId) throw new TypeError(t('suitorId が必要です。', 'A suitor ID is required.'));
  if (!(request.kimePng instanceof Blob) || request.kimePng.type !== 'image/png') throw new TypeError(t(
    'kimePng はPNGのBlobにしてください。',
    'The proposal image must be a PNG file.',
  ));
  if (request.rejectedPng !== undefined && (!(request.rejectedPng instanceof Blob) || request.rejectedPng.type !== 'image/png')) throw new TypeError(t(
    'rejectedPng はPNGのBlobにしてください。',
    'The rejection image must be a PNG file.',
  ));
  // 空文字はモデルなし（決めポーズの認識をしない。#61 ws40.js の fallback）。
  if (typeof request.modelUrl !== 'string' || (request.modelUrl !== '' && !request.modelUrl.startsWith('https://'))) {
    throw new TypeError(t('modelUrl はhttpsのURLか、モデルなしの空文字にしてください。', 'Use an HTTPS URL for the model or leave it blank.'));
  }
  checkModelZip(request);
  if (request.mode !== 'full' && request.mode !== 'scene') throw new TypeError(t('mode は full か scene にしてください。', 'Choose full story or scene mode.'));
  if (request.participants !== undefined) {
    if (!Array.isArray(request.participants) || request.participants.length > 7 || request.mode !== 'full') throw new TypeError(t(
      '追加の求婚者を登録できるのは本編の最大7人までです。',
      'You can add up to seven other suitors to the full story only.',
    ));
    const seen = new Set([request.suitorId]);
    for (const person of request.participants) {
      if (!person || typeof person.suitorId !== 'string' || !/^[a-z][a-z0-9-]*$/u.test(person.suitorId) || seen.has(person.suitorId)) throw new TypeError(t('求婚者が重複しています。', 'A suitor has been added twice.'));
      seen.add(person.suitorId);
      if (!(person.kimePng instanceof Blob) || person.kimePng.type !== 'image/png' ||
          (person.rejectedPng !== undefined && (!(person.rejectedPng instanceof Blob) || person.rejectedPng.type !== 'image/png')))
        throw new TypeError(t('決めポーズと、追加する場合は断られたときのポーズをPNG画像にしてください。', 'Use PNG files for the proposal pose and any rejection pose.'));
      if (typeof person.modelUrl !== 'string' || (person.modelUrl && !person.modelUrl.startsWith('https://'))) throw new TypeError(t(
        '追加のモデルにはHTTPSのURLが必要です。',
        'Additional models require an HTTPS URL.',
      ));
      checkModelZip(person);
    }
  }
}

/** ポータルの根（js/ の1つ上）。材料・Worker・再生ページはここからの相対パス。 */
const portalRoot = new URL('../', import.meta.url);

/** 作品をつくる仕組みをまだ置いていない（Appのブラウザ向けエントリーの公開版を同梱する前）。 */
export const BUILDER_UNAVAILABLE_MESSAGE =
  t(
    'このページでは、まだ作品をつくれません（作品をつくる仕組みの準備ができていません）。③の棒人間を保存し、先生と一緒に鑑賞版を見て振り返りに進んでください。',
    'The story builder is not available yet. Save your stick figure in ③, watch the story with your teacher and continue to the reflection.',
  );

/** Preserve diagnostics for the localized error shown by the portal. */
function buildError(record) {
  return Object.assign(new Error(buildMessage(record)), {code: record.code, stage: record.stage, diagnostics: record.diagnostics});
}

/** @type {Promise<any> | null} */
let materialsPromise = null;

/**
 * 材料（16MBの土台SB3・台本・設定・ランタイム）を一度だけ取得し、一覧のsha256と照合する。
 * 失敗したら次の呼び出しで取り直す。
 */
export function loadMaterials() {
  materialsPromise ??= (async () => {
    const listUrl = new URL(SB3_MATERIALS_URL, portalRoot);
    let response;
    try {
      response = await fetch(listUrl, {cache: 'no-cache'});
    } catch {
      throw new Error(t('作品の材料を読み込めませんでした。回線を確かめて「もう一度試す」を押してください。', 'Could not load the story files. Check your connection and select “Try again”.'));
    }
    if (response.status === 404) throw Object.assign(new Error(BUILDER_UNAVAILABLE_MESSAGE), {code: 'WS40-BUILDER-UNAVAILABLE'});
    if (!response.ok) throw new Error(t(`作品の材料の一覧を読み込めませんでした（HTTP ${response.status}）。`, `Could not load the list of story files (HTTP ${response.status}).`));
    const list = await response.json();
    const fetchFile = (entry) => fetchVerifiedFile(entry, portalRoot);
    const text = (bytes) => new TextDecoder().decode(bytes);
    const storyFileNames = Object.keys(list.storyFiles);
    const [baseSb3Bytes, story, suitors, workshop, runtime, ...storyFiles] = await Promise.all([
      fetchFile(list.base), fetchFile(list.story), fetchFile(list.suitors), fetchFile(list.workshop), fetchFile(list.app.runtimeExtension),
      ...storyFileNames.map((name) => fetchFile(list.storyFiles[name])),
    ]);
    return {
      appVersion: list.app.version,
      playbackSha256: list.app.runtimeExtension.sha256,
      baseSb3Bytes,
      storyText: text(story),
      config: JSON.parse(text(suitors)),
      workshop: JSON.parse(text(workshop)),
      runtimeExtensionSource: text(runtime),
      storyFiles: Object.fromEntries(storyFileNames.map((name, index) => [name, storyFiles[index]])),
      urls: {app: new URL(list.app.bundle, portalRoot).href, storyAdapter: new URL(list.storyAdapter, portalRoot).href},
    };
  })();
  materialsPromise.catch(() => {
    materialsPromise = null;
  });
  return materialsPromise;
}

/**
 * @param {BuildWorkSb3Request} request
 * @returns {Promise<Uint8Array>} SB3（zip）のバイト列
 */
export async function buildWorkSb3(request) {
  validateBuildRequest(request);
  const materials = await untilAborted(loadMaterials(), request.signal);
  const workerUrl = new URL(SB3_WORKER_URL, portalRoot);
  if (language === 'en') workerUrl.searchParams.set('lang', language);
  return buildInWorker({workerUrl, materials, request, buildError});
}

export async function playSb3({container, sb3, mode, signal}) {
  const preview = await previewProject(sb3, loadMaterials);
  return playWorkshopSb3({
    container, sb3: preview, signal,
    playerUrl: new URL(SB3_PLAYER_URL, portalRoot).href,
    timeoutMs: SB3_PLAYER_TIMEOUT_MS,
    classPrefix: 'ws40-player',
    title: mode === 'scene' ? t('選んだ求婚者の場面の試演', 'Preview of your suitor’s scene') : t('本編の試演', 'Full story preview'),
    description: mode === 'scene'
      ? t(
        '選んだ求婚者の場面を再生しています。モデルを使うときは、決めポーズの場面でポーズをしてください。',
        'Playing your suitor’s scene. If you’re using a model, strike the proposal pose when prompted.',
      )
      : t('本編を再生しています。', 'Playing the full story.'),
  });
}
