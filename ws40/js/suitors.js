import {t} from './i18n.js';
// 求婚者設定（契約3: suitors.json formatVersion 1）の読み込みと検証。

const STRING_FIELDS = ['id', 'displayName', 'sprite', 'kimeCostume', 'kimeAsset', 'standAsset', 'rejectedAsset', 'sourceImage', 'standImage'];

/**
 * @param {unknown} json
 * @returns {{formatVersion: 1, suitors: Array<Record<string, any>>}}
 */
export function parseSuitors(json) {
  if (!json || typeof json !== 'object') throw new Error(t('求婚者の設定を読み取れませんでした。', 'Could not read the suitor settings.'));
  const input = /** @type {Record<string, any>} */ (json);
  if (input.formatVersion !== 1) throw new Error(t(
    `求婚者の設定の形式（formatVersion ${String(input.formatVersion)}）に対応していません。`,
    `Unsupported suitor configuration format (${String(input.formatVersion)}).`,
  ));
  if (!Array.isArray(input.suitors) || input.suitors.length === 0) throw new Error(t('求婚者の設定に求婚者がいません。', 'No suitors found in the settings.'));
  const ids = new Set();
  const suitors = input.suitors.map((suitor, index) => {
    if (!suitor || typeof suitor !== 'object') throw new Error(t(`求婚者の設定の ${index + 1} 人目が正しくありません。`, `Invalid settings for suitor ${index + 1}.`));
    for (const field of STRING_FIELDS) {
      if (typeof suitor[field] !== 'string' || !suitor[field]) {
        throw new Error(t(`求婚者の設定の ${index + 1} 人目に ${field} がありません。`, `Suitor ${index + 1} is missing ${field}.`));
      }
    }
    if (!/^[a-z][a-z0-9-]*$/u.test(suitor.id)) throw new Error(t(
      `求婚者のID「${suitor.id}」は半角小文字・数字・ハイフンにしてください。`,
      `Use only lowercase letters, digits and hyphens for the suitor ID “${suitor.id}”.`,
    ));
    if (ids.has(suitor.id)) throw new Error(t(`求婚者のID「${suitor.id}」が重複しています。`, `Duplicate suitor ID “${suitor.id}”.`));
    ids.add(suitor.id);
    if (typeof suitor.selectable !== 'boolean') throw new Error(t(`求婚者「${suitor.id}」の selectable がありません。`, `“${suitor.id}” has no selectable setting.`));
    if (!Array.isArray(suitor.sceneIds) || suitor.sceneIds.some((scene) => typeof scene !== 'string')) {
      throw new Error(t(`求婚者「${suitor.id}」の sceneIds が正しくありません。`, `Invalid sceneIds for “${suitor.id}”.`));
    }
    return {...suitor, notes: typeof suitor.notes === 'string' ? suitor.notes : ''};
  });
  if (!suitors.some((suitor) => suitor.selectable)) throw new Error(t('選べる求婚者がいません。', 'No suitors are available.'));
  return {formatVersion: 1, suitors};
}

export async function loadSuitors({fetch: fetchImpl, url, baseUrl}) {
  let response;
  try {
    response = await fetchImpl(new URL(url, baseUrl).href, {cache: 'no-cache'});
  } catch {
    throw new Error(t('求婚者の設定を取得できませんでした。通信の状態を確かめてページを読み直してください。', 'Could not load the suitors. Check your connection and reload the page.'));
  }
  if (!response.ok) throw new Error(t(`求婚者の設定を取得できませんでした（応答 ${response.status}）。`, `Could not load the suitors (HTTP ${response.status}).`));
  const config = await response.json();
  const {width, height, bitmapResolution} = config?.kimeImage ?? {};
  if (width !== 720 || height !== width || bitmapResolution !== 2) {
    throw new Error(t('決めポーズの画像設定を確認できません。教材を読み直してください。', 'Could not verify the proposal image settings. Reload the workshop.'));
  }
  return {...parseSuitors(config), exportSize: width};
}
