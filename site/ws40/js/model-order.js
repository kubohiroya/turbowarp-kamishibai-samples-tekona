import {ModelUrlError, verifyTeachableMachineModel} from '@kubohiroya/turbowarp-kamishibai-ws/model-url.js';

export function hasOrderedClasses(labels, advanced) {
  return Array.isArray(labels) &&
    (advanced ? labels.length === 3 : labels.length === 2 || labels.length === 3) &&
    labels.every(label => typeof label === 'string' && label.trim()) &&
    new Set(labels.map(label => label.trim())).size === labels.length;
}

function modelFileFetcher(fetchImpl) {
  return async (url, init) => {
    const file = /^https:\/\/teachablemachine\.withgoogle\.com\/models\/([\w-]+)\/([\w-][\w.-]*)$/u.exec(url);
    if (!file) return fetchImpl(url, init);
    const response = await fetchImpl(url, {...init, redirect: 'manual'});
    if (response.type !== 'opaqueredirect' && ![301, 302, 303, 307, 308].includes(response.status)) return response;
    // Browsers hide Location. Only request the same model and file from the known TM bucket.
    const [, id, name] = file;
    return fetchImpl(`https://storage.googleapis.com/tm-model/${id}/${name}`, {...init, redirect: 'error'});
  };
}

export async function verifyOrderedPoseModel(url, {advanced, fetch, ...options}) {
  const result = await verifyTeachableMachineModel(url, {...options, fetch: modelFileFetcher(fetch), requiredClasses: []});
  if (!hasOrderedClasses(result.labels, advanced)) {
    const expected = advanced ? '1番目に気をつけ、2番目に決めポーズ、3番目に断られたときのポーズ' : '1番目に気をつけ、2番目に決めポーズ';
    throw new ModelUrlError('class-order', `クラスの数を確認してください（現在：${result.labels.length}）。${expected}を撮影し、クラス名は変えずにモデルを公開し直してください。`);
  }
  return result;
}

export function orderedClassGuide(advanced) {
  return advanced ? '1番目：気をつけ、2番目：決めポーズ、3番目：断られたときのポーズ'
    : '1番目：気をつけ、2番目：決めポーズ';
}
