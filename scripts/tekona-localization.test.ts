import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {test} from 'node:test';
import {parse} from 'yaml';
import {tekonaStoryRoot} from 'turbowarp-kamishibai-samples-tekona';
import {tekonaSourceModules} from 'turbowarp-kamishibai-samples-tekona/source-modules';
import {ws40StoryModules} from 'turbowarp-kamishibai-samples-tekona/ws40';

const read = (name: string) => readFile(path.join(tekonaStoryRoot, name), 'utf8');
const source = await read('tekona.k4.yml');
const {sceneSwitches} = JSON.parse(await read('workshop.config.json'));
const config = JSON.parse(await read('ws40/suitors.json'));
const playback = (text: string) => tekonaSourceModules(text, 'tekona.k4.yml', sceneSwitches, {localized: true});
const files = playback(source);

test('本編の語り・心の声・セリフと画面の文字がすべて日英の言語稿に対応する', () => {
  const {localization} = parse(files['tekona.k4.yml']!);
  assert.deepEqual(localization, {default: 'ja', tracks: {ja: 'tracks/ja.k4.yml', en: 'tracks/en.k4.yml'}});
  const ja = parse(files[localization.tracks.ja]!);
  const en = parse(files[localization.tracks.en]!);
  const counts = {lines: 0, labels: 0};
  for (const scene of Object.keys(parse(source).scenes)) {
    const document = parse(files[scene + '.k4.yml']!);
    function check(value: unknown) {
      if (!value || typeof value !== 'object') return;
      for (const [key, args] of Object.entries(value)) {
        if (key === 'narration' || /\.(say|think|setText)$/u.test(key)) {
          const label = key.endsWith('.setText');
          const section = label ? 'labels' : 'lines';
          const id = label ? args.labelId : args.lineId;
          assert(id && !Object.hasOwn(args, 'text'), scene + '/' + key);
          for (const track of [ja, en]) {
            const entry = track[section][scene][id];
            assert((label ? entry : entry.subtitle).trim());
            if (!label) assert.equal(entry.voiceAsset, null);
          }
          counts[section]++;
        } else check(args);
      }
    }
    check(document);
  }
  assert.deepEqual(counts, {lines: 102, labels: 8});
  assert.doesNotMatch(JSON.stringify(en), /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u);
  assert.equal(en.labels.avant.title, 'Tekona of Mama');
  assert.equal(en.lines.inlet.heart.subtitle, 'No. My heart is my own.');
  assert.deepEqual(parse(files['inlet.k4.yml']!).scenes.inlet.find((a: any) =>
    a['Tekona.say']?.lineId === 'heart')['Tekona.say'].styles, ['ThoughtCentered']);
});

test('橋づくりの表示条件と秒数を保ち、編集用の日本語台本にはルビと一覧反復を残す', () => {
  const editing = tekonaSourceModules(source, 'tekona.k4.yml', sceneSwitches, {splitAssets: true});
  assert.equal(parse(editing['tekona.k4.yml']!).localization, undefined);
  assert.match(editing['kurashi.k4.yml']!, /ruby:/u);
  const items = parse(editing['tsugihashi.k4.yml']!).scenes.tsugihashi.find((a: any) => a.forEach).forEach.items;
  const actions = parse(files['tsugihashi.k4.yml']!).scenes.tsugihashi.filter((a: any) => a.if);
  const {lines} = parse(files['tracks/ja.k4.yml']!);
  assert.deepEqual(actions.map((action: any) => {
    const say = action.if.then[0]['Narration.say'];
    return {shown: action.if.condition, seconds: say.seconds, text: lines.tsugihashi[say.lineId].subtitle};
  }), items);
  assert.throws(() => playback(source.replace('とほほ……', '別のセリフ')), /Missing subtitle in sato/u);
});

test('鑑賞版と本編は同じ字幕を使い、単独試演には選んだ場面の字幕だけを含める', () => {
  const viewing = ws40StoryModules(source, config, {mode: 'appreciation', switches: sceneSwitches});
  for (const locale of ['ja', 'en']) {
    const key = 'tracks/' + locale + '.k4.yml';
    assert.equal(viewing.files[key], files[key]);
    const full = parse(files[key]!);
    for (const suitor of config.suitors) {
      const {files: single} = ws40StoryModules(source, config, {mode: 'scene', suitorId: suitor.id});
      const track = parse(single[key]!);
      assert.deepEqual(Object.keys(track.lines), suitor.sceneIds);
      for (const id of suitor.sceneIds) assert.deepEqual(track.lines[id], full.lines[id]);
    }
  }
});
