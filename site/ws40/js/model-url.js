// Teachable MachineモデルURLの検証と取得。エラーは参加者向けの日本語で返す。

export class ModelUrlError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'ModelUrlError';
    this.code = code;
  }
}

/**
 * 入力されたURLを正規化する。model.json / metadata.json まで貼られた場合は親ディレクトリにそろえる。
 * @param {string} input
 * @param {{allowedHosts: readonly string[]}} options
 * @returns {string} 末尾が / のモデル基底URL
 */
export function normalizeModelUrl(input, {allowedHosts}) {
  const text = String(input ?? '').trim();
  if (!text) throw new ModelUrlError('empty', 'モデルのURLを貼り付けてください。');
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new ModelUrlError('invalid', 'URLの形式ではありません。Teachable Machineの「モデルをエクスポート」で表示されたリンクをそのまま貼り付けてください。');
  }
  if (url.protocol !== 'https:') {
    throw new ModelUrlError('not-https', 'https:// で始まるURLを貼り付けてください。');
  }
  if (url.username || url.password) {
    throw new ModelUrlError('invalid', 'ユーザー名やパスワードを含むURLは使えません。');
  }
  if (!allowedHosts.includes(url.hostname)) {
    throw new ModelUrlError('host', `このURLの配信元（${url.hostname}）は使えません。Teachable Machine（teachablemachine.withgoogle.com）のリンクを貼り付けてください。`);
  }
  url.hash = '';
  url.search = '';
  url.pathname = url.pathname.replace(/\/(?:model|metadata)\.json$/u, '/');
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  if (url.hostname === 'teachablemachine.withgoogle.com' && !/^\/models\/[A-Za-z0-9_-]+\/$/u.test(url.pathname)) {
    throw new ModelUrlError('path', 'モデルのリンクではありません。「クラウドモデルをアップロード」後に表示される https://teachablemachine.withgoogle.com/models/…/ の形のリンクを貼り付けてください。');
  }
  return url.href;
}

/**
 * metadata.json の内容を検証する（ポーズモデル・必要なクラス名）。
 * @param {unknown} metadata
 * @param {{requiredClasses: readonly string[]}} options
 * @returns {{labels: string[]}}
 */
export function validateModelMetadata(metadata, {requiredClasses}) {
  if (!metadata || typeof metadata !== 'object') {
    throw new ModelUrlError('metadata', 'モデルの説明ファイル（metadata.json）を読み取れませんでした。');
  }
  const record = /** @type {Record<string, unknown>} */ (metadata);
  const packageName = typeof record.packageName === 'string' ? record.packageName : '';
  if (packageName && packageName !== '@teachablemachine/pose') {
    const kind = packageName.includes('image') ? '画像' : packageName.includes('audio') ? '音声' : packageName;
    throw new ModelUrlError('model-type', `これは「${kind}」のモデルです。Teachable Machineの「ポーズプロジェクト」で作ったモデルのリンクを貼り付けてください。`);
  }
  if (!packageName && !(record.modelSettings && typeof record.modelSettings === 'object' && 'posenet' in record.modelSettings)) {
    throw new ModelUrlError('model-type', 'ポーズのモデルであることを確認できませんでした。「ポーズプロジェクト」で作ったモデルか確かめてください。');
  }
  const labels = Array.isArray(record.labels) ? record.labels.filter((label) => typeof label === 'string') : [];
  const missing = requiredClasses.filter((name) => !labels.includes(name));
  if (missing.length > 0) {
    const found = labels.length ? labels.join('、') : 'なし';
    throw new ModelUrlError('classes', `クラス名「${missing.join('」「')}」が見つかりません（今のクラス：${found}）。Teachable Machineでクラス名を半角小文字の ${requiredClasses.join('・')} に直し、もう一度アップロードしてください。`);
  }
  return {labels};
}

/**
 * モデル基底URLから model.json / metadata.json を取得し、検証する。
 * @param {string} baseUrl normalizeModelUrl の戻り値
 * @param {{fetch: typeof fetch, requiredClasses: readonly string[], signal?: AbortSignal, timeoutMs?: number}} options
 */
export async function verifyTeachableMachineModel(baseUrl, {fetch: fetchImpl, requiredClasses, signal, timeoutMs = 10000}) {
  const [model, metadata] = await Promise.all([
    fetchJson(new URL('model.json', baseUrl).href, 'model.json', fetchImpl, signal, timeoutMs),
    fetchJson(new URL('metadata.json', baseUrl).href, 'metadata.json', fetchImpl, signal, timeoutMs),
  ]);
  if (!model || typeof model !== 'object' || !('modelTopology' in model) || !('weightsManifest' in model)) {
    throw new ModelUrlError('model', 'モデル本体（model.json）の中身が正しくありません。アップロードし直してください。');
  }
  return {baseUrl, ...validateModelMetadata(metadata, {requiredClasses})};
}

async function fetchJson(url, name, fetchImpl, signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response;
  try {
    response = await fetchImpl(url, {signal: combined, credentials: 'omit', cache: 'no-store'});
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) {
      throw new ModelUrlError('timeout', `${name} の取得が時間切れになりました。通信の状態を確かめて、もう一度試してください。`);
    }
    throw new ModelUrlError('network', `${name} を取得できませんでした。通信の状態を確かめるか、リンクが正しいか確かめてください。`);
  }
  if (response.status === 404) {
    throw new ModelUrlError('not-found', `${name} が見つかりません。Teachable Machineで「クラウドモデルをアップロード」を押したか確かめてください。`);
  }
  if (!response.ok) {
    throw new ModelUrlError('http', `${name} を取得できませんでした（応答 ${response.status}）。少し待ってからもう一度試してください。`);
  }
  try {
    return await response.json();
  } catch {
    throw new ModelUrlError('json', `${name} の中身を読み取れませんでした。リンクが正しいか確かめてください。`);
  }
}
