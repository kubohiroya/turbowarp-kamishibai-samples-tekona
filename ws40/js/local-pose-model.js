import {unzipSync, zipSync} from '../vendor/fflate/browser.js';
import {POSE_TRAINER_PATH} from './trainer-page.js';

const names = ['model.json', 'metadata.json', 'weights.bin'];
const maxModelBytes = 12 * 1024 * 1024;

export async function packPoseModel(files, expectedLabels) {
  const byName = new Map(Array.from(files, file => [file.name, file]));
  if (files.length !== names.length || names.some(name => !byName.get(name)?.size) ||
      Array.from(files).reduce((sum, file) => sum + file.size, 0) > maxModelBytes) {
    throw new Error('model.json、metadata.json、weights.bin の3ファイルを選んでください（合計12MBまで）。');
  }
  const metadata = JSON.parse(await byName.get('metadata.json').text());
  const model = JSON.parse(await byName.get('model.json').text());
  if (!Array.isArray(metadata.labels) || metadata.labels.length !== expectedLabels.length ||
      !expectedLabels.every((label, i) => metadata.labels[i] === label) ||
      !model.modelTopology || !Array.isArray(model.weightsManifest) ||
      model.weightsManifest.flatMap(group => group.paths).join(',') !== 'weights.bin') {
    throw new Error('このコースの順番で学習したポーズモデルを選んでください。');
  }
  const contents = Object.fromEntries(await Promise.all(names.map(async name =>
    [name, new Uint8Array(await byName.get(name).arrayBuffer())])));
  return new Blob([zipSync(contents, {level: 0})], {type: 'application/zip'});
}

export function localTrainerURL(suitorId, labels, origin, path = POSE_TRAINER_PATH) {
  if (!/^[a-z][a-z0-9-]{0,20}$/u.test(suitorId)) throw new Error('求婚者を選んでください。');
  const url = new URL(path, origin);
  url.search = new URLSearchParams({profile: 'kyozai', classes: labels.join(','),
    session: `ws40-${suitorId}-${labels.length}`, submit: 'モデルの3ファイルを保存'});
  return url.href;
}

export async function extractTrainerModel(bundle, session, labels) {
  // The trainer's Blob belongs to its iframe realm, not the parent window's Blob prototype.
  const sizeOf = Object.getOwnPropertyDescriptor(Blob.prototype, 'size').get;
  if (sizeOf.call(bundle) > 64 * 1024 * 1024) throw new Error('モデルが大きすぎます。');
  let size = 0;
  const part = unzipSync(new Uint8Array(await Blob.prototype.arrayBuffer.call(bundle)), {filter: item => {
    if (!names.some(name => item.name === `${session}/${name}`)) return false;
    size += item.originalSize;
    if (size > maxModelBytes) throw new Error('モデルが大きすぎます。');
    return true;
  }});
  return packPoseModel(names.filter(name => part[`${session}/${name}`]).map(name =>
    new File([part[`${session}/${name}`]], name)), labels);
}
