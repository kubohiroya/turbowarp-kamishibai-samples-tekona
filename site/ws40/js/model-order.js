import {ModelUrlError, verifyTeachableMachineModel} from '@kubohiroya/turbowarp-kamishibai-ws/model-url.js';

export function hasOrderedClasses(labels, advanced) {
  return Array.isArray(labels) &&
    (advanced ? labels.length === 3 : labels.length === 2 || labels.length === 3) &&
    labels.every(label => typeof label === 'string' && label.trim()) &&
    new Set(labels.map(label => label.trim())).size === labels.length;
}

export async function verifyOrderedPoseModel(url, {advanced, ...options}) {
  const result = await verifyTeachableMachineModel(url, {...options, requiredClasses: []});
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
