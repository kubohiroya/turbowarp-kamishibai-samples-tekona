import {t} from './i18n.js';
// The browser receives a limited workshop code, never an OpenAI API key.
const codePattern = /^ws40_[A-Za-z0-9_-]{32}$/u;
export function brokerEndpoint(value) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.pathname === '/api/ws40/image' && !url.username && !url.password && !url.search && !url.hash ? url.href : '';
  } catch {
    return '';
  }
}
export const imageAlternatives = t('手元の画像は⑥で取り込めます。元の絵を使う場合は④で「やめる」を選びます。', ' You can import your own image in ⑥. To use the original art, select “Skip” in ④.');
const messages = {
  workshop_code: t('利用コードを確認してください。期限切れの場合は先生に相談してください。', 'Check your access code. If it has expired, ask your teacher.'),
  code_limit: t('この利用コードの上限に達しました。', 'You’ve reached the limit for this access code.') + imageAlternatives,
  event_limit: t('授業全体の利用上限に達しました。', 'The class has reached its usage limit.') + imageAlternatives,
  busy: t('ほかの人が画像を生成中です。', 'Someone else is generating an image.') + imageAlternatives,
  provider_limit: t('OpenAIが混み合っています。', 'OpenAI is busy.') + imageAlternatives,
  timeout: t('画像生成の待ち時間を超えました。自動では再送しません。', 'Image generation timed out. The request will not be sent again automatically.') + imageAlternatives,
  input: t('元の絵と棒人間の画像を確認してください。', 'Check the original image and the stick figure.'),
  size: t('画像が大きすぎます。小さくしてもう一度選んでください。', 'The image is too large. Reduce its size and select it again.'),
};
export async function generateWorkshopImage({endpoint, code, pose, details, reference, stick, signal, fetchImpl = fetch}) {
  const url = brokerEndpoint(endpoint);
  if (!url) throw Error(t('OpenAI画像生成はこの授業では有効になっていません。', 'OpenAI image generation is off for this class.'));
  if (!codePattern.test(code)) throw Error(messages.workshop_code);
  const r = await fetchImpl(url, {
    method:'POST', credentials:'omit', redirect:'error', cache:'no-store', signal,
    headers:{'Content-Type':'application/json','X-Workshop-Code':code},
    body:JSON.stringify({pose, details, reference, ...(stick !== undefined ? {stick} : {})}),
  });
  if (!r.ok) {
    const result = await r.json().catch(() => null);
    if (pose === 'rejected' && result?.error === 'input') throw Error(t('元の絵を確認してください。', 'Check the original image.') + imageAlternatives);
    throw Error(messages[result?.error] || t('OpenAI画像生成が使えません。', 'OpenAI image generation is unavailable.') + imageAlternatives);
  }
  if (!(r.headers.get('content-type') || '').startsWith('image/png')) throw Error(t('画像生成の結果を読み込めませんでした。', 'Could not load the generated image.') + imageAlternatives);
  const image = await r.blob();
  if (!image.size || image.size > 5 * 1024 * 1024) throw Error(t('画像生成の結果を読み込めませんでした。', 'Could not load the generated image.') + imageAlternatives);
  return image;
}
export async function pngInput(blob) {
  if (!(blob instanceof Blob)) throw Error(t('元の絵と棒人間を用意してください。', 'Prepare the original image and a stick figure.'));
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!png || png.size > 1024 * 1024) throw Error(messages.size);
    const bytes = new Uint8Array(await png.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(binary);
  } finally {
    bitmap.close();
  }
}
