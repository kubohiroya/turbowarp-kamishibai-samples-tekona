import {t} from './i18n.js';
// 工程と入力状態。IndexedDBへ保存する前後で必ず normalizeState を通し、壊れた保存値でも起動できるようにする。

import {ALLOWED_MODEL_HOSTS} from './config.js';
import {hasOrderedClasses} from './model-order.js';
import {normalizeModelUrl} from '@kubohiroya/turbowarp-kamishibai-ws/model-url.js';

export const STATE_VERSION = 1;

/** 工程の順序。hash（#/suitor など）と一致させる。 */
export const STEPS = Object.freeze([
  {id: 'portal', title: t('イントロダクション', 'Introduction')},
  {id: 'suitor', title: t('求婚者を選ぶ', 'Choose a suitor')},
  {id: 'draw', title: t('棒人間を描く', 'Draw a stick figure')},
  {id: 'copilot', title: t('AIに絵を描かせる', 'Create art with AI')},
  {id: 'train', title: t('AIにポーズを学習させる', 'Train a pose model')},
  {id: 'import', title: t('AI絵を取り込む', 'Import AI art')},
  {id: 'tm', title: t('紙芝居の進め方を選ぶ', 'Choose how to play')},
  {id: 'build', title: t('試演・保存', 'Preview and save')},
]);

/** IndexedDBに保存する画像のキー。 */
export const BLOB_KEYS = Object.freeze(['stickPng', 'stickRejectedPng', 'generatedImage', 'kimePng', 'rejectedPng', 'preparedKimePng']);

export const DEFAULT_ADJUST = Object.freeze({
  offsetX: 0,
  offsetY: 0,
  scale: 1,
  padding: 24,
  pivotX: 240,
  pivotY: 240,
  chromaKey: false,
  tolerance: 80,
});

export function defaultState() {
  return {
    version: STATE_VERSION,
    step: 'portal',
    suitorId: null,
    description: '',
    rejectedDescription: '',
    openAiDetails: '',
    adjust: {...DEFAULT_ADJUST},
    advanced: false,
    stickFromFile: false,
    skipImageGeneration: false,
    skipFrom: null,
    preparedKime: false,
    rosterSavedRevision: null,
    modelZip: null,
    modelUrl: '',
    modelLabels: [],
    modelTrainingMode: null,
    modelVerifiedUrl: '',
    // モデルなしで進む（決めポーズの認識をしない作品にする）。TMがうまくいかないときの逃げ道。
    modelSkipped: false,
    playbackChoice: null,
    inputsRevision: 0,
  };
}

const clamp = (value, min, max, fallback) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;

/**
 * 保存値を現在の形へそろえる。不明なキーは捨て、範囲外の値は丸める。
 * @param {unknown} raw
 * @param {{canvasSize?: number}} [options]
 */
export function normalizeState(raw, {canvasSize = 480} = {}) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;
  const input = /** @type {Record<string, any>} */ (raw);
  if (input.version !== STATE_VERSION) return base;
  const step = STEPS.some((item) => item.id === input.step) ? input.step : base.step;
  const adjustInput = input.adjust && typeof input.adjust === 'object' ? input.adjust : {};
  const half = canvasSize / 2;
  const adjust = {
    offsetX: clamp(adjustInput.offsetX, -canvasSize, canvasSize, 0),
    offsetY: clamp(adjustInput.offsetY, -canvasSize, canvasSize, 0),
    scale: clamp(adjustInput.scale, 0.2, 3, 1),
    padding: clamp(adjustInput.padding, 0, Math.floor(canvasSize * 0.4), DEFAULT_ADJUST.padding),
    pivotX: clamp(adjustInput.pivotX, 0, canvasSize, half),
    pivotY: clamp(adjustInput.pivotY, 0, canvasSize, half),
    chromaKey: adjustInput.chromaKey === true,
    tolerance: clamp(adjustInput.tolerance, 0, 255, DEFAULT_ADJUST.tolerance),
  };
  const modelUrl = typeof input.modelUrl === 'string' ? input.modelUrl.slice(0, 2048) : '';
  let modelVerifiedUrl = '';
  if (modelUrl && input.modelVerifiedUrl === modelUrl) {
    try {
      modelVerifiedUrl = normalizeModelUrl(modelUrl, {allowedHosts: ALLOWED_MODEL_HOSTS});
    } catch {
      // Preserve editable input without trusting a stored URL.
    }
  }
  const modelZip = input.modelZip instanceof Blob && input.modelZip.type === 'application/zip' &&
    input.modelZip.size > 0 && input.modelZip.size <= 13 * 1024 * 1024 ? input.modelZip : null;
  return {
    version: STATE_VERSION,
    step,
    suitorId: typeof input.suitorId === 'string' && input.suitorId ? input.suitorId : null,
    description: typeof input.description === 'string' ? input.description.slice(0, 1000) : '',
    rejectedDescription: typeof input.rejectedDescription === 'string' ? input.rejectedDescription.slice(0, 1000) : '',
    openAiDetails: typeof input.openAiDetails === 'string' ? input.openAiDetails.slice(0, 240) : '',
    adjust,
    advanced: input.advanced === true,
    stickFromFile: input.stickFromFile === true,
    skipImageGeneration: input.skipImageGeneration === true,
    // Older opt-outs used separate flags for steps 4 and 6.
    skipFrom: [3, 4, 5, 6].includes(input.skipFrom) ? input.skipFrom
      : input.skipImageGeneration === true ? 4
        : input.preparedKime === true || input.importMode === 'fallback' ? 6 : null,
    preparedKime: input.preparedKime === true,
    rosterSavedRevision: Number.isInteger(input.rosterSavedRevision) && input.rosterSavedRevision >= 0 ? input.rosterSavedRevision : null,
    modelZip,
    modelUrl,
    modelLabels: (modelZip || modelVerifiedUrl) && Array.isArray(input.modelLabels)
      ? input.modelLabels.filter((label) => typeof label === 'string')
      : [],
    modelVerifiedUrl,
    modelTrainingMode: (modelZip || modelVerifiedUrl) && ['basic', 'advanced'].includes(input.modelTrainingMode) ? input.modelTrainingMode : null,
    modelSkipped: input.modelSkipped === true,
    playbackChoice: ['pose', 'click'].includes(input.playbackChoice) ? input.playbackChoice : null,
    inputsRevision: Number.isInteger(input.inputsRevision) && input.inputsRevision >= 0 ? input.inputsRevision : 0,
  };
}

export function drawingCourse(state) {
  return state.advanced ? 'advanced' : 'basic';
}

export function hasModelForMode(state) {
  return Boolean((state.modelZip || state.modelVerifiedUrl) && state.modelTrainingMode === drawingCourse(state) &&
    hasOrderedClasses(state.modelLabels, state.advanced));
}

export function selectedImportMode(state) {
  return state.skipFrom || state.preparedKime ? 'fallback' : drawingCourse(state);
}

export function hasPlaybackModel(state) {
  return selectedImportMode(state) !== 'fallback' && hasModelForMode(state);
}

/**
 * その工程へ進めるか判定する。進めない場合は日本語の理由と戻る工程を返す。
 * @param {string} stepId
 * @param {ReturnType<typeof defaultState>} state
 * @param {{stickPng?: boolean, stickRejectedPng?: boolean, kimePng?: boolean, rejectedPng?: boolean}} blobs 保存済みの画像
 * @returns {{ok: true} | {ok: false, message: string, redirect: string}}
 */
export function checkStepRequirements(stepId, state, blobs) {
  const needSuitor = {ok: false, message: t('先に求婚者を選んでください。', 'Choose a suitor first.'), redirect: 'suitor'};
  switch (stepId) {
    case 'portal':
    case 'suitor':
      return {ok: true};
    case 'draw':
    case 'train':
    case 'import':
    case 'tm':
      return state.suitorId ? {ok: true} : needSuitor;
    case 'copilot':
      if (!state.suitorId) return needSuitor;
      if (state.skipFrom && state.skipFrom <= 4) return {ok: true};
      if (!blobs.stickPng) return {ok: false, message: t('先に棒人間を描いて「次へ」を押してください。', 'Draw a stick figure first, then select “Next”.'), redirect: 'draw'};
      if (state.advanced && !blobs.stickRejectedPng) return {ok: false, message: t(
        'B. 発展では断られたときのポーズの棒人間も描いてください。',
        'In B. Advanced, draw a stick figure for the rejection pose too.',
      ), redirect: 'draw'};
      return {ok: true};
    case 'build':
      if (!state.suitorId) return needSuitor;
      if (selectedImportMode(state) === 'fallback') return {ok: true};
      if (!blobs.kimePng) return {ok: false, message: t(
        '先に⑥で決めポーズの絵を選び、「決めポーズの絵を登録」を押してください。',
        'Choose the proposal image in ⑥ and select “Register proposal pose”.',
      ), redirect: 'import'};
      if (selectedImportMode(state) === 'advanced' && !blobs.rejectedPng) return {ok: false, message: t(
        '⑥のB. 発展で断られたときのポーズの絵も取り込んでください。',
        'In ⑥, import the rejection pose for B. Advanced as well.',
      ), redirect: 'import'};
      if (!hasPlaybackModel(state) && !state.modelSkipped) return {ok: false, message: t(
        '⑤でこの求婚者のモデルのURLを確認するか、⑦で「クリックで進める」を選んでください。',
        'Check this suitor’s model URL in ⑤ or choose “Play with clicks” in ⑦.',
      ), redirect: 'tm'};
      return {ok: true};
    default:
      return {ok: false, message: t('その画面はありません。', 'This step does not exist.'), redirect: 'portal'};
  }
}

/** @param {string} hash location.hash */
export function stepFromHash(hash) {
  const id = String(hash || '').replace(/^#\/?/u, '').split(/[?/]/u)[0] || 'portal';
  return STEPS.some((item) => item.id === id) ? id : 'portal';
}
