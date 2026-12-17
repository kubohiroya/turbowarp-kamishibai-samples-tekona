import {language} from './i18n.js';

// The shared workshop library reports errors in Japanese. Prefer its stable codes.
const messages = {
  empty: 'Paste the model URL.',
  invalid: 'Paste the sharing URL from Teachable Machine without any username or password.',
  'not-https': 'Paste a URL starting with https://.',
  host: 'Use a sharing link from teachablemachine.withgoogle.com.',
  path: 'Upload your model and paste the link beginning with https://teachablemachine.withgoogle.com/models/.',
  metadata: 'Could not read the model’s metadata.json file.',
  'model-type': 'Use a model from a Teachable Machine Pose Project.',
  classes: 'Check the pose classes, then upload the model again.',
  model: 'Invalid model.json or weights list. Upload your model again.',
  timeout: 'The request timed out. Check your connection and try again.',
  network: 'Check your connection and the model URL.',
  'not-found': 'Model file not found. Check that you uploaded the model to the cloud.',
  http: 'Could not download the model. Wait a moment and try again.',
  weights: 'The model weights are empty or invalid.',
  json: 'Could not read the model files. Check the URL.',
  'invalid-message': 'The stick figure editor could not connect. Reload this page.',
  'invalid-slot': 'Invalid pose number. Reload this page.',
  'invalid-state': 'Could not load the saved pose.',
  'export-failed': 'Could not export the stick figure. Try again.',
  'invalid-ws': 'You can draw, but this device cannot save your stick figure. Tell a staff member.',
};

// Camera, image and player errors currently have no codes.
const hints = [
  ['カメラの使用が許可', 'Allow camera access using the camera icon in your browser’s address bar.'],
  ['カメラが見つかりません', 'No camera found. Check that your camera is connected.'],
  ['カメラを他のアプリ', 'Close other apps or tabs using the camera and try again.'],
  ['カメラを使えません', 'Use a recent version of Chrome, Edge or Safari to access the camera.'],
  ['カメラ', 'Could not open the camera.'],
  ['ファイルが空', 'The file is empty. Save the image again.'],
  ['画像が大きすぎます', 'Reduce the file size and try again.'],
  ['PNG・JPEG・WebP', 'Choose a PNG, JPEG or WebP image.'],
  ['画像ファイル', 'Choose an image file.'],
  ['画像を作れませんでした', 'Could not create the image. Try again.'],
  ['棒人間エディタ', 'The stick figure editor is not responding. Reload the page or choose a stick figure PNG.'],
  ['作品の材料', 'Could not load the story files. Check your connection and reload the page.'],
  ['再生', 'Could not play the story. Reload the page and try again.'],
  ['作品', 'Could not build the story. Try again using a recent version of Chrome or Edge.'],
  ['保存', 'Could not access storage. Close other workshop tabs and try again.'],
];

export function workshopError({code, message}) {
  if (language === 'ja' || !/[ぁ-んァ-ン一-龯]/u.test(message)) return message;
  if (Object.hasOwn(messages, code)) return messages[code];
  const match = hints.find(([hint]) => message.includes(hint));
  return match?.[1] ?? 'Something went wrong. Try again or ask a staff member for help.';
}
