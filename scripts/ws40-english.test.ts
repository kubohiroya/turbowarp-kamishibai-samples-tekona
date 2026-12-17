import assert from 'node:assert/strict';
import test from 'node:test';
import config from 'turbowarp-kamishibai-samples-tekona/ws40/suitors.json' with {type: 'json'};

// Worker modules select the UI language from their own URL, without browser storage.
Object.defineProperty(globalThis, 'location', {value: new URL('https://example.test/js/sb3-worker.js?lang=en'), configurable: true});
const {suitorName, suitorProfiles} = await import('../site/ws40/js/suitor-profiles.js');
const {buildCopilotPrompt} = await import('../site/ws40/js/copilot.js');
const {buildMessage} = await import('../site/ws40/js/sb3-build.js');
const {workshopError} = await import('../site/ws40/js/workshop-errors.js');
const {localTrainerURL} = await import('../site/ws40/js/local-pose-model.js');
const {modelClassesFor} = await import('../site/ws40/js/config.js');
const {normalizeModelUrl} = await import('@kubohiroya/turbowarp-kamishibai-ws/model-url.js');
Reflect.deleteProperty(globalThis, 'location');

test('英語表示で全員の人物紹介と依頼文を翻訳し、入力した説明をそのまま保持する', () => {
  const names = new Set();
  for (const person of config.suitors) {
    const displayName = suitorName(person);
    names.add(displayName);
    const {character, history} = suitorProfiles[person.id];
    for (const pose of ['kime', 'rejected'] as const) {
      const prompt = buildCopilotPrompt({suitor: {displayName}, pose, description: '笑顔'});
      assert.ok(prompt.includes('Expression and movement: 笑顔'));
      assert.ok(prompt.includes('Character: ' + displayName));
      assert.doesNotMatch(character + history + prompt.replace('笑顔', ''), /[ぁ-んァ-ン一-龯]/u);
    }
  }
  assert.equal(names.size, 8);
});

test('英語のポーズ学習画面でもクラス名と保存先を維持する', () => {
  const url = new URL(localTrainerURL('ryoshi', modelClassesFor(true), 'https://example.test'));
  assert.equal(url.searchParams.get('submit'), 'Save all three model files');
  assert.equal(url.searchParams.get('classes'), 'stand,kime,rejected');
  assert.equal(url.searchParams.get('session'), 'ws40-ryoshi-3');
});

test('共通ライブラリと SB3 生成のエラーを英語で案内する', () => {
  assert.throws(() => normalizeModelUrl('', {allowedHosts: []}), error => {
    assert.ok(error instanceof Error);
    assert.equal(workshopError(error), 'Paste the model URL.');
    return true;
  });
  assert.match(buildMessage({code: 'WS40-REJECTED-PNG', message: ''}), /rejection pose/u);
  assert.match(buildMessage({code: 'WS40-MODEL-URL', message: ''}), /model sharing URL/u);
});
