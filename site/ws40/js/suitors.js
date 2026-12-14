// 求婚者設定（契約3: suitors.json formatVersion 1）の読み込みと検証。

const STRING_FIELDS = ['id', 'displayName', 'sprite', 'kimeCostume', 'kimeAsset', 'standAsset', 'rejectedAsset', 'sourceImage'];

/**
 * @param {unknown} json
 * @returns {{formatVersion: 1, suitors: Array<Record<string, any>>}}
 */
export function parseSuitors(json) {
  if (!json || typeof json !== 'object') throw new Error('求婚者の設定を読み取れませんでした。');
  const input = /** @type {Record<string, any>} */ (json);
  if (input.formatVersion !== 1) throw new Error(`求婚者の設定の形式（formatVersion ${String(input.formatVersion)}）に対応していません。`);
  if (!Array.isArray(input.suitors) || input.suitors.length === 0) throw new Error('求婚者の設定に求婚者がいません。');
  const ids = new Set();
  const suitors = input.suitors.map((suitor, index) => {
    if (!suitor || typeof suitor !== 'object') throw new Error(`求婚者の設定の ${index + 1} 人目が正しくありません。`);
    for (const field of STRING_FIELDS) {
      if (typeof suitor[field] !== 'string' || !suitor[field]) {
        throw new Error(`求婚者の設定の ${index + 1} 人目に ${field} がありません。`);
      }
    }
    if (!/^[a-z][a-z0-9-]*$/u.test(suitor.id)) throw new Error(`求婚者のID「${suitor.id}」は半角小文字・数字・ハイフンにしてください。`);
    if (ids.has(suitor.id)) throw new Error(`求婚者のID「${suitor.id}」が重複しています。`);
    ids.add(suitor.id);
    if (typeof suitor.selectable !== 'boolean') throw new Error(`求婚者「${suitor.id}」の selectable がありません。`);
    if (!Array.isArray(suitor.sceneIds) || suitor.sceneIds.some((scene) => typeof scene !== 'string')) {
      throw new Error(`求婚者「${suitor.id}」の sceneIds が正しくありません。`);
    }
    return {...suitor, notes: typeof suitor.notes === 'string' ? suitor.notes : ''};
  });
  if (!suitors.some((suitor) => suitor.selectable)) throw new Error('選べる求婚者がいません。');
  return {formatVersion: 1, suitors};
}

/**
 * 本番の suitors.json を読み、無ければ仮データを読む。
 * @param {{fetch: typeof fetch, url: string, fixtureUrl: string, baseUrl: string}} options
 * @returns {Promise<{suitors: Array<Record<string, any>>, isFixture: boolean, baseUrl: string}>}
 */
export async function loadSuitors({fetch: fetchImpl, url, fixtureUrl, baseUrl}) {
  for (const [candidate, isFixture] of [[url, false], [fixtureUrl, true]]) {
    const href = new URL(candidate, baseUrl).href;
    let response;
    try {
      response = await fetchImpl(href, {cache: 'no-cache'});
    } catch {
      throw new Error('求婚者の設定を取得できませんでした。通信の状態を確かめてページを読み直してください。');
    }
    if (response.status === 404 && !isFixture) continue;
    if (!response.ok) throw new Error(`求婚者の設定を取得できませんでした（応答 ${response.status}）。`);
    const parsed = parseSuitors(await response.json());
    return {suitors: parsed.suitors, isFixture, baseUrl: href};
  }
  throw new Error('求婚者の設定が見つかりません。');
}
