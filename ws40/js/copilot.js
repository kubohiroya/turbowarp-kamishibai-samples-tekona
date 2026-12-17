import {t} from './i18n.js';
// Copilotへ貼り付ける定型の依頼文。教材（tekona-workshop.md 2章）の依頼文を、指定したポーズの絵を1枚ずつ作る形にしたもの。

export function formatCopilotDetails(description) {
  const details = description.trim();
  return details ? t(`表情や動作：${details}`, `Expression and movement: ${details}`) : '';
}

/**
 * @param {{suitor: {displayName: string}, description: string, pose?: 'kime'|'rejected'}} input
 */
export function buildCopilotPrompt({suitor, description, pose = 'kime'}) {
  const details = formatCopilotDetails(description);
  return [
    t('次の人物の全身像を1つ描いた画像を1枚作成してください。', 'Create one full-length illustration of a single person.'),
    '',
    t(`人物：${suitor.displayName}。`, `Character: ${suitor.displayName}.`),
    ...(details ? [details] : []),
    t('時代は奈良時代、場所は下総国（現在の千葉県市川市）です。', 'The setting is Shimōsa Province (present-day Ichikawa, Chiba, Japan) in the Nara period.'),
    '',
    t(
      '絵柄：添付したカラーの人物画像と同じ人物・同じ服装・同じ絵柄にしてください（太い輪郭線のない、シンプルな平面イラスト）。',
      'Match the character, clothes and style of the attached color illustration. Use a simple, flat style without heavy outlines.',
    ),
    pose === 'rejected'
      ? t(
        '姿勢：添付した白黒の棒人間の画像と同じ姿勢にしてください。これは同じ人物が手児奈への求婚を断られたときのポーズです。',
        'Match the pose of the attached black-and-white stick figure. This is the same character after Tekona has turned down his marriage proposal.',
      ) + (details ? '' : t('がっかりした表情にしてください。', ' Give him a disappointed expression.'))
      : t(
        '姿勢：添付した白黒の棒人間の画像と同じ姿勢にしてください。これは絵柄の人物が手児奈に求婚するときのポーズです。',
        'Match the pose of the attached black-and-white stick figure. The character is proposing marriage to Tekona.',
      ),
    '',
    t(
      '頭から足まで全身を入れ、体と顔をやや画面の左に向けてください（画面の左にいる相手に話しかける向き）。',
      'Show his whole body from head to toe, with his face and body turned slightly to the viewer’s left, as if speaking to someone on that side.',
    ),
    pose === 'rejected'
      ? t('画像に文字は入れないでください。背景は透明にしてください。', 'Use a transparent background and include no text.')
      : t('画像に文字は入れないでください。背景は #00FF00 の緑一色にしてください。', 'Use a solid green (#00FF00) background and include no text.'),
  ].join('\n');
}
