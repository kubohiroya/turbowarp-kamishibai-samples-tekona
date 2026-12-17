import {t} from './i18n.js';
// Trainer and WS40 are served on the same GitHub Pages origin.
// Do not clear IndexedDB by name here: the trainer owns the deletion scope.
import {resolvePoseTrainerPath} from './trainer-page.js';

export async function clearTrainerSessions({timeoutMs = 12000} = {}) {
  const path = await resolvePoseTrainerPath(location.origin, {timeoutMs});
  const frame = document.createElement('iframe');
  frame.hidden = true;
  frame.title = t('ポーズ学習データの削除', 'Delete pose training data');
  frame.setAttribute('allow', "camera 'none'; microphone 'none'");
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin');
  const url = new URL(path, location.origin);
  let timer;
  try {
    return await Promise.race([
      new Promise((resolve, reject) => {
        frame.addEventListener('load', async () => {
          try {
            const child = frame.contentWindow;
            // Never use an API from a different page after a navigation.
            if (child?.location.origin !== url.origin || child.location.pathname !== url.pathname) {
              throw new Error('Unexpected trainer page');
            }
            const api = child.poseModelStore;
            if (typeof api?.removeSessions !== 'function') throw new Error('Trainer reset API unavailable');
            const count = await api.removeSessions();
            if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid trainer reset result');
            resolve(count);
          } catch (error) {
            reject(error);
          }
        }, {once: true});
        frame.addEventListener('error', () => reject(new Error('Trainer page unavailable')), {once: true});
        frame.src = url.href;
        document.body.append(frame);
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Trainer reset timed out')), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
    frame.remove();
  }
}
