// Copilotへ貼り付ける定型の依頼文。教材（tekona-workshop.md 2章）の依頼文を、指定したポーズの絵を1枚ずつ作る形にしたもの。

export function formatCopilotDetails(description) {
  const details = description.trim();
  return details ? `表情や動作：${details}` : '';
}

/**
 * @param {{suitor: {displayName: string}, description: string, pose?: 'kime'|'rejected'}} input
 */
export function buildCopilotPrompt({suitor, description, pose = 'kime'}) {
  const details = formatCopilotDetails(description);
  return [
    '次の人物の全身像を1つ描いた画像を1枚作成してください。',
    '',
    `人物：${suitor.displayName}。`,
    ...(details ? [details] : []),
    '時代は奈良時代、場所は下総国（現在の千葉県市川市）です。',
    '',
    '絵柄：添付したカラーの人物画像と同じ人物・同じ服装・同じ絵柄にしてください（太い輪郭線のない、シンプルな平面イラスト）。',
    pose === 'rejected'
      ? '姿勢：添付した白黒の棒人間の画像と同じ姿勢にしてください。これは同じ人物が手児奈への求婚を断られたときのポーズです。' + (details ? '' : 'がっかりした表情にしてください。')
      : '姿勢：添付した白黒の棒人間の画像と同じ姿勢にしてください。これは絵柄の人物が手児奈に求婚するときのポーズです。',
    '',
    '頭から足まで全身を入れ、体と顔をやや画面の左に向けてください（画面の左にいる相手に話しかける向き）。',
    pose === 'rejected'
      ? '画像に文字は入れないでください。背景は透明にしてください。'
      : '画像に文字は入れないでください。背景は #00FF00 の緑一色にしてください。',
  ].join('\n');
}
