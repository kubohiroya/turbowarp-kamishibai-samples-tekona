// SB3生成・再生のアダプター（契約2）。
// TODO(turbowarp-kamishibai-app#1394): @kubohiroya/turbowarp-kamishibai-app/browser の
// buildDsl4RuntimeComponent + createDsl4MemoryFileSystem + addDsl4ImageTargetFiles で実装に差し替える。
// 新しいビルダーをここに書かない。現在はUIの遷移を確認するための仮実装。

export const SB3_ADAPTER_IS_STUB = true;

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

/**
 * @param {BuildWorkSb3Request} request
 * @returns {Promise<Uint8Array>} SB3（zip）のバイト列
 */
export async function buildWorkSb3(request) {
  validateBuildRequest(request);
  await delay(300, request.signal);
  // 仮実装：zipの終端レコードだけのバイト列（中身のない仮ファイル）を返す。
  const bytes = new Uint8Array(22);
  bytes.set([0x50, 0x4b, 0x05, 0x06]);
  return bytes;
}

/**
 * SB3を再生する。
 * TODO(turbowarp-kamishibai-app#1394): Appのブラウザ向け再生（または既存Web版の再生基盤）へ接続する。
 * 鑑賞モードではポーズ待ちなし（#61の再生モード）。
 * @param {{container: HTMLElement, sb3: Uint8Array, mode: 'full'|'scene', signal?: AbortSignal}} options
 * @returns {Promise<{stop(): void}>}
 */
export async function playSb3({container, sb3, mode}) {
  container.replaceChildren();
  const note = document.createElement('p');
  note.className = 'ws40-player__placeholder';
  note.textContent = `（統合前の仮表示）${mode === 'scene' ? '選んだ求婚者の場面' : '本編'}を再生します（${sb3.byteLength} バイト）。`;
  container.append(note);
  return {stop: () => container.replaceChildren()};
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new DOMException('中止しました。', 'AbortError'));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException('中止しました。', 'AbortError'));
    }, {once: true});
  });
}
