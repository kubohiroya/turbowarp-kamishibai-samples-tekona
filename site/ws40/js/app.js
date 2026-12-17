import {extractTrainerModel, localTrainerURL, packPoseModel} from './local-pose-model.js';
// 40分WSポータルの画面制御。工程ごとの処理は純粋なモジュールとアダプターへ分け、ここでは配線だけを行う。
import {
  ALLOWED_MODEL_HOSTS, COPILOT_URL, EXPERIENCE_LINKS, KIME_CANVAS_SIZE, MAX_IMAGE_BYTES,
  MODEL_RECHECK_TIMEOUT_MS, modelClassesFor, STICK_FIGURE_DRAW_URL, STICK_FIGURE_STORAGE_KEY, STORY_ASSETS_BASE, SUITORS_URL,
  WORKSHOP_ID,
} from './config.js';
import {suitorProfiles} from './suitor-profiles.js';
import {buildCopilotPrompt, formatCopilotDetails} from './copilot.js';
import {validateImageFile} from '@kubohiroya/turbowarp-kamishibai-ws/image-format.js';
import {applyChromaKey, computeImageLayout} from '@kubohiroya/turbowarp-kamishibai-ws/image-layout.js';
import {activeMediaCount, installMediaGuards, openMedia, stopAllMedia, stopMedia} from '@kubohiroya/turbowarp-kamishibai-ws/media.js';
import {normalizeModelUrl} from '@kubohiroya/turbowarp-kamishibai-ws/model-url.js';
import {orderedClassGuide, verifyOrderedPoseModel} from './model-order.js';
import {buildWorkSb3, playSb3} from './sb3-adapter.js';
import {BLOB_KEYS, DEFAULT_ADJUST, STEPS, checkStepRequirements, defaultState, drawingCourse, hasModelForMode, hasPlaybackModel, selectedImportMode, normalizeState, stepFromHash} from './state.js?v=introduction-1';
import {download, rasterize} from '@kubohiroya/turbowarp-kamishibai-ws/browser.js';
import {StickFigureBridge, buildEmbedUrl, fitFrameToContent} from '@kubohiroya/turbowarp-kamishibai-ws/stick-figure-bridge.js';
import {store, replaceWorkshopEntries} from './store.js?v=workshop-zip-1';
import {readWorkshopZip, writeWorkshopZip} from './workshop-zip.js';
import {clearTrainerSessions} from './trainer-reset.js';
import {resolvePoseTrainerPath} from './trainer-page.js';
import {loadSuitors} from './suitors.js';
import {imageAlternatives, brokerEndpoint, generateWorkshopImage, pngInput} from './image-broker.js';

const $ = (selector) => /** @type {any} */ (document.querySelector(selector));
const $$ = (selector) => /** @type {any[]} */ ([...document.querySelectorAll(selector)]);

let state = defaultState();
/** @type {Map<string, Blob>} */
const blobs = new Map();
/** @type {Map<string, {suitorId: string, kimePng: Blob, rejectedPng: Blob, stickPng?: Blob, stickRejectedPng?: Blob, modelZip?: Blob, modelUrl: string}>} */
const roster = new Map();
const drafts = new Map();
let switchingSuitor = false;
let suitorRevision = 0;
const pngBlob = value => value instanceof Blob && value.type === 'image/png';
const personBlobs = () => Object.fromEntries(blobs);
const workFor = id => id === state.suitorId ? {state, images: personBlobs()} : drafts.get(id);
const playbackChoiceFor = id => workFor(id)?.state.playbackChoice ??
  (roster.has(id) ? ((roster.get(id).modelZip || roster.get(id).modelUrl) ? 'pose' : 'click') : null);
/** @type {Array<Record<string, any>>} */
let suitors = [];
let exportSize;
let assetsBase = new URL(STORY_ASSETS_BASE, location.href);

// ---- 保存 ----
let saveTimer;
/** スライダー操作などの連続した変更はまとめて保存する。 */
function persist() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(persistNow, 150);
}
/** 工程の区切り（決定・確認・ページを離れるとき）はすぐに保存する。 */
let clearing = false;
function persistNow() {
  clearTimeout(saveTimer);
  // 消去後の再読込の途中（pagehide）で、消す前の状態を書き戻さない。
  if (clearing) return Promise.resolve();
  return store.set('state', state).catch(() => {
    showGlobal('このPCに入力を保存できませんでした。ページを閉じると入力が消えます。');
    return false;
  });
}
function updateState(patch) {
  state = {...state, ...patch};
  persist();
  renderStepNav();
}
async function setBlob(key, blob) {
  if (clearing) return false;
  if (blob) blobs.set(key, blob); else blobs.delete(key);
  try {
    if (blob) await store.set(key, blob); else await store.delete(key);
  } catch {
    showGlobal('このPCに画像を保存できませんでした。ページを閉じると画像が消えます。');
    renderStepNav();
    return false;
  }
  renderStepNav();
  return true;
}
function invalidateBuild() {
  sb3Cache = null;
  updateState({inputsRevision: state.inputsRevision + 1});
}

// ---- 共通表示 ----
function showGlobal(message) {
  const element = $('#global-message');
  element.textContent = message;
  element.hidden = !message;
}
function selectedSuitor() {
  return suitors.find((suitor) => suitor.id === state.suitorId) ?? null;
}
function assetUrl(relative) {
  return new URL(relative, assetsBase).href;
}
const objectUrls = new Map();
function blobUrl(key) {
  const blob = blobs.get(key);
  if (!blob) return '';
  const cached = objectUrls.get(key);
  if (cached?.blob === blob) return cached.url;
  if (cached) URL.revokeObjectURL(cached.url);
  const url = URL.createObjectURL(blob);
  objectUrls.set(key, {blob, url});
  return url;
}
function personProgress(person, images = {}) {
  const mode = selectedImportMode(person);
  const fallback = mode === 'fallback';
  const ready = Boolean(images.kimePng && (mode !== 'advanced' || images.rejectedPng));
  return {
    portal: false,
    suitor: Boolean(person.suitorId),
    draw: Boolean(images.stickPng && (!person.advanced || images.stickRejectedPng)),
    copilot: Boolean(person.skipImageGeneration || images.generatedImage || images.kimePng || images.preparedKimePng),
    train: hasModelForMode(person),
    import: fallback || ready,
    tm: Boolean(person.playbackChoice && (fallback || (ready && (person.playbackChoice === 'click' || hasPlaybackModel(person))))),
  };
}
let facesSignature = '';
function renderSuitorFaces() {
  const selectedId = state.suitorId;
  const signature = JSON.stringify([selectedId, suitors.map(({id}) => [id, playbackChoiceFor(id)])]);
  if (signature === facesSignature) return;
  facesSignature = signature;
  const list = $('#step-suitors');
  list.replaceChildren(...suitors.filter(person => person.selectable).slice(0, 8).map(person => {
    const choice = playbackChoiceFor(person.id);
    const done = choice === 'pose';
    const selected = person.id === selectedId;
    const item = document.createElement('li');
    item.className = 'ws40-step-face';
    item.dataset.suitorId = person.id;
    item.dataset.done = String(done);
    item.dataset.selected = String(selected);
    if (selected) item.setAttribute('aria-current', 'true');
    const label = person.displayName + (selected ? '・選択中' : '') +
      (done ? '・自分のポーズで進める' : choice === 'click' ? '・クリックで進める' : '・進め方は未設定');
    const button = document.createElement('button');
    button.type = 'button';
    button.title = selected ? label : person.displayName + 'に切り替える';
    button.setAttribute('aria-pressed', String(selected));
    button.addEventListener('click', async () => {
      await selectWorkingSuitor(person.id);
      closeStepOutline();
      focusStepHeading(currentStep);
    });
    const image = document.createElement('img');
    image.src = assetUrl(person.standImage);
    image.alt = label;
    button.append(image);
    item.append(button);
    return item;
  }));
}
function isWorkshopEditorKey(key) {
  return key === STICK_FIGURE_STORAGE_KEY ||
    (key.endsWith(':state') && (key.startsWith('stick-figure-draw:' + kimeEditorWs('')) ||
                               key.startsWith('stick-figure-draw:' + rejectedEditorWs(''))));
}
function renderResetButton() {
  // The trainer can have saved sessions even when the workshop has no draft.
  $('#clear-data').disabled = clearing;
}
function renderStepNav() {
  if (switchingSuitor) return;
  const current = stepFromHash(location.hash);
  const done = personProgress(state, personBlobs());
  renderSuitorFaces();
  const list = $('#step-nav');
  // 状態更新でリンクを置き換えると、キーボードのフォーカスが消える。
  if (!list.childElementCount) list.replaceChildren(...STEPS.map((step, index) => {
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.id = `step-nav-${step.id}`;
    link.setAttribute('role', 'link');
    link.textContent = `${index + 1}. ${step.title}`;
    item.append(link);
    return item;
  }));
  const assets = stepRequirementAssets();
  STEPS.forEach((step, index) => {
    const link = list.children[index].firstElementChild;
    const active = step.id === current;
    const skipped = Boolean(state.skipFrom && index + 1 >= state.skipFrom && index + 1 <= 6);
    const check = checkStepRequirements(step.id, state, assets);
    const available = check.ok;
    const completed = Boolean(done[step.id] && !skipped && available);
    link.setAttribute('aria-disabled', String(!available));
    if (available) {
      link.href = `#/${step.id}`;
      link.removeAttribute('title');
    } else {
      link.removeAttribute('href');
      link.title = check.message;
    }
    if (active) link.setAttribute('aria-current', 'step');
    else link.removeAttribute('aria-current');
    if (skipped) link.dataset.skipped = 'true';
    else delete link.dataset.skipped;
    if (completed) link.dataset.done = 'true';
    else delete link.dataset.done;
    link.dataset.stage = active ? 'current' : skipped ? 'skipped' : completed ? 'done' : available ? 'available' : 'blocked';
    link.setAttribute('aria-description', !available ? link.title : skipped ? '省略' : completed ? '完了' : '未完了');
  });
  if (current === 'portal') renderResetButton();
  if (currentStep === 'tm') renderTmChoice();
}

// ---- 作業の書き出し・読み込み ----
const workshopSuitorIds = () => new Set(suitors.filter(person => person.selectable).slice(0, 8).map(person => person.id));
function portableEditorKeys(ids) {
  return Object.fromEntries([
    ['legacy', STICK_FIGURE_STORAGE_KEY],
    ['migrated', STICK_FIGURE_STORAGE_KEY + ':migrated'],
    ...[...ids].flatMap(id => [
      ['kime:' + id, 'stick-figure-draw:' + kimeEditorWs(id) + ':state'],
      ['rejected:' + id, 'stick-figure-draw:' + rejectedEditorWs(id) + ':state'],
    ]),
  ]);
}
function readPortableEditors(keys) {
  return Object.fromEntries(Object.entries(keys).flatMap(([id, key]) => {
    const value = localStorage.getItem(key);
    return value === null ? [] : [[id, value]];
  }));
}
function setPortableEditors(values, keys) {
  for (const [id, key] of Object.entries(keys)) {
    if (Object.hasOwn(values, id)) localStorage.setItem(key, values[id]);
    else localStorage.removeItem(key);
  }
}
let portableBusy = false;
let pendingPortableImport = null;
function portableStatus(text) {
  const status = $('#workshop-zip-status');
  status.textContent = text;
  status.hidden = !text;
}
function setPortableBusy(value) {
  portableBusy = value;
  $('#workshop-zip-export').disabled = value;
  $('#workshop-zip-open').disabled = value;
}
function bindWorkshopTransfer() {
  const picker = $('#workshop-zip-file');
  const confirm = $('#workshop-zip-confirm');
  $('#workshop-zip-export').addEventListener('click', async () => {
    if (portableBusy || switchingSuitor || clearing) return;
    setPortableBusy(true);
    portableStatus('作業をまとめています…');
    try {
      const ids = workshopSuitorIds();
      const editor = readPortableEditors(portableEditorKeys(ids));
      const zip = await writeWorkshopZip({state, images: personBlobs(), drafts: [...drafts], roster: [...roster.values()], editor}, ids);
      const date = new Date().toISOString().slice(0, 10);
      // The drawer is modal; the download link must belong to its active subtree.
      const link = document.createElement('a');
      link.href = URL.createObjectURL(zip);
      link.download = `tekona-workshop-${date}.zip`;
      $('#workshop-transfer').append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      portableStatus('作業ZIPを書き出しました。');
    } catch {
      portableStatus('書き出せませんでした。保存領域にアクセスできないか、作業ファイルが大きすぎます。');
    } finally { setPortableBusy(false); }
  });
  $('#workshop-zip-open').addEventListener('click', () => {
    if (!portableBusy && !clearing) picker.click();
  });
  picker.addEventListener('change', async () => {
    const file = picker.files[0];
    picker.value = '';
    if (!file || portableBusy || switchingSuitor || clearing) return;
    setPortableBusy(true);
    portableStatus('作業ZIPを確認しています…');
    try {
      const ids = workshopSuitorIds();
      const snapshot = await readWorkshopZip(file, ids);
      if (!$('#step-nav-panel').open) {
        setPortableBusy(false);
        portableStatus('読み込みをキャンセルしました。作業は変わっていません。');
        return;
      }
      pendingPortableImport = {ids, snapshot};
      confirm.returnValue = '';
      confirm.showModal();
    } catch {
      pendingPortableImport = null;
      setPortableBusy(false);
      portableStatus('読み込めませんでした。この教材で書き出した256 MB以下の作業ZIPを選んでください。今の作業は変わっていません。');
    }
  });
  confirm.addEventListener('close', async () => {
    const pending = pendingPortableImport;
    pendingPortableImport = null;
    if (confirm.returnValue !== 'replace' || !pending || clearing) {
      setPortableBusy(false);
      portableStatus('読み込みをキャンセルしました。作業は変わっていません。');
      return;
    }
    const {ids, snapshot} = pending;
    const keys = portableEditorKeys(ids);
    let oldEditors;
    clearing = true; // Block pending autosaves, including the pagehide save on reload.
    clearTimeout(saveTimer);
    suitorRevision++;
    verifyController?.abort();
    brokerJob?.abort();
    closeLocalPoseTrainer();
    stopCameraCheck();
    portableStatus('作業を復元しています…');
    try {
      oldEditors = readPortableEditors(keys);
      setPortableEditors(snapshot.editor, keys);
      const replace = [
        ['state', snapshot.state], ['roster', snapshot.roster],
        ...Object.entries(snapshot.images),
        ...snapshot.drafts.map(([id, draft]) => ['draft:' + id, draft]),
      ];
      await replaceWorkshopEntries([...BLOB_KEYS, ...[...ids].map(id => 'draft:' + id)], replace);
    } catch {
      if (oldEditors) {
        try { setPortableEditors(oldEditors, keys); } catch {}
      }
      clearing = false;
      setPortableBusy(false);
      if (currentStep === 'train') enterTrain();
      portableStatus('作業を保存できませんでした。保存容量を確認してからもう一度お試しください。');
      return;
    }
    history.replaceState(null, '', '#/' + snapshot.state.step);
    location.reload();
  });
}

// ---- 画面遷移 ----
let currentStep = '';
let guardedStep = '';
function closeStepOutline() {
  const drawer = $('#step-nav-panel');
  if (!drawer.open) return;
  drawer.close();
  $('#step-nav-toggle').setAttribute('aria-expanded', 'false');
}
function bindStepOutline() {
  const toggle = $('#step-nav-toggle');
  const drawer = $('#step-nav-panel');
  toggle.addEventListener('click', () => {
    if (drawer.open) return;
    drawer.scrollTop = 0;
    drawer.showModal();
    toggle.setAttribute('aria-expanded', 'true');
  });
  $('#step-nav-close').addEventListener('click', closeStepOutline);
  drawer.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeStepOutline();
  });
  let startedOnBackdrop = false;
  const onBackdrop = (event) => {
    if (event.target !== drawer) return false;
    const bounds = drawer.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX >= bounds.right
      || event.clientY < bounds.top || event.clientY >= bounds.bottom;
  };
  drawer.addEventListener('pointerdown', (event) => { startedOnBackdrop = onBackdrop(event); });
  drawer.addEventListener('click', (event) => {
    if (startedOnBackdrop && onBackdrop(event)) closeStepOutline();
    startedOnBackdrop = false;
  });
  $('#step-nav').addEventListener('click', (event) => {
    const link = event.target.closest('a[href]');
    if (!link || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return;
    closeStepOutline();
    if (link.getAttribute('aria-current') === 'step') {
      event.preventDefault();
      focusStepHeading(currentStep);
    }
  });
  toggle.disabled = false;
}
function stepRequirementAssets() {
  return {stickPng: blobs.has('stickPng'), stickRejectedPng: blobs.has('stickRejectedPng'), kimePng: blobs.has('kimePng'), rejectedPng: blobs.has('rejectedPng')};
}
function focusStepHeading(step) {
  const heading = $(`#step-${step} h2`);
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus();
}
function route() {
  const step = stepFromHash(location.hash);
  const check = checkStepRequirements(step, state, stepRequirementAssets());
  const resuming = !currentStep && state.suitorId && state.step === step;
  if (!check.ok && !resuming) {
    showGlobal(check.message);
    guardedStep = check.redirect;
    location.replace(`#/${check.redirect}`);
    return;
  }
  if (currentStep && currentStep !== step && guardedStep !== step) showGlobal('');
  const moveFocus = Boolean(currentStep && (currentStep !== step || guardedStep === step));
  guardedStep = '';
  if (currentStep === 'portal' && step !== 'portal') stopCameraCheck();
  if (currentStep === 'build' && step !== 'build') stopPlayer();
  if (step !== 'train') {
    closeLocalPoseTrainer();
    localModelRegistration++;
  }
  currentStep = step;
  for (const section of $$('.ws40-step')) section.hidden = section.dataset.step !== step;
  updateState({step});
  renderStepContent(step, check);
  if (moveFocus) {
    closeStepOutline();
    focusStepHeading(step);
  }
}

// Keep the current screen when switching to someone who still needs an earlier step.
function renderStepContent(step, check) {
  $('.ws40-required')?.remove();
  if (!check.ok) {
    const notice = document.createElement('div');
    notice.className = 'ws40-card ws40-required';
    notice.setAttribute('role', 'status');
    const message = document.createElement('p');
    message.textContent = selectedSuitor().displayName + '：' + check.message;
    const link = document.createElement('a');
    link.className = 'ws40-button';
    link.href = '#/' + check.redirect;
    link.textContent = $('#step-nav-' + check.redirect).textContent;
    notice.append(message, link);
    $(`#step-${step} h2`).after(notice);
    return;
  }
  ({portal: enterPortal, suitor: enterSuitor, draw: enterDraw, copilot: enterCopilot, train: enterTrain, import: enterImport, tm: enterTm, build: enterBuild})[step]?.();
}

// ---- 入口・環境確認 ----
/** 確認項目ごとに1行を更新する。kind（camera/audio/network）はE2Eの data-testid に使う。 */
function addCheck(label, ok, detail, kind) {
  let item = $$('#check-results li').find((element) => element.dataset.check === label);
  if (!item) {
    item = document.createElement('li');
    item.dataset.check = label;
    if (kind) item.dataset.testid = `env-${kind}-status`;
    $('#check-results').append(item);
  }
  item.dataset.ok = String(ok);
  item.textContent = `${label}：${detail}`;
}
let cameraStream = null;
let cameraTimer;
let cameraRequest = 0;
function stopCameraCheck() {
  cameraRequest++;
  clearTimeout(cameraTimer);
  if (cameraStream) stopMedia(cameraStream);
  cameraStream = null;
  const video = $('#camera-preview');
  video.srcObject = null;
  video.hidden = true;
}
function enterPortal() {
  const list = $('#experience-links');
  if (!list.childElementCount) {
    list.append(...EXPERIENCE_LINKS.map((link) => {
      const anchor = document.createElement('a');
      anchor.className = 'ws40-button';
      anchor.href = link.href;
      anchor.target = '_blank';
      anchor.rel = 'noopener';
      const seconds = link.storySeconds + link.poses * 15;
      anchor.textContent = `${link.title}を体験する（約${Math.floor(seconds / 60)}分${seconds % 60}秒）`;
      return anchor;
    }));
  }
}
async function checkCamera() {
  stopCameraCheck();
  const request = cameraRequest;
  try {
    const stream = await openMedia({video: true, audio: false});
    if (request !== cameraRequest || document.hidden || currentStep !== 'portal') return stopMedia(stream);
    cameraStream = stream;
    const video = $('#camera-preview');
    video.srcObject = cameraStream;
    video.hidden = false;
    await video.play().catch(() => {});
    if (request !== cameraRequest) return;
    addCheck('カメラ', true, '映りました。3秒後に止めます（映像は保存・送信しません）。', 'camera');
    cameraTimer = setTimeout(() => {
      stopCameraCheck();
      addCheck('カメラ', true, '確認を終えてカメラを止めました。', 'camera');
    }, 3000);
  } catch (error) {
    if (request !== cameraRequest) return;
    stopCameraCheck();
    addCheck('カメラ', false, error.message, 'camera');
  }
}
async function checkAudio() {
  try {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    gain.gain.value = 0.15;
    oscillator.frequency.value = 660;
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.4);
    oscillator.onended = () => context.close();
    addCheck('音', true, '「ピッ」と鳴ったか確かめてください。鳴らないときは音量とミュートを確かめます。', 'audio');
  } catch {
    addCheck('音', false, '音を鳴らせませんでした。', 'audio');
  }
}
async function checkNetwork() {
  const targets = [
    ['このページの設定', new URL(SUITORS_URL, location.href).href, 'same-origin'],
    ['Teachable Machine', 'https://teachablemachine.withgoogle.com/', 'no-cors'],
    ['Copilot', COPILOT_URL, 'no-cors'],
  ];
  const results = await Promise.all(targets.map(async ([label, url, mode]) => {
    try {
      const response = await fetch(url, {mode, cache: 'no-store', signal: AbortSignal.timeout(8000)});
      const ok = mode === 'no-cors' || response.ok;
      addCheck(`通信（${label}）`, ok, ok ? (mode === 'no-cors' ? '応答あり（利用できるかは未確認）。' : '設定を取得できました。') : `応答 ${response.status}`);
      return ok;
    } catch {
      addCheck(`通信（${label}）`, false, 'つながりません。Wi-Fiやフィルタリングの設定をスタッフに確かめてもらってください。');
      return false;
    }
  }));
  const all = results.every(Boolean);
  addCheck('通信', all, all ? '簡易確認は完了。外部サービスの利用可否は実際の操作で確認してください。' : '接続を確認できない相手があります。', 'network');
}

// ---- 求婚者選択 ----
function enterSuitor() {
  const list = $('#suitor-list');
  const person = selectedSuitor();
  const profile = person && suitorProfiles[person.id];
  $('#suitor-profile').hidden = !profile;
  $('#profile-name').textContent = person?.displayName ?? '';
  $('#profile-character').textContent = profile?.character ?? '';
  $('#profile-history').textContent = profile?.history ?? '';
  $('#suitor-roster-hint').hidden = !roster.size && !drafts.size;
  list.replaceChildren(...suitors.map((suitor) => {
    const label = document.createElement('label');
    label.className = 'ws40-suitor';
    const input = document.createElement('input');
    input.type = 'radio';
    input.name = 'suitor';
    input.value = suitor.id;
    input.disabled = !suitor.selectable;
    input.checked = suitor.id === state.suitorId;
    input.dataset.testid = `suitor-option-${suitor.id}`;
    input.addEventListener('change', () => {
      if (state.suitorId !== suitor.id) {
        void selectWorkingSuitor(suitor.id);
      }
      updateNext();
    });
    const image = document.createElement('img');
    image.src = assetUrl(suitor.standImage);
    image.alt = '';
    const name = document.createElement('strong');
    name.textContent = suitor.displayName + (playbackChoiceFor(suitor.id) === 'pose' ? ' ✅' : '');
    label.append(input, ' ', name, image);
    // suitors.json の notes は台本との対応を記した制作者向けのメモなので、参加者には見せない。
    return label;
  }));
  updateNext();
  function updateNext() {
    $('#step-suitor [data-next]').setAttribute('aria-disabled', String(!state.suitorId || switchingSuitor));
  }
}

function savedWork(id) {
  const saved = roster.get(id);
  if (!saved) return null;
  const advanced = Boolean(saved.rejectedPng);
  return {images: saved, state: {...defaultState(), suitorId: id, advanced,
    stickFromFile: Boolean(saved.stickPng),
    modelZip: saved.modelZip ?? null, modelUrl: saved.modelUrl, modelVerifiedUrl: saved.modelUrl,
    modelLabels: (saved.modelZip || saved.modelUrl) ? [...modelClassesFor(advanced)] : [],
    modelTrainingMode: (saved.modelZip || saved.modelUrl) ? (advanced ? 'advanced' : 'basic') : null,
    modelSkipped: !(saved.modelZip || saved.modelUrl), playbackChoice: (saved.modelZip || saved.modelUrl) ? 'pose' : 'click'}};
}
async function selectWorkingSuitor(id) {
  if (switchingSuitor || id === state.suitorId) return;
  switchingSuitor = true;
  suitorRevision++;
  closeLocalPoseTrainer();
  $('.ws40-workspace').inert = true;
  $('.ws40-steps').inert = true;
  showGlobal('');
  stopPlayer();
  clearBrokerPreview();
  rejectedRequest++;
  verifyController?.abort();
  try {
    if (state.suitorId) {
      const previous = {state, images: personBlobs()};
      drafts.set(state.suitorId, previous);
      try { await store.set('draft:' + state.suitorId, previous); }
      catch { showGlobal('このPCに保存できないため、ページを閉じると入力が消えます。'); }
    }
    resetSuitorControls();
    sourceBitmap?.close();
    sourceBitmap = null;
    keyedCanvas = null;
    stickStorageWarning = false;
    const saved = drafts.get(id) ?? savedWork(id);
    state = {...defaultState(), ...saved?.state, step: currentStep, suitorId: id, inputsRevision: state.inputsRevision + 1, rosterSavedRevision: null};
    sb3Cache = null;
    await Promise.all(BLOB_KEYS.map(key => setBlob(key, saved?.images[key] ?? null)));
    await persistNow();
  } catch {
    showGlobal('現在の作業を端末に保存できなかったため、求婚者を切り替えませんでした。');
  } finally {
    switchingSuitor = false;
    $('.ws40-workspace').inert = false;
    $('.ws40-steps').inert = false;
    renderStepContent(currentStep, checkStepRequirements(currentStep, state, stepRequirementAssets()));
    renderStepNav();
  }
}

function resetSuitorControls() {
  bridge?.dispose();
  bridge = null;
  bridgeAvailable = false;
  drawLoading = true;
  kimeEditorSuitor = null;
  rejectedBridge?.dispose();
  rejectedBridge = null;
  rejectedEditorSuitor = null;
  rejectedEditorRevision++;
  $('#stick-editor-host').replaceChildren();
  $('#stick-rejected-editor-host').replaceChildren();
  $('#stick-editor-fallback').hidden = true;
  delete $('#stick-preview').dataset.accepted;
  for (const field of $$('.ws40-step input[type="file"], #generated-paste, #rejected-paste')) field.value = '';
  for (const status of $$('#openai-rejected-status, #rejected-status, #build-status')) status.textContent = '';
  showImportError('');
  $('#build-error').hidden = true;
  setBuildBusy(false);
}

// ---- 棒人間 ----
const KIME_STICK_FILENAME = 'kime.png';
const REJECTED_STICK_FILENAME = 'rejected.png';

function stickEditorUrl(filename) {
  const url = new URL(STICK_FIGURE_DRAW_URL, location.href);
  url.searchParams.set('filename', filename);
  url.searchParams.set('lang', 'ja');
  return url.href;
}

/** @type {StickFigureBridge | null} */
let bridge = null;
let bridgeAvailable = false;
let drawLoading = true;
let drawProbeStarted = false;
let kimeEditorSuitor = null;
const kimeEditorWs = id => WORKSHOP_ID + '-kime-' + id;
let advancingStick = false;
let stickStorageWarning = false;
/** @type {StickFigureBridge | null} */
let rejectedBridge = null;
let rejectedEditorSuitor;
let rejectedEditorRevision = 0;
function setCourseOptOut(step) {
  if (step != null) {
    const first = state.skipFrom ? Math.min(step, state.skipFrom) : step;
    if (state.skipFrom === first) return;
    verifyController?.abort();
    rejectedRequest++;
    // Stop an in-flight request without discarding a picture already previewed.
    brokerJob?.abort();
    updateState({skipFrom: first, skipImageGeneration: first <= 4});
  } else if (state.skipFrom || state.skipImageGeneration) {
    // A/B resumes the preserved inputs. Clear old saves' destructive fallback flag.
    updateState({skipFrom: null, skipImageGeneration: false, preparedKime: false});
  } else {
    return;
  }
  invalidateBuild();
  void persistNow();
}

function renderDrawMode() {
  const basic = $('#draw-mode-basic');
  const advanced = $('#draw-mode-advanced');
  const fallback = $('#draw-mode-fallback');
  const skipped = state.skipFrom === 3;
  for (const tab of [basic, advanced, fallback]) {
    const selected = tab === (skipped ? fallback : state.advanced ? advanced : basic);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  }
  const course = $('#draw-panel-course');
  course.hidden = skipped;
  course.setAttribute('aria-labelledby', state.advanced ? advanced.id : basic.id);
  $('#draw-panel-fallback').hidden = !skipped;
  $('#draw-panel-basic').hidden = state.advanced;
  $('#draw-panel-advanced').hidden = !state.advanced;
  $('#draw-tip-advanced').hidden = !state.advanced;
  $('#draw-next-hint').hidden = $('#stick-export').hidden = skipped;
  $('#draw-skip-next').hidden = !skipped;
  $('#draw-destination').textContent = skipped ? '次のステップ　⑦ 紙芝居の進め方を選ぶ' : '次のステップ　④ AIに絵を描かせる';
  $('#draw-rejected').hidden = !state.advanced || skipped;
  const rejectedSource = $('#draw-rejected-source');
  const suitor = state.advanced ? selectedSuitor() : null;
  if (suitor) rejectedSource.src = assetUrl(suitor.rejectedImage);
  else rejectedSource.removeAttribute('src');
  const preview = $('#stick-rejected-preview');
  const url = blobUrl('stickRejectedPng');
  preview.hidden = !url;
  if (url) preview.src = url;
  else preview.removeAttribute('src');
  renderDrawNext();
  if (state.advanced && !skipped) void loadRejectedEditor();
}
async function setDrawMode(advanced) {
  if (advancingStick) return;
  if (advanced === null) {
    setCourseOptOut(3);
    renderDrawMode();
    return;
  }
  if (state.skipFrom) setCourseOptOut(null);
  if (state.advanced === advanced) {
    if (currentStep === 'draw') void enterDraw();
    return;
  }
  verifyController?.abort();
  rejectedRequest++;
  updateState({advanced});
  invalidateBuild();
  $('#rejected-status').textContent = '';
  renderDrawMode();
  void enterDraw();
  await persistNow();
}
const rejectedEditorWs = (suitorId) => WORKSHOP_ID + '-rejected-' + suitorId;
async function loadRejectedEditor() {
  const suitorId = state.suitorId;
  if (!suitorId || suitorId === rejectedEditorSuitor) return;
  rejectedEditorSuitor = suitorId;
  const revision = ++rejectedEditorRevision;
  const host = $('#stick-rejected-editor-host');
  const fallback = $('#stick-rejected-editor-fallback');
  const hint = $('#stick-rejected-hint');
  rejectedBridge?.dispose();
  rejectedBridge = null;
  host.replaceChildren();
  fallback.hidden = true;
  hint.textContent = '断られたときのポーズの棒人間エディタを読み込んでいます。';
  const current = () => rejectedEditorRevision === revision && state.suitorId === suitorId;
  const editorUrl = stickEditorUrl(REJECTED_STICK_FILENAME);
  try {
    if (!(await fetch(editorUrl, {method: 'HEAD', cache: 'no-cache'})).ok) throw Error();
    if (!current()) return;
    const iframe = document.createElement('iframe');
    iframe.title = '断られたときのポーズの棒人間エディタ';
    iframe.dataset.testid = 'stick-rejected-frame';
    iframe.allow = 'clipboard-write';
    iframe.src = buildEmbedUrl(editorUrl, {parentOrigin: location.origin, slots: 1, ws: rejectedEditorWs(suitorId)});
    // A second auto-fit observer can make the action below both editors
    // move on every frame at the responsive breakpoint. Use the normal
    // iframe height and let the embedded editor scroll if it needs room.
    const nextBridge = new StickFigureBridge(iframe, {
      onConfirm: ({png}) => {
        if (current() && currentStep === 'draw' && state.advanced) void acceptRejectedStick(png);
      },
      onError: (error) => { if (current()) showGlobal(error.message); },
    });
    rejectedBridge = nextBridge;
    host.append(iframe);
    await nextBridge.ready;
    if (current()) hint.textContent = blobs.has('stickRejectedPng') ? '断られたときのポーズを保存しました。' : '描いたら「決定して画像をコピー」を押してください。';
  } catch {
    if (!current()) return;
    fallback.hidden = false;
    hint.textContent = 'エディタを読み込めなかったため、棒人間のPNGファイルを選んでください。';
  }
}
async function acceptRejectedStick(png) {
  const suitorId = state.suitorId;
  const saved = await setBlob('stickRejectedPng', png);
  if (state.suitorId !== suitorId) return;
  $('#stick-rejected-hint').textContent = saved ? '断られたときのポーズを保存しました。' : '絵を一時保持しました。ページを閉じると消えます。';
  renderDrawMode();
}
async function chooseRejectedStickFile(file) {
  const suitorId = state.suitorId;
  const result = await validateImageFile(file, {maxBytes: MAX_IMAGE_BYTES});
  if (currentStep !== 'draw' || !state.advanced || suitorId !== state.suitorId) return;
  if (!result.ok || result.mime !== 'image/png') {
    showGlobal(result.ok ? '棒人間はPNG画像を選んでください。' : result.message);
    return;
  }
  await acceptRejectedStick(new Blob([file], {type: 'image/png'}));
}
function renderDrawNext() {
  const kimeReady = bridgeAvailable || blobs.has('stickPng');
  const needsRejected = state.advanced && !blobs.has('stickRejectedPng');
  const ready = kimeReady && !needsRejected;
  $('#stick-export').disabled = advancingStick || !ready;
  $('#stick-file-selected').hidden = !state.stickFromFile || !blobs.has('stickPng');
  $('#draw-next-hint').textContent = advancingStick ? '棒人間を確認しています。'
    : needsRejected ? '断られたときのポーズの棒人間を描いて決定すると進めます。'
    : ready ? '使うポーズができたら「次へ」を押します。'
      : drawLoading ? '棒人間エディタを読み込んでいます。' : '棒人間のPNGを選ぶと進めます。';
}
async function enterDraw() {
  const suitor = selectedSuitor();
  if (suitor) $('#draw-source').src = assetUrl(suitor.sourceImage);
  renderStickPreview();
  renderDrawMode();
  const suitorId = state.suitorId;
  if (state.skipFrom === 3 || (suitorId === kimeEditorSuitor && drawProbeStarted)) return;
  // Each illustrator keeps their own editable stick figure in the embedded editor.
  const revision = suitorRevision;
  const storageWs = kimeEditorWs(suitorId);
  try {
    if (!localStorage.getItem(STICK_FIGURE_STORAGE_KEY + ':migrated')) {
      const prior = localStorage.getItem(STICK_FIGURE_STORAGE_KEY);
      if (prior) localStorage.setItem('stick-figure-draw:' + storageWs + ':state', prior);
      localStorage.setItem(STICK_FIGURE_STORAGE_KEY + ':migrated', '1');
    }
  } catch {}
  kimeEditorSuitor = suitorId;
  bridge?.dispose();
  bridge = null;
  bridgeAvailable = false;
  drawLoading = true;
  $('#stick-editor-host').replaceChildren();
  drawProbeStarted = true;
  const editorUrl = stickEditorUrl(KIME_STICK_FILENAME);
  let available = false;
  try {
    available = (await fetch(editorUrl, {method: 'HEAD', cache: 'no-cache'})).ok;
  } catch {
    available = false;
  }
  if (revision !== suitorRevision || kimeEditorSuitor !== suitorId || state.suitorId !== suitorId) return;
  if (!available) {
    drawLoading = false;
    $('#stick-editor-fallback').hidden = false;
    renderDrawNext();
    return;
  }
  const iframe = document.createElement('iframe');
  iframe.title = '棒人間エディタ';
  iframe.dataset.testid = 'stick-figure-frame';
  iframe.allow = 'clipboard-write';
  iframe.src = buildEmbedUrl(editorUrl, {parentOrigin: location.origin, slots: 1, ws: storageWs});
  $('#stick-editor-host').replaceChildren(iframe);
  iframe.addEventListener('load', () => fitFrameToContent(iframe));
  bridge = new StickFigureBridge(iframe, {
    onConfirm: ({png}) => {
      if (currentStep === 'draw' && state.suitorId === suitorId) {
        void acceptStick(png);
      }
    },
    onError: (error) => showGlobal(error.message),
  });
  const currentBridge = bridge;
  bridge.ready.then(() => {
    if (bridge !== currentBridge) return;
    bridgeAvailable = true;
    drawLoading = false;
    renderDrawNext();
  }, (error) => {
    if (bridge !== currentBridge) return;
    drawLoading = false;
    $('#stick-editor-fallback').hidden = false;
    renderDrawNext();
    showGlobal(error.message);
  });
}
async function exportStick() {
  if (advancingStick || (!bridgeAvailable && !blobs.has('stickPng')) || (state.advanced && !blobs.has('stickRejectedPng'))) return;
  const suitorId = state.suitorId;
  const revision = suitorRevision;
  advancingStick = true;
  renderDrawNext();
  try {
    if (bridgeAvailable && bridge && !state.stickFromFile) {
      const result = await bridge.exportPng(1);
      if (revision !== suitorRevision || currentStep !== 'draw' || suitorId !== state.suitorId) return;
      await acceptStick(result.png);
    }
    if (revision === suitorRevision && currentStep === 'draw' && suitorId === state.suitorId && blobs.has('stickPng')) location.hash = '#/copilot';
  } catch (error) {
    if (revision !== suitorRevision) return;
    $('#stick-editor-fallback').hidden = false;
    showGlobal(error.message);
  } finally {
    advancingStick = false;
    renderDrawNext();
  }
}
async function acceptStick(png, {fromFile = false} = {}) {
  showGlobal('');
  updateState({stickFromFile: fromFile});
  const imageSaved = await setBlob('stickPng', png);
  const stateSaved = await persistNow();
  renderStickPreview();
  $('#stick-preview').dataset.accepted = 'true';
  renderDrawNext();
  stickStorageWarning = imageSaved === false || stateSaved === false;
}
function renderStickPreview() {
  const preview = $('#stick-preview');
  const url = blobUrl('stickPng');
  preview.hidden = !url;
  if (url) preview.src = url;
}
async function chooseStickFile(file) {
  const suitorId = state.suitorId;
  const result = await validateImageFile(file, {maxBytes: MAX_IMAGE_BYTES});
  if (currentStep !== 'draw' || suitorId !== state.suitorId) return;
  if (!result.ok || result.mime !== 'image/png') {
    showGlobal(result.ok ? '棒人間はPNG画像を選んでください。' : result.message);
    return;
  }
  await acceptStick(new Blob([file], {type: 'image/png'}), {fromFile: true});
}

// ---- 選択式の画像生成 ----
let openAiEndpoint = '';
let brokerJob = null;
let brokerPreview = null;
let brokerPreviewUrl = '';
function clearBrokerPreview() {
  brokerJob?.abort();
  if (brokerPreviewUrl) URL.revokeObjectURL(brokerPreviewUrl);
  brokerPreview = null;
  brokerPreviewUrl = '';
  $('#openai-preview')?.removeAttribute('src');
  $('#openai-preview-wrap').hidden = true;
  $('#openai-accept').hidden = true;
  $('#openai-kime-status').textContent = '';
}
function renderImageProvider() {
  const on = Boolean(openAiEndpoint) && $('#image-provider').value === 'openai';
  $('#image-provider-choice').hidden = !openAiEndpoint;
  $('#image-no-broker-note').hidden = Boolean(openAiEndpoint);
  $('#openai-kime-panel').hidden = !on;
  $('#copilot-panel').hidden = on;
  const rejectedPanel = $('#openai-rejected-panel');
  rejectedPanel.hidden = !openAiEndpoint || !rejectedPanel.closest('#step-copilot') ||
    activeImageCourse() !== 'advanced';
}
async function readImageBrokerConfig() {
  // An opt-in link controls visibility, not access to the broker.
  if (new URLSearchParams(location.search).get('openai') !== '1') return;
  try {
    const r = await fetch(new URL('image-broker.json', location.href), {cache:'no-cache'});
    if (r.ok) openAiEndpoint = brokerEndpoint((await r.json()).endpoint);
  } catch {
    // Fallback remains Copilot and the preset art without the broker.
  }
  renderImageProvider();
}
function referenceArtUrl(suitor, pose) {
  return assetUrl(pose === 'rejected' ? suitor.rejectedImage : suitor.standImage);
}
async function requestBrokerArt(pose) {
  const suitor = selectedSuitor();
  if (!suitor || !openAiEndpoint || brokerJob) return;
  if (pose === 'rejected' && (currentStep !== 'copilot' || !state.advanced || activeImageCourse() !== 'advanced')) return;
  const kime = pose === 'kime';
  const button = $(kime ? '#openai-kime' : '#openai-rejected');
  const codeBox = $(kime ? '#openai-code' : '#openai-rejected-code');
  const status = $(kime ? '#openai-kime-status' : '#openai-rejected-status');
  const code = codeBox.value.trim();
  if (!/^ws40_[A-Za-z0-9_-]{32}$/u.test(code)) { status.textContent = '先生から受け取った利用コードを入力してください。'; return; }
  if (kime) clearBrokerPreview();
  const currentStick = blobs.get('stickPng');
  const controller = new AbortController();
  brokerJob = controller;
  button.disabled = true;
  status.textContent = '画像を作っています。待つ間はTeachable Machineを進められます。';
  try {
    const original = await rasterize(referenceArtUrl(suitor, pose)).catch(() => {
      throw new Error('元の絵を読み込めませんでした。少し待ってからやり直してください。');
    });
    const reference = await pngInput(original);
    const stick = kime ? await pngInput(currentStick) : undefined;
    if (controller.signal.aborted || selectedSuitor()?.id !== suitor.id) return;
    const image = await generateWorkshopImage({endpoint:openAiEndpoint, code, pose, details:kime ? $('#openai-details').value.trim() : '',
      reference, stick, signal:AbortSignal.any([controller.signal, AbortSignal.timeout(110000)])});
    if (controller.signal.aborted || selectedSuitor()?.id !== suitor.id) return;
    if (kime) {
      if (blobs.get('stickPng') !== currentStick) { status.textContent = '棒人間が変わったため、この結果は取り込みません。'; return; }
      brokerPreview = {image, suitorId:suitor.id, stick:currentStick};
      brokerPreviewUrl = URL.createObjectURL(image);
      $('#openai-preview').src = brokerPreviewUrl;
      $('#openai-preview-wrap').hidden = false;
      $('#openai-accept').hidden = false;
      status.textContent = '画像ができました。確認してから「この絵を取り込む」を押してください。';
    } else if (currentStep === 'copilot' ? state.advanced : useTwoImages()) {
      const imported = await importRejected(image);
      if (controller.signal.aborted) return;
      status.textContent = imported ? '断られたときのポーズの絵を取り込みました。' : '結果を取り込めませんでした。' + imageAlternatives;
    }
  } catch (error) {
    if (controller.signal.aborted) return;
    status.textContent = error.name === 'TimeoutError' ? '待ち時間を超えました。自動では再送しません。' + imageAlternatives
      : error instanceof TypeError ? '中継サーバーに接続できません。' + imageAlternatives
      : error.message || '画像を作れませんでした。' + imageAlternatives;
  } finally {
    if (brokerJob === controller) brokerJob = null;
    button.disabled = false;
  }
}

// ---- Copilot ----
const courseNames = ['basic', 'advanced', 'fallback'];
const activeImageCourse = () => state.skipFrom && state.skipFrom <= 4 ? 'fallback' : drawingCourse(state);
function renderCourseTabs(prefix, mode) {
  for (const name of courseNames) {
    const tab = $('#' + prefix + '-mode-' + name);
    const selected = name === mode;
    tab.disabled = name !== 'fallback' && name !== drawingCourse(state);
    tab.setAttribute('aria-disabled', String(tab.disabled));
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (prefix !== 'import') document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
  }
}
function renderImageCourse() {
  const mode = activeImageCourse();
  renderCourseTabs('image', mode);
  const advanced = mode === 'advanced';
  const fallback = mode === 'fallback';
  const workspace = $('#image-generation-workspace');
  // All authoring controls belong to the active panel; move the same nodes
  // instead of recreating them so file inputs, previews and listeners survive.
  if (!fallback && workspace.parentElement.id !== 'image-panel-' + mode) {
    $('#image-panel-' + mode).append(workspace);
  }
  workspace.hidden = fallback;
  $('#generate-next').disabled = !fallback && !checkStepRequirements('copilot', state, stepRequirementAssets()).ok;
  $('#openai-accept').disabled = fallback;
  $('#image-kime-heading').textContent = advanced ? '1枚目：決めポーズ（kime）' : '決めポーズ（kime）';
  $('#image-rejected').hidden = !advanced;
  renderImageProvider();
  if (!advanced) return;
  const suitor = selectedSuitor();
  const stick = blobUrl('stickRejectedPng');
  $('#image-rejected-missing').hidden = Boolean(stick);
  $('#image-rejected-materials').hidden = !stick || !suitor;
  if (!suitor || !stick) return;
  $('#copilot-rejected-source').src = referenceArtUrl(suitor, 'rejected');
  $('#copilot-rejected-stick').src = stick;
  renderPrompt('rejected');
}
function enterCopilot() {
  if (stickStorageWarning) showGlobal('このPCに棒人間を保存できませんでした。ページを閉じると入力が消えます。');
  const suitor = selectedSuitor();
  if (suitor) $('#copilot-source').src = referenceArtUrl(suitor, 'kime');
  $('#copilot-stick').src = blobUrl('stickPng');
  $('#openai-details').value = state.openAiDetails;
  $('#description').value = state.description;
  $('#rejected-description').value = state.rejectedDescription;
  renderImageCourse();
  renderPrompt();
}
function renderPrompt(pose = 'kime') {
  const suitor = selectedSuitor();
  if (!suitor) return;
  const rejected = pose === 'rejected';
  const key = rejected ? 'rejectedDescription' : 'description';
  const description = $(rejected ? '#rejected-description' : '#description').value;
  if (description !== state[key]) {
    updateState({[key]: description});
    void persistNow();
  }
  const preview = $(rejected ? '#copilot-rejected-prompt' : '#copilot-prompt');
  const prompt = buildCopilotPrompt({suitor, description, pose});
  const details = formatCopilotDetails(description);
  if (!details) {
    preview.textContent = prompt;
    return;
  }
  const start = prompt.indexOf(details);
  const mark = document.createElement('mark');
  mark.textContent = details;
  preview.replaceChildren(prompt.slice(0, start), mark, prompt.slice(start + details.length));
}
async function imageFor(kind) {
  if (kind === 'stick') return blobs.get('stickPng');
  if (kind === 'rejected-stick') return blobs.get('stickRejectedPng');
  const suitor = selectedSuitor();
  return suitor ? rasterize(referenceArtUrl(suitor, kind === 'rejected-source' ? 'rejected' : 'kime')) : undefined;
}
async function saveImage(kind) {
  try {
    const name = kind === 'rejected-stick' ? REJECTED_STICK_FILENAME : kind === 'stick' ? KIME_STICK_FILENAME :
      kind === 'rejected-source' ? `motono-e-${state.suitorId}-rejected.png` : `motono-e-${state.suitorId}.png`;
    const blob = await imageFor(kind);
    if (blob) download(blob, name);
  } catch {
    showGlobal('画像を保存できませんでした。画像を右クリックして保存してください。');
  }
}
async function copyImage(kind) {
  try {
    await navigator.clipboard.write([new ClipboardItem({'image/png': imageFor(kind)})]);
    showGlobal('画像をコピーしました。Copilotの入力欄に貼り付けられます。');
  } catch {
    showGlobal('このブラウザでは画像をコピーできません。絵の右上の「ダウンロード」で保存し、Copilotの入力欄の「＋」からアップロードしてください。');
  }
}
async function copyPrompt(pose = 'kime') {
  renderPrompt(pose);
  try {
    const selector = pose === 'rejected' ? '#copilot-rejected-prompt' : '#copilot-prompt';
    await navigator.clipboard.writeText($(selector).textContent);
    showGlobal('依頼文をコピーしました。');
  } catch {
    showGlobal('コピーできませんでした。依頼文を選んでコピーしてください。');
  }
}

// ---- 取り込み・調整 ----
/** @type {ImageBitmap | null} */
let sourceBitmap = null;
let keyedCanvas = null;
let keyedFor = '';
const useOriginalArt = () => selectedImportMode(state) === 'fallback';
const useTwoImages = () => selectedImportMode(state) === 'advanced';
function hasPreparedKime() { return useOriginalArt(); }
async function enterImport() {
  renderImportControls();
  if (useOriginalArt()) return;
  syncAdjustInputs();
  const blob = blobs.get('generatedImage');
  if (blob && !sourceBitmap) await loadGenerated(blob, false);
  renderImportControls();
  renderKimePreview();
}
function renderImportControls() {
  const mode = selectedImportMode(state);
  const prepared = mode === 'fallback';
  renderCourseTabs('import', mode);
  $('#import-mode-panel').setAttribute('aria-labelledby', 'import-mode-' + mode);
  $('#import-fallback-panel').hidden = !prepared;
  $('#import-editing').hidden = prepared;
  const suitor = selectedSuitor();
  $('#import-person').hidden = !suitor || prepared;
  if (suitor) {
    $('#import-person-name').textContent = suitor.displayName;
    $('#import-stand').src = assetUrl(suitor.standImage);
  }
  $('#prepared-import-next').hidden = !prepared;
  $('#import-next').hidden = prepared;
  const first = blobs.has('kimePng');
  const second = useTwoImages() && blobs.has('rejectedPng');
  const needsSecond = useTwoImages() && !second;
  const registered = Number(first) + Number(second);
  $('#import-registration-count').textContent = `${registered} / ${useTwoImages() ? 2 : 1} 枚を登録済み`;
  const ready = Boolean(sourceBitmap) && !prepared;
  $('#adjust-panel').hidden = !ready;
  $('#kime-confirm').disabled = !ready || first;
  $('#save-kime').disabled = !ready;
  $('#import-next').disabled = prepared || !first || needsSecond;
  $('#import-action-guide').textContent = first ? '決めポーズの絵を登録しました。'
    : '位置と大きさを確認し、「決めポーズの絵を登録」を押します。';
  $('#import-next-hint').textContent = !first
    ? (ready ? '「決めポーズの絵を登録」を押してください。' : '決めポーズの絵を1枚選んでください。')
    : needsSecond ? '2枚目の「断られたときのポーズの絵」を取り込んでください。'
      : '必要な絵を登録しました。「次へ」を押してください。';
  renderAdvanced();
}
function showImportError(message) {
  const element = $('#import-error');
  element.textContent = message;
  element.hidden = !message;
}
async function importFile(file) {
  const revision = suitorRevision;
  showImportError('');
  const result = await validateImageFile(file, {maxBytes: MAX_IMAGE_BYTES});
  if (revision !== suitorRevision) return;
  if (!result.ok) {
    showImportError(result.message);
    return;
  }
  const blob = new Blob([file], {type: result.mime});
  $('#import-next').disabled = $('#kime-confirm').disabled = true;
  if (await loadGenerated(blob, true)) {
    if (revision !== suitorRevision) return;
    await Promise.all([setBlob('generatedImage', blob), setBlob('kimePng', null)]);
    if (revision !== suitorRevision) return;
    invalidateBuild();
    updateState({adjust: {...DEFAULT_ADJUST, pivotX: KIME_CANVAS_SIZE / 2, pivotY: KIME_CANVAS_SIZE / 2}});
    syncAdjustInputs();
    renderImportControls();
    renderKimePreview();
    return true;
  }
  renderImportControls();
  return false;
}
async function loadGenerated(blob, reportErrors) {
  const revision = suitorRevision;
  try {
    const bitmap = await createImageBitmap(blob);
    if (revision !== suitorRevision) {
      bitmap.close();
      return false;
    }
    sourceBitmap?.close();
    sourceBitmap = bitmap;
    keyedFor = '';
    $('#adjust-panel').dataset.sourceType = blob.type;
    return true;
  } catch {
    if (revision === suitorRevision && reportErrors) showImportError('画像を読み込めませんでした。ファイルが壊れている可能性があります。保存し直してから選んでください。');
    return false;
  }
}
function syncAdjustInputs() {
  for (const input of $$('[data-adjust]')) {
    const value = state.adjust[input.dataset.adjust];
    if (input.type === 'checkbox') input.checked = Boolean(value); else input.value = String(value);
  }
}
function keyedSource() {
  if (!sourceBitmap) return null;
  if (!state.adjust.chromaKey) return sourceBitmap;
  const key = `${state.adjust.tolerance}`;
  if (keyedCanvas && keyedFor === key) return keyedCanvas;
  keyedCanvas = document.createElement('canvas');
  keyedCanvas.width = sourceBitmap.width;
  keyedCanvas.height = sourceBitmap.height;
  const context = keyedCanvas.getContext('2d', {willReadFrequently: true});
  context.drawImage(sourceBitmap, 0, 0);
  const pixels = context.getImageData(0, 0, keyedCanvas.width, keyedCanvas.height);
  applyChromaKey(pixels.data, {tolerance: state.adjust.tolerance});
  context.putImageData(pixels, 0, 0);
  keyedFor = key;
  return keyedCanvas;
}
function renderKimePreview() {
  const canvas = $('#kime-preview');
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, canvas.width, canvas.height);
  const source = keyedSource();
  if (!source) return;
  const layout = computeImageLayout({imageWidth: source.width, imageHeight: source.height, canvasSize: KIME_CANVAS_SIZE, adjust: state.adjust});
  const {dx, dy, dw, dh} = layout.preview;
  context.drawImage(source, dx, dy, dw, dh);
  context.strokeStyle = '#d0021b';
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(state.adjust.pivotX - 12, state.adjust.pivotY);
  context.lineTo(state.adjust.pivotX + 12, state.adjust.pivotY);
  context.moveTo(state.adjust.pivotX, state.adjust.pivotY - 12);
  context.lineTo(state.adjust.pivotX, state.adjust.pivotY + 12);
  context.stroke();
}
function onAdjust(event) {
  const input = event.target;
  const key = input.dataset.adjust;
  const value = input.type === 'checkbox' ? input.checked : Number(input.value);
  changeAdjustment({...state.adjust, [key]: value});
}
function changeAdjustment(adjust) {
  if (Object.keys(adjust).every((key) => adjust[key] === state.adjust[key])) return;
  if (blobs.has('kimePng')) {
    void setBlob('kimePng', null);
    invalidateBuild();
    renderImportControls();
    showGlobal('配置を変更しました。「決めポーズの絵を登録」を押し直してください。');
  }
  updateState({adjust});
  renderKimePreview();
}
async function exportKime() {
  const source = keyedSource();
  if (!source) return;
  const adjust = state.adjust;
  const layout = computeImageLayout({imageWidth: source.width, imageHeight: source.height, canvasSize: KIME_CANVAS_SIZE, adjust});
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = exportSize;
  const {dx, dy, dw, dh} = layout.export;
  // Preserve the 480-unit adjustment coordinates across saved sessions.
  const context = canvas.getContext('2d');
  context.scale(exportSize / KIME_CANVAS_SIZE, exportSize / KIME_CANVAS_SIZE);
  context.drawImage(source, dx, dy, dw, dh);
  const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (adjust !== state.adjust) return;
  if (!png) {
    showImportError('絵を書き出せませんでした。もう一度押してください。');
    return;
  }
  return png;
}
async function confirmKime() {
  const button = $('#kime-confirm');
  const adjust = state.adjust;
  const source = sourceBitmap;
  const mode = selectedImportMode(state);
  const suitorId = state.suitorId;
  const current = () => currentStep === 'import' && mode === selectedImportMode(state) && suitorId === state.suitorId && adjust === state.adjust && source === sourceBitmap;
  button.disabled = true;
  try {
    if (source) {
      const png = await exportKime();
      if (!png || !current()) return;
      await setBlob('kimePng', png);
      if (!current()) return;
      invalidateBuild();
    }
    await persistNow();
  } finally {
    if (currentStep === 'import') renderImportControls();
  }
}

// ---- 発展：断られたときのポーズの絵 ----
let rejectedRequest = 0;
function rosterMessage(message) {
  $('#build-roster-status').textContent = message;
}
async function persistRoster() {
  try {
    await store.set('roster', [...roster.values()]);
    return true;
  } catch {
    rosterMessage('端末に保存できませんでした。このページを閉じる前にSB3を保存してください。');
    return false;
  }
}
function renderRoster() {
  const list = $('#advanced-roster');
  list.replaceChildren();
  for (const person of roster.values()) {
    const suitor = suitors.find(item => item.id === person.suitorId);
    if (!suitor) continue;
    const li = document.createElement('li');
    li.textContent = suitor.displayName + ((person.modelZip || person.modelUrl) ? (person.rejectedPng ? '（3ポーズ） ' : '（2ポーズ） ') : '（クリックで進める） ');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '登録を外す';
    remove.setAttribute('aria-label', suitor.displayName + 'の登録を外す');
    remove.addEventListener('click', async () => {
      if (!confirm(suitor.displayName + 'の登録を外しますか？')) return;
      roster.delete(suitor.id);
      invalidateBuild();
      renderRoster();
      renderBuildSummary();
      if (await persistRoster()) rosterMessage(suitor.id === state.suitorId
        ? '登録を外しました。今選んでいる求婚者は本編に入ります。'
        : '登録を外しました。');
    });
    li.append(remove);
    list.append(li);
  }
}
async function registerSuitor() {
  const check = checkStepRequirements('build', state, {kimePng: blobs.has('kimePng'), rejectedPng: blobs.has('rejectedPng')});
  if (!check.ok) {
    rosterMessage(check.message);
    return;
  }
  const suitor = selectedSuitor();
  if (!suitor) return false;
  const revision = state.inputsRevision;
  const fallback = useOriginalArt();
  let kimePng = blobs.get('kimePng');
  if (fallback) {
    try {
      kimePng = (state.skipImageGeneration ? null : blobs.get('preparedKimePng')) ?? await rasterize(assetUrl(suitor.sourceImage), exportSize, true);
    } catch {
      showGlobal('元の絵を読み込めませんでした。少し待ってからやり直してください。');
      return false;
    }
  }
  if (suitor.id !== state.suitorId || revision !== state.inputsRevision) return false;
  const person = {
    suitorId: state.suitorId, kimePng, ...(useTwoImages() ? {rejectedPng: blobs.get('rejectedPng')} : {}),
    stickPng: blobs.get('stickPng'), stickRejectedPng: blobs.get('stickRejectedPng'),
    modelZip: hasPlaybackModel(state) && !state.modelSkipped ? state.modelZip : null,
    modelUrl: hasPlaybackModel(state) && !state.modelSkipped ? state.modelVerifiedUrl : '',
  };
  roster.set(person.suitorId, person);
  invalidateBuild();
  renderRoster();
  const savedRevision = state.inputsRevision;
  if (await persistRoster()) {
    if (state.suitorId === person.suitorId && state.inputsRevision === savedRevision) {
      updateState({rosterSavedRevision: savedRevision});
      await persistNow();
    }
    rosterMessage(`${roster.size}人を登録しました（最大8人）。`);
    return true;
  }
  // Keep the registration usable in this tab even when persistent storage is unavailable.
  return true;
}
function renderAdvanced() {
  $('#advanced-options').hidden = !useTwoImages();
  $('#advanced-inputs').hidden = !useTwoImages();
  if (!useTwoImages()) return;
  renderRoster();
  const preview = blobUrl('rejectedPng');
  if (preview) $('#rejected-preview').src = preview;
  else $('#rejected-preview').removeAttribute('src');
  $('#rejected-preview-wrap').hidden = !preview;
  $('#rejected-remove').hidden = !preview;
}
async function importRejected(file) {
  const revision = ++rejectedRequest, suitorId = state.suitorId;
  const current = () => (currentStep === 'copilot' ? state.advanced : useTwoImages()) && revision === rejectedRequest && state.suitorId === suitorId;
  const status = $('#rejected-status');
  status.textContent = '絵を読み込んでいます…';
  let bitmap;
  try {
    const checked = await validateImageFile(file, {maxBytes: MAX_IMAGE_BYTES});
    if (!checked.ok) throw new Error(checked.message);
    bitmap = await createImageBitmap(new Blob([file], {type: checked.mime}));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = exportSize;
    const context = canvas.getContext('2d');
    const layout = computeImageLayout({imageWidth: bitmap.width, imageHeight: bitmap.height, canvasSize: KIME_CANVAS_SIZE, adjust: DEFAULT_ADJUST});
    const {dx, dy, dw, dh} = layout.export;
    context.scale(exportSize / KIME_CANVAS_SIZE, exportSize / KIME_CANVAS_SIZE);
    context.drawImage(bitmap, dx, dy, dw, dh);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw new Error('画像をPNGに変換できませんでした。');
    if (!current()) return;
    await setBlob('rejectedPng', png);
    if (!current()) return;
    invalidateBuild();
    if (currentStep === 'import') renderImportControls();
    status.textContent = '断られたときのポーズの絵を登録しました。';
    return true;
  } catch (error) {
    if (current()) status.textContent = error.message || '画像を取り込めませんでした。';
  } finally {
    bitmap?.close();
  }
}

// ---- Teachable Machine ----
let localTrainerOpen = 0;
let localTrainerKey = '';
let disconnectLocalTrainerResize;
function setLocalTrainerStatus(text, canRetry = false) {
  const status = $('#local-pose-load-status');
  status.textContent = text;
  status.hidden = !text;
  $('#local-pose-retry').hidden = !canRetry;
}
function closeLocalPoseTrainer() {
  localTrainerOpen++;
  localTrainerKey = '';
  disconnectLocalTrainerResize?.();
  disconnectLocalTrainerResize = undefined;
  $('#local-pose-frame').replaceChildren();
  $('#local-pose-register').disabled = true;
  setLocalTrainerStatus('');
}

function fitLocalTrainerHeight(frame, trainer) {
  const {body, defaultView: view} = trainer;
  const fit = () => {
    if (!frame.isConnected || frame.contentDocument !== trainer) return;
    // The root's scrollHeight is at least the iframe viewport height, so
    // measuring it would prevent the iframe shrinking when a panel closes.
    const bounds = body.getBoundingClientRect();
    const marginEnd = parseFloat(view.getComputedStyle(body).marginBottom) || 0;
    const height = Math.ceil(bounds.top + view.scrollY + Math.max(bounds.height, body.scrollHeight) + marginEnd);
    if (height > 0 && frame.style.height !== `${height}px`) frame.style.height = `${height}px`;
  };
  fit();
  disconnectLocalTrainerResize?.();
  const resize = new view.ResizeObserver(fit);
  resize.observe(body, {box: 'border-box'});
  disconnectLocalTrainerResize = () => resize.disconnect();
}

async function openLocalPoseTrainer() {
  const revision = suitorRevision;
  const {suitorId, advanced} = state;
  const eligible = () => revision === suitorRevision && currentStep === 'train' &&
    suitorId === state.suitorId && advanced === state.advanced &&
    !(state.skipFrom && state.skipFrom <= 5);
  const key = `${revision}:${suitorId}:${advanced}`;
  if (!suitorId || !eligible() || localTrainerKey === key) return;
  closeLocalPoseTrainer();
  const generation = localTrainerOpen;
  localTrainerKey = key;
  setLocalTrainerStatus('ポーズの学習画面を読み込んでいます…');
  const current = () => generation === localTrainerOpen && eligible();
  const fail = () => {
    if (!current()) return;
    closeLocalPoseTrainer();
    setLocalTrainerStatus('ポーズの学習画面を開けませんでした。再読み込みするか、撮影せずに次へ進めます。', true);
  };
  try {
    const path = await resolvePoseTrainerPath(location.origin);
    if (!current()) return;
    const frame = document.createElement('iframe');
    frame.title = 'ポーズの学習';
    frame.allow = 'camera';
    frame.dataset.loading = '';
    frame.src = localTrainerURL(suitorId, modelClassesFor(advanced), location.origin, path);
    frame.addEventListener('load', () => {
      if (!frame.isConnected || !current()) return;
      try {
        readTrainer(frame); // Check the same-origin page and session before accessing its document.
        const trainer = frame.contentDocument;
        // The trainer's theme preference may be shared by its standalone page.
        // Override this iframe only; do not change localStorage.
        trainer.documentElement.dataset.theme = 'light';
        // This workshop opens the matching suitor/course session itself; the
        // standalone tool's cross-session browser is not a workshop step.
        for (const id of ['themeBtn', 'savedBtn']) {
          const button = trainer.getElementById(id);
          if (button) {
            button.hidden = true;
            button.disabled = true;
            button.style.display = 'none';
          }
        }
        fitLocalTrainerHeight(frame, trainer);
        delete frame.dataset.loading;
        $('#local-pose-register').disabled = false;
        setLocalTrainerStatus('');
      } catch {
        fail();
      }
    });
    $('#local-pose-frame').replaceChildren(frame);
  } catch {
    fail();
  }
}

function readTrainer(frame) {
  if (!frame?.isConnected) throw new Error('この求婚者の学習画面を開き直してください。');
  const expected = localTrainerURL(state.suitorId, modelClassesFor(state.advanced), location.origin, new URL(frame.src).pathname);
  if (frame.contentWindow.location.href !== expected)
    throw new Error('この求婚者の学習画面を開き直してください。');
  const api = frame.contentWindow.poseModelStore;
  if (!api || typeof api.save !== 'function' || typeof api.exportSessions !== 'function')
    throw new Error('学習画面がまだ開いていません。');
  return {api, session: new URL(expected).searchParams.get('session')};
}

async function registerLocalPoseModel(getModel) {
  const revision = suitorRevision;
  const {suitorId, advanced} = state;
  const status = $('#local-pose-status');
  const generation = ++localModelRegistration;
  const current = () => revision === suitorRevision && suitorId === state.suitorId &&
    advanced === state.advanced && currentStep === 'train' && !(state.skipFrom && state.skipFrom <= 5) && generation === localModelRegistration;
  if (!suitorId || (state.skipFrom && state.skipFrom <= 5)) return;
  try {
    const labels = modelClassesFor(advanced);
    const modelZip = await getModel(labels, current);
    if (!current()) return;
    verifyController?.abort();
    updateState({modelZip, modelUrl: '', modelVerifiedUrl: '', modelLabels: labels,
      modelTrainingMode: advanced ? 'advanced' : 'basic', modelSkipped: state.playbackChoice === 'click'});
    invalidateBuild();
    closeLocalPoseTrainer(); // Removing the old frame releases its camera stream.
    $('#model-url').value = '';
    status.textContent = selectedSuitor().displayName + 'のモデルを登録しました。';
    await persistNow();
    if (current()) void openLocalPoseTrainer();
  } catch {
    if (current()) status.textContent = 'モデルを登録できませんでした。このコースで学習してからもう一度お試しください。';
  }
}
let localModelRegistration = 0;
function enterTrain() {
  const skipped = Boolean(state.skipFrom && state.skipFrom <= 5);
  renderCourseTabs('train', skipped ? 'fallback' : drawingCourse(state));
  $('#tm-early-steps').hidden = skipped;
  $('#local-pose-trainer').hidden = skipped;
  if (skipped) closeLocalPoseTrainer();
  else void openLocalPoseTrainer();
  $('#local-pose-status').textContent = state.modelZip && hasModelForMode(state) ? selectedSuitor().displayName + 'のモデルを登録済みです。' : '';
  $('#train-basic-count').hidden = state.advanced;
  $('#train-advanced-count').hidden = !state.advanced;
  $('#train-rejected-class').hidden = !state.advanced;
  for (const [id, key, active] of [
    ['kime', 'stickPng', true],
    ['rejected', 'stickRejectedPng', state.advanced],
  ]) {
    const image = $(`#train-${id}-pose`);
    const url = active ? blobUrl(key) : '';
    image.hidden = !url;
    if (url) image.src = url; else image.removeAttribute('src');
    $(`#train-${id}-missing`).hidden = Boolean(url) || !active;
  }
  $('#model-url').value = state.modelUrl;
  if (verifyController && !verifyController.signal.aborted && $('#model-status').dataset.ok === 'pending') return;
  $('#model-verify').disabled = false;
  if (hasModelForMode(state)) setModelStatus(`モデルを確認できました。使う欄の順番：${orderedClassGuide(state.advanced)}。`, true);
  else if (state.modelSkipped) setModelStatus('クリックで進める設定です。ポーズを使う場合は、ここでモデルのURLを確認し、⑦で「自分のポーズで進める」を選びます。', true);
  else if (state.modelVerifiedUrl) setModelStatus('このコースでポーズを使う場合は、モデルのURLを確認してください。', false);
  else setModelStatus('', true);
}
function enterTm() {
  stopAllMedia();
  $('#model-recognize').checked = hasPlaybackModel(state) &&
    (state.playbackChoice === 'pose' || Boolean(!state.playbackChoice && !state.modelSkipped));
  $('#model-skip').checked = useOriginalArt() || state.playbackChoice === 'click' || (!state.playbackChoice && state.modelSkipped);
  renderTmChoice();
}
function renderTmChoice() {
  const original = useOriginalArt();
  const hasArt = blobs.has('kimePng') && (!useTwoImages() || blobs.has('rejectedPng'));
  const canRecognize = !original && hasArt && hasPlaybackModel(state);
  const recognizeInput = $('#model-recognize');
  recognizeInput.disabled = !canRecognize;
  if (!canRecognize) recognizeInput.checked = false;
  const recognize = canRecognize && recognizeInput.checked;
  const click = original || $('#model-skip').checked;
  $('#tm-choices').hidden = original;
  $('#tm-recognize-description').textContent = !hasArt ? '⑥で絵を登録すると使えます。'
    : !canRecognize ? '⑤でモデルのURLを確認すると使えます。'
      : 'カメラの前で、⑤で学習させたポーズをとります。';
  $('#tm-fallback-note').hidden = !original;
  $('#tm-fallback-note').textContent =
    '「やめる」を選んだので、元の絵とクリックで進めます。変更するときは「やめる」を選んだステップに戻ってください。';
  $('#tm-learn').hidden = original || click || canRecognize || !hasArt;
  const hint = original ? ''
    : !blobs.has('kimePng') ? '⑥で使う絵を選び、登録してください。'
    : useTwoImages() && !blobs.has('rejectedPng') ? '⑥で断られたときのポーズの絵も登録してください。'
    : !recognize && !click ? (canRecognize ? '進め方をどちらか選んでください。' : '撮影を省いた場合は「クリックで進める」を選んでください。') : '';
  $('#tm-next-hint').textContent = hint;
  $('#tm-next-hint').hidden = !hint;
  $('#tm-continue').disabled = $('#tm-add-suitor').disabled = Boolean(hint);
}
let finishingSuitor = false;
async function continueToBuild(next = 'build') {
  if ($('#tm-continue').disabled || finishingSuitor) return;
  const revision = suitorRevision;
  finishingSuitor = true;
  try {
    if (!useOriginalArt()) {
      const modelSkipped = $('#model-skip').checked;
      if (modelSkipped !== state.modelSkipped) invalidateBuild();
      updateState({modelSkipped});
      await persistNow();
    }
    if (revision !== suitorRevision || currentStep !== 'tm' || $('#tm-continue').disabled) return;
    updateState({playbackChoice: !useOriginalArt() && $('#model-recognize').checked ? 'pose' : 'click'});
    // Preserve the choice separately; only eligible artwork and a verified URL enter the roster.
    if (await registerSuitor() && revision === suitorRevision && currentStep === 'tm') location.hash = '#/' + next;
  } finally {
    finishingSuitor = false;
  }
}
/**
 * @param {boolean|'pending'} ok
 * @param {string} [code] ModelUrlError.code（E2Eで照合する）
 */
function setModelStatus(message, ok, code) {
  const element = $('#model-status');
  element.textContent = message;
  element.dataset.ok = String(ok);
  element.dataset.testid = ok === 'pending' ? 'model-url-pending' : ok ? 'model-url-ok' : 'model-url-error';
  element.dataset.code = code ?? '';
  element.className = ok ? 'ws40-message' : 'ws40-error';
}
let verifyController = null;
async function verifyModel(event) {
  event.preventDefault();
  verifyController?.abort();
  const controller = new AbortController();
  verifyController = controller;
  const raw = $('#model-url').value;
  const advanced = state.advanced;
  let baseUrl;
  try {
    baseUrl = normalizeModelUrl(raw, {allowedHosts: ALLOWED_MODEL_HOSTS});
  } catch (error) {
    updateState({modelUrl: raw, modelVerifiedUrl: '', modelLabels: []});
    setModelStatus(error.message, false, error.code);
    return;
  }
  setModelStatus('モデルを確かめています…', 'pending');
  $('#model-verify').disabled = true;
  try {
    const result = await verifyOrderedPoseModel(baseUrl, {fetch: fetch.bind(globalThis), advanced, signal: controller.signal});
    if (controller.signal.aborted) return;
    invalidateBuild();
    updateState({modelUrl: baseUrl, modelVerifiedUrl: baseUrl, modelLabels: result.labels, modelTrainingMode: advanced ? 'advanced' : 'basic', modelSkipped: state.playbackChoice === 'click'});
    $('#model-url').value = baseUrl;
    await persistNow();
    if (controller.signal.aborted) return;
    setModelStatus(`モデルを確認できました。使う欄の順番：${orderedClassGuide(advanced)}。`, true);
  } catch (error) {
    if (controller.signal.aborted) return;
    updateState({modelUrl: baseUrl, modelVerifiedUrl: '', modelLabels: []});
    setModelStatus(error.message, false, error.code ?? 'unknown');
  } finally {
    if (verifyController === controller) $('#model-verify').disabled = false;
  }
}

// ---- SB3生成・試演 ----
/** @type {{revision: number, mode: string, bytes: Uint8Array} | null} */
let sb3Cache = null;
let buildController = null;
let player = null;
let playbackController = null;
let lastAction = 'scene';
function stopPlayer() {
  playbackController?.abort();
  playbackController = null;
  player?.stop();
  player = null;
  buildController?.abort();
}
function enterBuild() {
  $('#build-roster-actions').hidden = false;
  $('#build-roster-status').textContent = '';
  renderRoster();
  renderBuildSummary();
}
function renderBuildSummary() {
  const suitor = selectedSuitor();
  const rows = [
    ['求婚者', suitor?.displayName ?? ''],
    ['決めポーズの絵', useOriginalArt() ? '元の絵' : blobs.has('kimePng') ? '取り込み済み' : '未'],
    ...(useTwoImages() ? [['断られたときのポーズの絵', blobs.has('rejectedPng') ? '取り込み済み' : '未']] : []),
    ['本編に入る求婚者', [...new Set([state.suitorId, ...roster.keys()])].map(id => suitors.find(item => item.id === id)?.displayName).filter(Boolean).join('、')],
    ['ポーズのモデル', hasPlaybackModel(state) && !state.modelSkipped ? (state.modelZip ? '作品に同梱する学習モデル' : state.modelVerifiedUrl) : 'なし（ポーズ認識はしない）'],
  ];
  $('#build-summary').replaceChildren(...rows.flatMap(([term, value]) => {
    const dt = document.createElement('dt');
    dt.textContent = term;
    const dd = document.createElement('dd');
    dd.textContent = value;
    return [dt, dd];
  }));
}
function setBuildBusy(busy) {
  for (const id of ['#play-scene', '#play-full', '#download-sb3', '#rebuild']) $(id).disabled = busy;
  $('#play-stop').hidden = !busy && !player;
}
async function ensureSb3(mode) {
  if (sb3Cache && sb3Cache.revision === state.inputsRevision && sb3Cache.mode === mode) return sb3Cache.bytes;
  buildController?.abort();
  const controller = new AbortController();
  buildController = controller;
  const started = performance.now();
  $('#build-status').textContent = mode === 'scene' ? '選んだ求婚者の場面をつくっています…' : '作品全体をつくっています…';
  const snapshot = state;
  const fallback = useOriginalArt();
  const kimePng = fallback ? ((state.skipImageGeneration ? null : blobs.get('preparedKimePng')) ?? await rasterize(assetUrl(selectedSuitor().sourceImage), exportSize, true)) : blobs.get('kimePng');
  const extras = mode === 'full' ? [...roster.values()].filter(person => person.suitorId !== snapshot.suitorId) : [];
  const [modelUrl, ...participants] = await Promise.all([
    reachableModelUrl(controller.signal),
    ...extras.map(async person => ({...person, modelUrl: await recheckModel(person.modelUrl, Boolean(person.rejectedPng), controller.signal)})),
  ]);
  if (state.inputsRevision !== snapshot.inputsRevision || controller.signal.aborted) throw new DOMException('入力が変わりました。', 'AbortError');
  const bytes = await buildWorkSb3({
    suitorId: state.suitorId,
    kimePng,
    ...(useTwoImages() ? {rejectedPng: blobs.get('rejectedPng')} : {}),
    modelUrl,
    ...(hasPlaybackModel(snapshot) && !snapshot.modelSkipped ? {modelZip: snapshot.modelZip} : {}),
    ...(participants.length ? {participants} : {}),
    mode,
    signal: controller.signal,
  });
  controller.signal.throwIfAborted();
  const seconds = ((performance.now() - started) / 1000).toFixed(1);
  sb3Cache = {revision: state.inputsRevision, mode, bytes};
  const noModel = !fallback && !state.modelSkipped && hasPlaybackModel(state) && !state.modelZip && !modelUrl
    ? 'モデルを読み込めなかったので、この求婚者のポーズ認識はしない作品にしました。'
    : '';
  const unavailable = participants.filter((person, i) => extras[i].modelUrl && !person.modelUrl).length;
  const otherModels = unavailable ? 'モデルを読み込めなかった他の求婚者はクリックで進めます。' : '';
  const retry = noModel || unavailable ? '回線が戻ったら「作品を作り直す（任意）」を開いて「作品を作り直す」を押してください。' : '';
  $('#build-status').textContent = `できました（${seconds}秒）。${noModel}${otherModels}${retry}`;
  return bytes;
}
/**
 * 作品をつくる直前に、確認済みのモデルがいまも読めるか確かめる（別の日に再開したとき、公開が消えたとき、回線が止まったとき）。
 * 読めなければ空文字（モデルなし）にして、認識しない作品をつくる。
 */
async function reachableModelUrl(signal) {
  return hasPlaybackModel(state) && !state.modelSkipped ? recheckModel(state.modelVerifiedUrl, useTwoImages(), signal) : '';
}
async function recheckModel(url, advanced, signal) {
  if (!url) return '';
  try {
    await verifyOrderedPoseModel(url, {
      fetch: fetch.bind(globalThis), advanced, signal, timeoutMs: MODEL_RECHECK_TIMEOUT_MS,
    });
    return url;
  } catch (error) {
    if (signal.aborted) throw error;
    return '';
  }
}
async function runBuildAction(action) {
  const revision = suitorRevision;
  if (action !== 'download') stopPlayer();
  lastAction = action;
  $('#build-error').hidden = true;
  setBuildBusy(true);
  try {
    if (action === 'rebuild') {
      sb3Cache = null;
      await ensureSb3('full');
    } else if (action === 'download') {
      const bytes = await ensureSb3('full');
      download(new Blob([bytes], {type: 'application/x.scratch.sb3'}), `tekona-${state.suitorId}.sb3`);
    } else {
      const mode = action === 'scene' ? 'scene' : 'full';
      const bytes = await ensureSb3(mode);
      playbackController = new AbortController();
      const playback = await playSb3({container: $('#player'), sb3: bytes, mode, signal: playbackController.signal});
      if (revision === suitorRevision) player = playback;
      else playback.stop();
    }
  } catch (error) {
    if (revision !== suitorRevision) return;
    if (error?.name === 'AbortError') {
      $('#build-status').textContent = '停止しました。';
      return;
    }
    showBuildError(error);
  } finally {
    if (revision === suitorRevision) setBuildBusy(false);
  }
}
function showBuildError(error) {
  $('#build-status').textContent = '';
  const message = error instanceof Error && error.message ? error.message : '原因の分からないエラーです。';
  $('#build-error-text').textContent = `作品をつくれませんでした：${message}`;
  const fix = $('#build-error-fix');
  // 作品をつくる仕組みがまだない・材料を読めないときは、入力を見直しても直らない。
  fix.hidden = error?.code === 'WS40-BUILDER-UNAVAILABLE';
  const modelRelated = /model|モデル/iu.test(message);
  const selectPerson = error?.code === 'WS40-ROSTER-PNG' || error?.code === 'WS40-SUITOR';
  fix.href = selectPerson ? '#/suitor' : modelRelated ? '#/train' : '#/import';
  fix.textContent = selectPerson ? '②で求婚者を選び直す' : modelRelated ? '⑤でモデルのURLを見直す' : '⑥で絵を見直す';
  $('#build-error').hidden = false;
}

// ---- 起動 ----
async function restore() {
  try {
    state = normalizeState(await store.get('state'), {canvasSize: KIME_CANVAS_SIZE});
    const saved = await store.get('roster');
    if (Array.isArray(saved)) for (const item of saved.slice(0, 8)) {
      if (!item || typeof item.suitorId !== 'string' || !/^[a-z][a-z0-9-]*$/u.test(item.suitorId) ||
          !pngBlob(item.kimePng) || (item.rejectedPng != null && !pngBlob(item.rejectedPng))) continue;
      let modelUrl = '';
      try { if (item.modelUrl) modelUrl = normalizeModelUrl(item.modelUrl, {allowedHosts: ALLOWED_MODEL_HOSTS}); } catch {}
      const extra = {};
      for (const key of ['stickPng', 'stickRejectedPng']) {
        if (item[key] instanceof Blob && item[key].type === 'image/png') extra[key] = item[key];
      }
      roster.set(item.suitorId, {suitorId: item.suitorId, kimePng: item.kimePng, rejectedPng: item.rejectedPng, modelUrl, modelZip: normalizeState({...defaultState(), modelZip: item.modelZip}).modelZip, ...extra});
    }
    for (const key of BLOB_KEYS) {
      const value = await store.get(key);
      if (value instanceof Blob) blobs.set(key, value);
    }
  } catch {
    showGlobal('保存した入力を読み込めませんでした。最初から始めます。');
  }
}
// The same file-only clipboard and drop rules apply to either pose.
function bindImageDropzone(dropzone, onFile, onError) {
  dropzone.addEventListener('paste', event => {
    event.preventDefault();
    const clipboard = event.clipboardData;
    const file = Array.from(clipboard?.files ?? []).find(entry => !entry.type || entry.type.startsWith('image/')) ??
      Array.from(clipboard?.items ?? []).find(entry => entry.kind === 'file' && entry.type.startsWith('image/'))?.getAsFile();
    if (file) void onFile(file);
    else onError('画像が貼り付けられませんでした。リンクや文字列ではなく「画像をコピー」するか、画像ファイルを使ってください。');
  });
  dropzone.addEventListener('dragover', event => {
    event.preventDefault();
    dropzone.dataset.over = 'true';
  });
  dropzone.addEventListener('dragleave', () => delete dropzone.dataset.over);
  dropzone.addEventListener('drop', event => {
    event.preventDefault();
    delete dropzone.dataset.over;
    const file = event.dataTransfer?.files?.[0];
    if (file) void onFile(file);
    else onError('画像ファイルをドロップしてください。');
  });
}

function bind() {
  $('#check-camera').addEventListener('click', checkCamera);
  $('#check-audio').addEventListener('click', checkAudio);
  $('#check-network').addEventListener('click', checkNetwork);
  bindWorkshopTransfer();
  const resetDialog = $('#reset-confirmation');
  $('#clear-data').addEventListener('click', () => {
    if (clearing) return;
    resetDialog.returnValue = '';
    resetDialog.showModal();
  });
  resetDialog.addEventListener('close', async () => {
    if (resetDialog.returnValue !== 'delete' || clearing) return;
    clearing = true;
    renderResetButton();
    clearTimeout(saveTimer);
    showGlobal('保存データを削除しています…');
    try {
      await clearTrainerSessions();
    } catch {
      clearing = false;
      renderResetButton();
      persist();
      showGlobal('ポーズ学習データの削除を確認できなかったため、教材の作業データは消していません。ポーズ学習の画面を閉じ、通信を確認してからもう一度お試しください。');
      return;
    }
    try {
      await store.clear();
      for (const key of Object.keys(localStorage)) {
        if (isWorkshopEditorKey(key) || key === STICK_FIGURE_STORAGE_KEY + ':migrated') localStorage.removeItem(key);
      }
    } catch {
      clearing = false;
      renderResetButton();
      showGlobal('保存データをすべて削除できませんでした。ポーズ学習データは削除済みです。他に開いている教材のタブを閉じて、もう一度お試しください。');
      return;
    }
    clearBrokerPreview();
    history.replaceState(null, '', '#/portal');
    location.reload();
  });
  function bindCourseTabs(tabs, select) {
    tabs.forEach(tab => {
      tab.addEventListener('click', () => select(tab));
      tab.addEventListener('keydown', event => {
        if (advancingStick) return;
        const enabled = tabs.filter(item => !item.disabled);
        const current = enabled.indexOf(tab);
        const target = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1
          : ['ArrowRight', 'ArrowDown'].includes(event.key) ? (current + 1) % enabled.length
          : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? (current + enabled.length - 1) % enabled.length : -1;
        if (target < 0) return;
        event.preventDefault();
        select(enabled[target]);
        enabled[target].focus();
      });
    });
  }
  bindCourseTabs(courseNames.map(name => $('#draw-mode-' + name)), tab => {
    void setDrawMode(tab.id.endsWith('fallback') ? null : tab.id.endsWith('advanced'));
  });
  function bindFollowingCourse(prefix, step, refresh) {
    bindCourseTabs(courseNames.map(name => $('#' + prefix + '-mode-' + name)), tab => {
      if (tab.disabled) return;
      if (tab.id.endsWith('fallback')) setCourseOptOut(step);
      else if (state.skipFrom && state.skipFrom <= step) setCourseOptOut(null);
      void refresh();
    });
  }
  bindFollowingCourse('image', 4, renderImageCourse);
  bindFollowingCourse('train', 5, enterTrain);
  bindFollowingCourse('import', 6, enterImport);
  $('#stick-rejected-file').addEventListener('change', ({target}) => {
    if (target.files[0]) void chooseRejectedStickFile(target.files[0]);
  });
  $('#stick-export').addEventListener('click', exportStick);
  $('#stick-file').addEventListener('change', (event) => event.target.files[0] && chooseStickFile(event.target.files[0]));
  for (const button of $$('[data-save]')) button.addEventListener('click', () => saveImage(button.dataset.save));
  for (const button of $$('[data-copy-image]')) button.addEventListener('click', () => copyImage(button.dataset.copyImage));
  $('#image-provider').addEventListener('change', renderImageProvider);
  $('#openai-details').addEventListener('input', event => updateState({openAiDetails: event.target.value}));
  $('#openai-kime').addEventListener('click', () => { void requestBrokerArt('kime'); });
  $('#openai-rejected').addEventListener('click', () => { void requestBrokerArt('rejected'); });
  $('#openai-accept').addEventListener('click', async () => {
    if (activeImageCourse() === 'fallback') return;
    const preview = brokerPreview;
    if (!preview || preview.suitorId !== state.suitorId || preview.stick !== blobs.get('stickPng')) return;
    const button = $('#openai-accept');
    button.disabled = true;
    try {
      const imported = await importFile(preview.image);
      if (preview !== brokerPreview) return;
      if (imported) {
        if (useOriginalArt()) setCourseOptOut(null);
        clearBrokerPreview();
        if (activeImageCourse() === 'advanced') {
          $('#openai-kime-status').textContent = '決めポーズの絵を用意しました。断られたときのポーズの絵も作ってから次へ進みます。';
        } else location.hash = '#/train';
      }
      else $('#openai-kime-status').textContent = '画像を取り込めませんでした。' + imageAlternatives;
    } finally { button.disabled = false; }
  });
  for (const selector of ['#copilot-open', '#copilot-rejected-open']) {
    $(selector).addEventListener('click', () => { window.open(COPILOT_URL, '_blank', 'noopener,noreferrer'); });
  }
  $('#copy-prompt').addEventListener('click', () => copyPrompt());
  $('#copy-rejected-prompt').addEventListener('click', () => copyPrompt('rejected'));
  for (const event of ['input', 'change', 'compositionend']) {
    $('#description').addEventListener(event, () => renderPrompt());
    $('#rejected-description').addEventListener(event, () => renderPrompt('rejected'));
  }
  bindImageDropzone($('#dropzone'), importFile, showImportError);
  bindImageDropzone($('#rejected-dropzone'), importRejected, message => {
    rejectedRequest++;
    $('#rejected-status').textContent = message;
  });
  $('#generate-next').addEventListener('click', () => {
    if (!checkStepRequirements('copilot', state, stepRequirementAssets()).ok) return;
    location.hash = '#/train';
  });
  $('#generated-file').addEventListener('change', ({target}) => {
    const file = target.files[0];
    target.value = '';
    if (file) void importFile(file);
  });
  for (const input of $$('[data-adjust]')) input.addEventListener('input', onAdjust);
  $('#adjust-reset').addEventListener('click', () => {
    changeAdjustment({...DEFAULT_ADJUST});
    syncAdjustInputs();
  });
  $('#save-kime').addEventListener('click', async () => {
    const name = `${state.suitorId}-kime-art.png`;
    const png = await exportKime();
    if (png) download(png, name);
  });
  $('#kime-confirm').addEventListener('click', confirmKime);
  $('#import-next').addEventListener('click', () => {
    if (blobs.has('kimePng') && (!useTwoImages() || blobs.has('rejectedPng'))) location.hash = '#/tm';
  });
  $('#build-register').addEventListener('click', registerSuitor);
  $('#build-add-suitor').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const revision = suitorRevision;
      if (await registerSuitor() && revision === suitorRevision && currentStep === 'build') location.hash = '#/suitor';
    } finally {
      button.disabled = false;
    }
  });
  $('#rejected-file').addEventListener('change', event => {
    const file = event.target.files[0];
    event.target.value = '';
    if (file) void importRejected(file);
  });
  $('#rejected-remove').addEventListener('click', async () => {
    rejectedRequest++;
    await setBlob('rejectedPng', null);
    invalidateBuild();
    renderImportControls();
    $('#rejected-status').textContent = '追加した絵を外しました。';
  });
  $('#local-pose-retry').addEventListener('click', openLocalPoseTrainer);
  $('#local-pose-files').addEventListener('change', event => {
    const files = Array.from(event.target.files);
    event.target.value = '';
    if (files.length) void registerLocalPoseModel(labels => packPoseModel(files, labels));
  });
  $('#local-pose-register').addEventListener('click', () => {
    const frame = $('#local-pose-trainer iframe');
    void registerLocalPoseModel(async (labels, current) => {
      const {api, session} = readTrainer(frame);
      await api.save(session);
      if (!current() || readTrainer(frame).api !== api) throw new Error('学習先が変わりました。');
      return extractTrainerModel(await api.exportSessions([session]), session, labels);
    });
  });
  $('#model-form').addEventListener('submit', verifyModel);
  for (const choice of document.querySelectorAll('[name="tm-choice"]')) {
    choice.addEventListener('change', () => {
      const modelSkipped = $('#model-skip').checked;
      if (modelSkipped !== state.modelSkipped) invalidateBuild();
      updateState({playbackChoice: modelSkipped ? 'click' : 'pose', modelSkipped});
      if ($('#model-skip').checked) {
        verifyController?.abort();
        $('#model-verify').disabled = false;
        if ($('#model-status').dataset.ok === 'pending') setModelStatus('', true);
      }
      renderTmChoice();
    });
  }
  $('#tm-continue').addEventListener('click', () => continueToBuild());
  $('#tm-add-suitor').addEventListener('click', () => continueToBuild('suitor'));
  $('#model-url').addEventListener('input', (event) => {
    verifyController?.abort();
    $('#model-verify').disabled = false;
    if (state.modelVerifiedUrl || state.modelSkipped || $('#model-status').dataset.ok === 'pending') setModelStatus('URLが変わりました。もう一度「確認」を押してください。', false, 'changed');
    updateState({modelZip: null, modelUrl: event.target.value, modelVerifiedUrl: '', modelLabels: [], modelSkipped: false});
  });
  $('#play-scene').addEventListener('click', () => runBuildAction('scene'));
  $('#play-full').addEventListener('click', () => runBuildAction('full'));
  $('#download-sb3').addEventListener('click', () => runBuildAction('download'));
  $('#rebuild').addEventListener('click', () => runBuildAction('rebuild'));
  $('#play-stop').addEventListener('click', () => {
    stopPlayer();
    $('#play-stop').hidden = true;
    $('#build-status').textContent = '停止しました。';
  });
  $('#build-retry').addEventListener('click', () => {
    sb3Cache = null;
    runBuildAction(lastAction);
  });
  for (const link of $$('[data-next]')) {
    link.addEventListener('click', (event) => {
      if (link.getAttribute('aria-disabled') === 'true') event.preventDefault();
    });
  }
  window.addEventListener('hashchange', route);
  function leave() {
    stopCameraCheck();
    stopPlayer();
    persistNow();
  }
  window.addEventListener('pagehide', leave);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && leave());
}

async function main() {
  installMediaGuards();
  // カメラ解放の検査用（#63 E09）。開いているストリームの数だけを返し、映像には触れない。
  Object.defineProperty(window, '__ws40', {value: Object.freeze({activeMediaCount})});
  bind();
  await restore();
  void readImageBrokerConfig();
  try {
    const loaded = await loadSuitors({fetch: fetch.bind(globalThis), url: SUITORS_URL, baseUrl: location.href});
    suitors = loaded.suitors;
    exportSize = loaded.exportSize;
    for (const person of suitors.filter(person => person.selectable).slice(0, 8)) {
      const draft = await store.get('draft:' + person.id);
      const normalized = normalizeState(draft?.state, {canvasSize: KIME_CANVAS_SIZE});
      if (normalized.suitorId !== person.id) continue;
      drafts.set(person.id, {state: normalized, images: Object.fromEntries(BLOB_KEYS.filter(key => draft.images?.[key] instanceof Blob).map(key => [key, draft.images[key]]))});
    }
    for (const id of roster.keys()) if (!suitors.some(person => person.id === id && person.selectable)) roster.delete(id);
    if (state.preparedKime) {
      await setBlob('preparedKimePng', blobs.get('kimePng'));
      await setBlob('kimePng', null);
      updateState({preparedKime: false, skipFrom: state.skipFrom ?? 6});
    }
    const saved = blobs.get('kimePng');
    if (saved) {
      const header = new DataView(await saved.slice(0, 24).arrayBuffer());
      if (header.byteLength < 24 || header.getUint32(16) !== exportSize || header.getUint32(20) !== exportSize) {
        await setBlob('kimePng', null);
        state.step = 'import';
        history.replaceState(null, '', '#/import');
        showGlobal('絵の保存サイズが変わりました。配置を確認し、「決めポーズの絵を登録」を押し直してください。');
      }
    }
    assetsBase = new URL(STORY_ASSETS_BASE, location.href);
  } catch (error) {
    showGlobal(error.message);
  }
  if (state.suitorId && !suitors.some((suitor) => suitor.id === state.suitorId && suitor.selectable)) {
    updateState({suitorId: null});
  }
  // 復元：hashが無ければ前回の工程から再開する。
  if (!location.hash || location.hash === '#') location.replace(`#/${state.step}`);
  bindStepOutline();
  route();
  document.documentElement.dataset.ready = 'true';
}

main();
