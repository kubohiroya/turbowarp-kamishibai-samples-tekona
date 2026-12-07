import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {test} from 'node:test';
import {parse} from 'yaml';
import {tekonaStoryRoot} from 'turbowarp-kamishibai-samples-tekona';
import {
  blockEdits,
  composeParticipants,
  parseSubmission,
} from 'turbowarp-kamishibai-samples-tekona/compose-participants';
import {sampleSubmission} from './build-tekona.ts';

test('participant introductions keep their narration style and appear in the block editing guide', async () => {
  const source = await readFile(path.join(tekonaStoryRoot, 'tekona.k4.yml'), 'utf8');
  const submission = parseSubmission(sampleSubmission.replace('入江の漁師', '漁師: 若者'));
  const text = 'リハーサルさんの求婚者「漁師: 若者」';

  const story = parse(composeParticipants(source, [submission]));
  assert.deepEqual(
    story.scenes['suitor-01'].actions.find((action: object) => 'narration' in action),
    {narration: {text, styles: ['NarrationAtTop'], seconds: 2}},
  );
  assert.deepEqual(blockEdits(source, submission)[0], {
    kind: 'text',
    label: 'ナレーションの文',
    current: '（作者の名前）さんの求婚者「（求婚者の名前）」',
    replacement: text,
  });
});
