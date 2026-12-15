// 求婚者設定（契約3: suitors.json formatVersion 1）の読み込みと検証。

const STRING_FIELDS = ['id', 'displayName', 'sprite', 'kimeCostume', 'kimeAsset', 'standAsset', 'rejectedAsset', 'sourceImage', 'standImage'];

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

export async function loadSuitors({fetch: fetchImpl, url, baseUrl}) {
  let response;
  try {
    response = await fetchImpl(new URL(url, baseUrl).href, {cache: 'no-cache'});
  } catch {
    throw new Error('求婚者の設定を取得できませんでした。通信の状態を確かめてページを読み直してください。');
  }
  if (!response.ok) throw new Error('求婚者の設定を取得できませんでした（応答 ' + response.status + '）。');
  const config = await response.json();
  const {width, height, bitmapResolution} = config?.kimeImage ?? {};
  if (width !== 720 || height !== width || bitmapResolution !== 2) {
    throw new Error('決めポーズの画像設定を確認できません。教材を読み直してください。');
  }
  return {...parseSuitors(config), exportSize: width};
}
