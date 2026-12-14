// SB3生成・再生のアダプター（契約2）。
//
// 生成：#61 の ws40StoryModules が台本を書き、App の ./browser（npm公開版を vendor/kamishibai-app-browser に同梱）の
// buildDsl4RuntimeComponent が SB3 を組み立てる。組み立ては sb3-build.js、それを Web Worker（sb3-worker.js）で動かし、
// 画面を止めない。中止は Worker の terminate。新しいビルダーはここに書かない。
// 再生：同じオリジンの空の再生ページ（player/index.html、Packager製）を iframe で開き、Scratch.vm.loadProject で読ませる。
import {SB3_MATERIALS_URL, SB3_PLAYER_TIMEOUT_MS, SB3_PLAYER_URL, SB3_WORKER_URL} from './config.js';
import {japaneseBuildMessage} from './sb3-build.js';
import {trackMedia, stopMedia} from './media.js';

/**
 * modelUrl が空文字ならモデルなし（決めポーズの認識をしない作品）。
 * @typedef {{suitorId: string, kimePng: Blob, modelUrl: string, mode: 'full'|'scene', signal?: AbortSignal}} BuildWorkSb3Request
 */

/** @param {BuildWorkSb3Request} request */
export function validateBuildRequest(request) {
  if (!request || typeof request.suitorId !== 'string' || !request.suitorId) throw new TypeError('suitorId が必要です。');
  if (!(request.kimePng instanceof Blob) || request.kimePng.type !== 'image/png') throw new TypeError('kimePng はPNGのBlobにしてください。');
  // 空文字はモデルなし（決めポーズの認識をしない。#61 ws40.js の fallback）。
  if (typeof request.modelUrl !== 'string' || (request.modelUrl !== '' && !request.modelUrl.startsWith('https://'))) {
    throw new TypeError('modelUrl はhttpsのURLか、モデルなしの空文字にしてください。');
  }
  if (request.mode !== 'full' && request.mode !== 'scene') throw new TypeError('mode は full か scene にしてください。');
}

/** ポータルの根（js/ の1つ上）。材料・Worker・再生ページはここからの相対パス。 */
const portalRoot = new URL('../', import.meta.url);

/** 作品をつくる仕組みをまだ置いていない（Appのブラウザ向けエントリーの公開版を同梱する前）。 */
export const BUILDER_UNAVAILABLE_MESSAGE =
  'このページでは、まだ作品をつくれません（作品をつくる仕組みの準備ができていません）。ブロック版のSB3をTurboWarpで開く従来の手順を使ってください。';

function abortError() {
  return new DOMException('中止しました。', 'AbortError');
}

/** 失敗を日本語のメッセージにした Error（app.js の showBuildError が表示する）。 */
function buildError(record) {
  return Object.assign(new Error(japaneseBuildMessage(record)), {code: record.code, stage: record.stage, diagnostics: record.diagnostics});
}

async function sha256Hex(buffer) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** @type {Promise<any> | null} */
let materialsPromise = null;

/**
 * 材料（16MBの土台SB3・台本・設定・ランタイム）を一度だけ取得し、一覧のsha256と照合する。
 * 失敗したら次の呼び出しで取り直す。
 */
function loadMaterials() {
  materialsPromise ??= (async () => {
    const listUrl = new URL(SB3_MATERIALS_URL, portalRoot);
    let response;
    try {
      response = await fetch(listUrl, {cache: 'no-cache'});
    } catch {
      throw new Error('作品の材料を読み込めませんでした。回線を確かめて「もう一度」を押してください。');
    }
    if (response.status === 404) throw Object.assign(new Error(BUILDER_UNAVAILABLE_MESSAGE), {code: 'WS40-BUILDER-UNAVAILABLE'});
    if (!response.ok) throw new Error(`作品の材料の一覧を読み込めませんでした（HTTP ${response.status}）。`);
    const list = await response.json();
    const fetchFile = async (entry) => {
      let file;
      try {
        file = await fetch(new URL(entry.path, portalRoot));
      } catch {
        throw new Error('作品の材料を読み込めませんでした。回線を確かめて「もう一度」を押してください。');
      }
      if (!file.ok) throw new Error(`作品の材料（${entry.path}）を読み込めませんでした（HTTP ${file.status}）。`);
      const buffer = await file.arrayBuffer();
      if (buffer.byteLength !== entry.size || await sha256Hex(buffer) !== entry.sha256) {
        throw new Error(`作品の材料（${entry.path}）が壊れています。ページを読み込み直してください。`);
      }
      return new Uint8Array(buffer);
    };
    const text = (bytes) => new TextDecoder().decode(bytes);
    const storyFileNames = Object.keys(list.storyFiles);
    const [baseSb3Bytes, story, suitors, workshop, runtime, ...storyFiles] = await Promise.all([
      fetchFile(list.base), fetchFile(list.story), fetchFile(list.suitors), fetchFile(list.workshop), fetchFile(list.app.runtimeExtension),
      ...storyFileNames.map((name) => fetchFile(list.storyFiles[name])),
    ]);
    return {
      appVersion: list.app.version,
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

/** 待っている間に中止されたら、待つのをやめる（取得そのものは次の生成のために続ける）。 */
function untilAborted(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, {once: true});
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/** 1回の生成ごとに Worker を1つ起動する。中止すると terminate して AbortError で終わる。 */
function buildInWorker(materials, request, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(abortError());
    const worker = new Worker(new URL(SB3_WORKER_URL, portalRoot), {type: 'module', name: 'ws40-sb3'});
    const finish = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };
    const onAbort = () => {
      finish();
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, {once: true});
    worker.onmessage = (event) => {
      finish();
      const data = event.data;
      if (data?.ok) resolve(data.bytes);
      else reject(buildError(data?.error ?? {name: 'Error', message: '', code: null, stage: null, diagnostics: null}));
    };
    worker.onerror = (event) => {
      event.preventDefault?.();
      finish();
      reject(new Error('このブラウザでは作品をつくる処理を始められませんでした。Chrome・Edgeの最新版で開き直してください。'));
    };
    worker.onmessageerror = () => {
      finish();
      reject(new Error('作品を受け取れませんでした。もう一度試してください。'));
    };
    const {signal: _signal, ...message} = request;
    // 材料は複製して渡す（次の生成でも使う）。kimePng の Blob はそのまま渡せる。
    worker.postMessage({materials, request: message});
  });
}

/**
 * @param {BuildWorkSb3Request} request
 * @returns {Promise<Uint8Array>} SB3（zip）のバイト列
 */
export async function buildWorkSb3(request) {
  validateBuildRequest(request);
  const materials = await untilAborted(loadMaterials(), request.signal);
  return buildInWorker(materials, request, request.signal);
}

/** 再生ページの Scratch.vm が使えるようになり、ページ自身の（空の）作品を読み終えるまで待つ。 */
function waitForPlayer(iframe, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const check = () => {
      if (signal?.aborted) return reject(abortError());
      try {
        const view = /** @type {any} */ (iframe.contentWindow);
        const documentElement = iframe.contentDocument;
        const error = documentElement?.getElementById('error');
        if (error && !error.hidden) return reject(new Error('再生ページでエラーが起きました。ページを読み込み直してください。'));
        const loading = documentElement?.getElementById('loading');
        if (view?.Scratch?.vm && loading && loading.hidden) return resolve(view);
      } catch {
        return reject(new Error('再生ページを開けませんでした。'));
      }
      if (performance.now() - started > timeoutMs) return reject(new Error('再生ページの準備が終わりませんでした。回線を確かめてもう一度試してください。'));
      setTimeout(check, 100);
    };
    check();
  });
}

/**
 * SB3を再生する。scene・full とも、生成した作品をそのまま再生する（scene の作品は選んだ求婚者の場面だけ）。
 * 決めポーズの認識にカメラを使うので iframe に camera を許可する。stop() で再生を止め、カメラを放す。
 * @param {{container: HTMLElement, sb3: Uint8Array, mode: 'full'|'scene', signal?: AbortSignal}} options
 * @returns {Promise<{stop(): void}>}
 */
export async function playSb3({container, sb3, mode, signal}) {
  if (signal?.aborted) throw abortError();
  const caption = document.createElement('p');
  caption.className = 'ws40-player__caption';
  caption.textContent = mode === 'scene'
    ? '選んだ求婚者の場面を再生しています。モデルを使うときは、決めポーズの場面でポーズをしてください。'
    : '本編を再生しています。';
  const iframe = document.createElement('iframe');
  iframe.className = 'ws40-player__frame';
  iframe.title = mode === 'scene' ? '選んだ求婚者の場面の試演' : '本編の試演';
  iframe.allow = 'camera; autoplay; fullscreen';
  iframe.dataset.testid = 'player-frame';
  iframe.src = new URL(SB3_PLAYER_URL, portalRoot).href;
  container.replaceChildren(caption, iframe);
  container.dataset.state = 'loading';

  /** @type {Set<MediaStream>} */
  const streams = new Set();
  let stopped = false;
  let vm = null;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    signal?.removeEventListener('abort', stop);
    try {
      vm?.stopAll();
      vm?.runtime?.ioDevices?.video?.disableVideo?.();
    } catch {
      // 再生ページがすでに閉じていても、カメラは下で止める。
    }
    for (const stream of streams) stopMedia(stream);
    streams.clear();
    iframe.src = 'about:blank';
    container.replaceChildren();
    delete container.dataset.state;
  };
  signal?.addEventListener('abort', stop, {once: true});
  try {
    const view = await waitForPlayer(iframe, SB3_PLAYER_TIMEOUT_MS, signal);
    if (stopped) return {stop};
    // 作品がカメラを開いたら、ポータルのカメラと同じく記録し、工程を離れるとき・ページが隠れるときに止める。
    const media = view.navigator.mediaDevices;
    if (media?.getUserMedia) {
      const open = media.getUserMedia.bind(media);
      media.getUserMedia = async (constraints) => {
        const stream = await open(constraints);
        if (stopped || document.hidden) {
          for (const track of stream.getTracks()) track.stop();
        } else {
          streams.add(stream);
          trackMedia(stream);
        }
        return stream;
      };
    }
    vm = view.Scratch.vm;
    // 再生ページの VM は自分の realm の ArrayBuffer しか作品として認めないので、iframe 側で作って写す。
    const buffer = new view.ArrayBuffer(sb3.byteLength);
    new view.Uint8Array(buffer).set(sb3);
    await untilAborted(vm.loadProject(buffer), signal);
    if (stopped) return {stop};
    vm.greenFlag();
    container.dataset.state = 'playing';
    iframe.focus();
  } catch (error) {
    stop();
    if (signal?.aborted) throw abortError();
    console.error(error);
    throw error instanceof Error && /[ぁ-んァ-ン]/u.test(error.message)
      ? error
      : new Error('作品を再生できませんでした。「作り直す」を押してからもう一度試してください。');
  }
  return {stop};
}
