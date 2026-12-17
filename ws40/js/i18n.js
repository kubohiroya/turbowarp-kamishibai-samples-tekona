// Also imported by Node and by the SB3 worker.
const storageKey = 'tekona-ws40:language';
const isSupported = (value) => value === 'ja' || value === 'en';

function preferredLanguage() {
  const requested = new URLSearchParams(globalThis.location?.search).get('lang');
  if (typeof window === 'undefined') return isSupported(requested) ? requested : 'ja';

  if (isSupported(requested)) {
    try { window.localStorage.setItem(storageKey, requested); } catch { /* Storage may be blocked. */ }
    return requested;
  }
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (isSupported(saved)) return saved;
  } catch { /* Detect the browser language even without storage access. */ }

  // Follow the browser's preference order; region and script do not affect support.
  for (const locale of [...(window.navigator.languages || []), window.navigator.language]) {
    const primary = locale?.split('-')[0].toLowerCase();
    if (isSupported(primary)) return primary;
  }
  return 'ja';
}

export const language = preferredLanguage();
export const t = (ja, en) => language === 'en' ? en : ja;
