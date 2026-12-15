import {createDsl4PlaybackSession} from 'kamishibai-web/runtime-adapter';

// A retry bypasses a damaged entry, but the adapter must still validate the new bytes.
export async function bind(project) {
  const cache = await globalThis.caches?.open('tekona-playback-v1').catch(() => null);
  let retry = false;
  for (;;) {
    try {
      const session = await createDsl4PlaybackSession(project, {
        signal: AbortSignal.timeout(45000),
        cache: retry && cache ? {
          keys: () => cache.keys(),
          match: async () => undefined,
          put: (key, value) => cache.put(key, value),
        } : cache,
      });
      if (!session.runtime) throw new Error('Missing Tekona playback contract');
      document.documentElement.dataset.runtimeVersion = session.runtime.version;
      if ('serviceWorker' in navigator && location.protocol !== 'file:') {
        navigator.serviceWorker.register('./player-worker.js').catch(error => console.warn('Offline player', error));
      }
      return session.projectBytes();
    } catch (error) {
      console.error('Tekona playback', error);
      const dialog = document.createElement('dialog');
      dialog.lang = 'ja';
      dialog.setAttribute('aria-label', '上演の準備');
      dialog.style.cssText = 'max-width:min(28rem,80vw);border:0;border-radius:12px;padding:1.5rem;line-height:1.7';
      const offline = !navigator.onLine || String(error).includes('Offline:');
      dialog.textContent = offline
        ? '利用できる保存済みの再生プログラムがありません。初回はインターネットに接続してください。'
        : '再生プログラムを取得・検証できませんでした。接続を確認して、もう一度お試しください。';
      const button = document.createElement('button');
      button.textContent = '再試行';
      button.style.cssText = 'display:block;margin:1em auto 0;padding:.5em 2em;font:inherit;cursor:pointer';
      dialog.append(button);
      dialog.addEventListener('cancel', event => event.preventDefault());
      document.body.append(dialog);
      dialog.showModal();
      await new Promise(resolve => button.addEventListener('click', resolve, {once: true}));
      dialog.close();
      dialog.remove();
      retry = true;
    }
  }
}
