import {language} from './i18n.js';
import {english} from './portal-en.js';

// Translate the original markup once, before app.js creates dynamic text or reads user data.
function translateTemplate() {
  const nodes = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
  for (let node = nodes.nextNode(); node; node = nodes.nextNode()) {
    const key = node.data.trim();
    if (Object.hasOwn(english, key)) node.data = node.data.replace(key, english[key]);
  }
  for (const name of ['alt', 'title', 'aria-label', 'placeholder']) {
    for (const element of document.querySelectorAll('[' + name + ']')) {
      const key = element.getAttribute(name);
      if (Object.hasOwn(english, key)) element.setAttribute(name, english[key]);
    }
  }
  for (const link of document.querySelectorAll('a[href^="handouts/"][href$=".html"]')) {
    if (!link.href.endsWith('/research-notes.html')) link.href = link.href.replace(/\.html$/u, '.en.html');
  }
}

document.documentElement.lang = language;
if (language === 'en') translateTemplate();
const toggle = document.querySelector('#workshop-language');
const target = language === 'ja' ? 'en' : 'ja';
toggle.lang = target;
toggle.textContent = target === 'en' ? 'English' : '日本語';
