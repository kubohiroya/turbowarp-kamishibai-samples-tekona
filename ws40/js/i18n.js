// Also imported by Node and by the SB3 worker.
const storageKey = 'tekona-ws40:language';

function preferredLanguage() {
  const requested = new URLSearchParams(globalThis.location?.search).get('lang');
  if (typeof window === 'undefined') return requested === 'en' ? 'en' : 'ja';
  try {
    if (requested === 'ja' || requested === 'en') {
      window.localStorage.setItem(storageKey, requested);
      return requested;
    }
    return window.localStorage.getItem(storageKey) === 'en' ? 'en' : 'ja';
  } catch {
    return requested === 'en' ? 'en' : 'ja';
  }
}

export const language = preferredLanguage();
export const t = (ja, en) => language === 'en' ? en : ja;
