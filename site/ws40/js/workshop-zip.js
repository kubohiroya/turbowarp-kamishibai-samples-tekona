import {t} from './i18n.js';
// Editable workshop progress, not a finished SB3 and not a trainer-sample backup.
import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';
import {ALLOWED_MODEL_HOSTS, KIME_CANVAS_SIZE, MAX_IMAGE_BYTES, WORKSHOP_ID, modelClassesFor} from './config.js';
import {BLOB_KEYS, STATE_VERSION, normalizeState} from './state.js';
import {normalizeModelUrl} from '@kubohiroya/turbowarp-kamishibai-ws/model-url.js';
import {detectImageFormat} from '@kubohiroya/turbowarp-kamishibai-ws/image-format.js';
import {packPoseModel} from './local-pose-model.js';

const FORMAT = 'tekona-ws40-work';
export const MAX_WORKSHOP_ZIP = 256 * 1024 * 1024;
const MAX_MODEL = 13 * 1024 * 1024;
const MAX_MANIFEST = 1 * 1024 * 1024;
const MAX_EDITOR = 32 * 1024;
const rosterFields = ['kimePng', 'rejectedPng', 'stickPng', 'stickRejectedPng'];
const invalid = () => new Error(t('この教材の作業ZIPではないか、内容が壊れています。', 'Invalid or damaged workshop ZIP.'));
const oversize = () => new Error(t('作業ZIPの上限（256 MB）を超えています。', 'The workshop ZIP exceeds the 256 MB limit.'));
const options = {canvasSize: KIME_CANVAS_SIZE};
const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  b => b.toString(16).padStart(2, '0')).join('');
const mimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);
const editorId = /^(legacy|migrated|(?:kime|rejected):[a-z][a-z0-9-]{0,20})$/u;
const fileKey = /^(current|(?:draft|roster)\/[a-z][a-z0-9-]{0,20})\/(?:[A-Za-z]+\.img|model\.zip)$/u;

function editorValue(value, id) {
  if (id === 'migrated') return value === '1' ? value : null;
  if (typeof value !== 'string' || value.length > MAX_EDITOR) return null;
  try {
    const data = JSON.parse(value);
    const finite = n => Number.isFinite(n) && Math.abs(n) <= 10000;
    const scalars = ['x', 'y', 'spine', 'head'];
    const pairs = ['armL', 'armR', 'legL', 'legR'];
    if (!Number.isInteger(data?.current) || data.current < 0 || data.current > 3 ||
        !Array.isArray(data.poses) || data.poses.length !== 4 ||
        !data.poses.every(p => p && scalars.every(key => finite(p[key])) &&
          pairs.every(key => Array.isArray(p[key]) && p[key].length === 2 && p[key].every(finite)))) return null;
    return JSON.stringify({current: data.current, poses: data.poses.map(p =>
      Object.fromEntries([...scalars, ...pairs].map(key => [key, p[key]])))});
  } catch { return null; }
}

function editorsFor(value, ids, strict = false) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  const valid = {};
  for (const [key, data] of Object.entries(value)) {
    const [, id] = key.split(':');
    const normalized = editorId.test(key) && (!id || ids.has(id)) ? editorValue(data, key) : null;
    if (normalized) valid[key] = normalized;
    else if (strict) throw invalid();
  }
  return valid;
}

export async function writeWorkshopZip(snapshot, ids) {
  const files = {};
  let total = 0;
  async function add(path, blob, maximum) {
    if (!(blob instanceof Blob) || !blob.size || blob.size > maximum) throw invalid();
    total += blob.size;
    if (total > MAX_WORKSHOP_ZIP) throw oversize();
    files[path] = new Uint8Array(await blob.arrayBuffer());
  }
  async function imagesFor(prefix, images, fields) {
    const result = {};
    for (const key of fields) {
      const image = images[key];
      if (!image) continue;
      if (!mimeTypes.has(image.type) || (key !== 'generatedImage' && image.type !== 'image/png')) throw invalid();
      await add(prefix + '/' + key + '.img', image, MAX_IMAGE_BYTES);
      result[key] = image.type;
    }
    return result;
  }
  async function draftFor(prefix, raw, images) {
    const {modelZip, ...state} = normalizeState(raw, options);
    if (modelZip) await add(prefix + '/model.zip', modelZip, MAX_MODEL);
    return {state, images: await imagesFor(prefix, images, BLOB_KEYS), model: Boolean(modelZip)};
  }
  const current = await draftFor('current', snapshot.state, snapshot.images);
  const drafts = [];
  for (const [id, item] of snapshot.drafts) {
    if (!ids.has(id) || id === current.state.suitorId) continue;
    drafts.push([id, await draftFor('draft/' + id, item.state, item.images)]);
  }
  const roster = [];
  for (const item of snapshot.roster) {
    const id = item.suitorId;
    if (!ids.has(id)) continue;
    const prefix = 'roster/' + id;
    if (item.modelZip) await add(prefix + '/model.zip', item.modelZip, MAX_MODEL);
    roster.push([id, {images: await imagesFor(prefix, item, rosterFields), model: Boolean(item.modelZip), modelUrl: item.modelUrl || ''}]);
  }
  const hashes = {};
  for (const [path, bytes] of Object.entries(files)) hashes[path] = await digest(bytes);
  const manifest = strToU8(JSON.stringify({format: FORMAT, version: 1, workshop: WORKSHOP_ID,
    current, drafts, roster, editor: editorsFor(snapshot.editor, ids), hashes}));
  if (manifest.length > MAX_MANIFEST || total + manifest.length > MAX_WORKSHOP_ZIP) throw oversize();
  const zip = zipSync({...files, 'manifest.json': manifest}, {level: 0});
  if (zip.length > MAX_WORKSHOP_ZIP) throw oversize();
  return new Blob([zip], {type: 'application/zip'});
}

export async function readWorkshopZip(file, ids) {
  if (!file.size) throw invalid();
  if (file.size > MAX_WORKSHOP_ZIP) throw oversize();
  let total = 0;
  const seen = new Set();
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {filter: entry => {
    const max = entry.name === 'manifest.json' ? MAX_MANIFEST : entry.name.endsWith('/model.zip') ? MAX_MODEL : MAX_IMAGE_BYTES;
    if (seen.has(entry.name) || !(entry.name === 'manifest.json' || fileKey.test(entry.name)) ||
        !entry.originalSize || entry.originalSize > max) throw invalid();
    seen.add(entry.name);
    total += entry.originalSize;
    if (total > MAX_WORKSHOP_ZIP || seen.size > 130) throw oversize();
    return true;
  }});
  function take(name) {
    const bytes = files[name];
    if (!(bytes instanceof Uint8Array) || !seen.delete(name) || !bytes.length) throw invalid();
    return bytes;
  }
  const manifest = JSON.parse(strFromU8(take('manifest.json')));
  if (manifest?.format !== FORMAT || manifest.version !== 1 || manifest.workshop !== WORKSHOP_ID ||
      !manifest.hashes || Object.keys(manifest.hashes).length !== seen.size) throw invalid();
  for (const path of seen) {
    if (!Object.hasOwn(manifest.hashes, path) || manifest.hashes[path] !== await digest(files[path])) throw invalid();
  }

  async function modelFor(prefix, flag, advanced) {
    if (flag === false) return null;
    if (flag !== true) throw invalid();
    const expected = new Set(['model.json', 'metadata.json', 'weights.bin']);
    let size = 0;
    const parts = unzipSync(take(prefix + '/model.zip'), {filter: entry => {
      if (!expected.delete(entry.name)) throw invalid();
      size += entry.originalSize;
      if (!entry.originalSize || size > 12 * 1024 * 1024) throw invalid();
      return true;
    }});
    if (expected.size) throw invalid();
    return packPoseModel(Object.entries(parts).map(([name, data]) => new File([data], name)), modelClassesFor(advanced));
  }
  function imagesFor(prefix, imageTypes, fields) {
    if (!imageTypes || typeof imageTypes !== 'object' || Array.isArray(imageTypes)) throw invalid();
    const images = {};
    for (const [key, mime] of Object.entries(imageTypes)) {
      if (!fields.includes(key) || !mimeTypes.has(mime) || (key !== 'generatedImage' && mime !== 'image/png')) throw invalid();
      const bytes = take(prefix + '/' + key + '.img');
      if (detectImageFormat(bytes) !== mime) throw invalid();
      images[key] = new Blob([bytes], {type: mime});
    }
    return images;
  }
  async function draftFor(prefix, record, id = undefined) {
    const raw = record?.state;
    if (!raw || raw.version !== STATE_VERSION || (raw.suitorId !== null && !ids.has(raw.suitorId)) ||
        (id !== undefined && raw.suitorId !== id)) throw invalid();
    if (record.model && !['basic', 'advanced'].includes(raw.modelTrainingMode)) throw invalid();
    const images = imagesFor(prefix, record.images, BLOB_KEYS);
    const modelZip = await modelFor(prefix, record.model, raw.modelTrainingMode === 'advanced');
    return {state: normalizeState({...raw, modelZip,
      modelLabels: modelZip ? [...modelClassesFor(raw.modelTrainingMode === 'advanced')] : raw.modelLabels}, options), images};
  }
  async function people(records, map) {
    if (!Array.isArray(records) || records.length > ids.size) throw invalid();
    const known = new Set();
    const result = [];
    for (const entry of records) {
      if (!Array.isArray(entry) || entry.length !== 2) throw invalid();
      const [id, record] = entry;
      if (!ids.has(id) || known.has(id)) throw invalid();
      known.add(id);
      result.push(await map(id, record));
    }
    return result;
  }
  const current = await draftFor('current', manifest.current);
  const drafts = await people(manifest.drafts, async (id, record) => {
    if (id === current.state.suitorId) throw invalid();
    return [id, await draftFor('draft/' + id, record, id)];
  });
  const roster = await people(manifest.roster, async (id, record) => {
    const prefix = 'roster/' + id;
    const images = imagesFor(prefix, record?.images, rosterFields);
    if (!images.kimePng || typeof record.modelUrl !== 'string') throw invalid();
    const modelZip = await modelFor(prefix, record.model, Boolean(images.rejectedPng));
    const modelUrl = record.modelUrl ? normalizeModelUrl(record.modelUrl, {allowedHosts: ALLOWED_MODEL_HOSTS}) : '';
    return {suitorId: id, ...images, modelZip, modelUrl};
  });
  if (seen.size) throw invalid();
  return {...current, drafts, roster, editor: editorsFor(manifest.editor, ids, true)};
}
