import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {zipSync} from 'fflate';
import {marked} from 'marked';
import {tekonaPackageRoot} from 'turbowarp-kamishibai-samples-tekona';

import {appFavicon} from './app-favicon.ts';

const bilingual = ['README', 'participant', 'reflection-worksheet', 'privacy'];
const names = [
  ...bilingual, ...bilingual.map(name => name + '.en'),
  'research-notes', 'staff', 'fallback', 'preflight-checklist', 'rehearsal-plan', 'e2e-test-plan',
];
const directory = 'resources/tekona-workshop-ws40';
const repository = 'https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/blob/main/';
const portal = 'https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/';

function formatNotes(html: string) {
  const links: string[] = [];
  const body = html.replace(/<h([1-5])>(.*?)<\/h\1>/gu, (heading, level, text, offset) => {
    if (!offset) return heading;
    const depth = Number(level) + 1;
    if (depth !== 2) return '<h' + depth + '>' + text + '</h' + depth + '>';
    const id = 'section-' + (links.length + 1);
    links.push('<a href="#' + id + '">' + text + '</a>');
    return '<h2 id="' + id + '">' + text + '</h2>';
  });
  return body.replace('<hr>', '<nav aria-label="目次">' + links.join('') + '</nav>')
    .replaceAll('<table>', '<div class="scroll" tabindex="0"><table>').replaceAll('</table>', '</table></div>');
}

// Render only the checked-in handouts. Keep internal links and styles usable after unzipping.
export async function stageWs40Handouts(outputDirectory: string) {
  const output = path.join(outputDirectory, 'handouts');
  await mkdir(output, {recursive: true});
  const files: Record<string, Uint8Array> = {'portal-qr.svg': await readFile(path.join(outputDirectory, 'portal-qr.svg'))};
  for (const name of names) {
    const notes = name === 'research-notes';
    const source = notes ? 'resources/tekona-workshop' : directory;
    const markdown = await readFile(path.join(tekonaPackageRoot, source, name + '.md'), 'utf8');
    const title = markdown.split('\n')[0]!.replace(/^# /u, '');
    assert(!/[<>&]/u.test(title));
    const html = marked.parse(markdown, {async: false}).replace(/href="([^"]+)"/gu, (_, href: string) => {
      if (href === portal + 'portal-qr.svg') return 'href="portal-qr.svg"';
      if (href.startsWith('https://')) return 'href="' + href + '"';
      if (href === '../tekona-workshop/research-notes.md') return 'href="research-notes.html"';
      if (notes || href.startsWith('../')) {
        const relative = path.posix.join('packages/turbowarp-kamishibai-samples-tekona', source, href);
        assert(!relative.startsWith('../'));
        return 'href="' + repository + relative + '"';
      }
      assert(names.includes(href.replace(/\.md$/u, '')), 'Unknown handout: ' + href);
      return 'href="' + href.replace(/\.md$/u, '.html') + '"';
    });
    const english = name.endsWith('.en');
    const lang = english ? 'en' : 'ja';
    const suffix = english ? '.en.html' : '.html';
    const alternate = english ? name.slice(0, -3) : bilingual.includes(name) ? name + '.en' : 'README.en';
    const document = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${appFavicon}
<title>${title} | ${english ? 'Tekona of Mama' : '真間の手児奈'}</title>
<style>
body{max-width:55rem;margin:auto;padding:1.5rem;color:#362b25;background:#fffcf6;font:1rem/1.8 system-ui,sans-serif;overflow-wrap:anywhere}
nav{display:flex;gap:1rem;flex-wrap:wrap;border-bottom:2px solid #9f412f;padding-bottom:1rem}
a{color:#853623}h1,h2,h3{line-height:1.45;break-after:avoid}h1{font-size:1.75rem}h2{font-size:1.3rem;margin-top:2em}
table{border-collapse:collapse;width:100%;font-size:.94em}td,th{border:1px solid #b59e89;vertical-align:top;padding:.45em}
th{background:#f6ecdf}tr,li{break-inside:avoid}pre{white-space:pre-wrap}
footer{margin-top:2rem;padding-top:1rem;border-top:1px solid #b59e89;font-size:.9em;text-align:center;word-break:keep-all;break-inside:avoid}
@media print{nav{display:none}body{padding:0;color:black;background:white;font-size:10pt;line-height:1.5}a{color:inherit}}
${notes ? '@media screen{.scroll{overflow-x:auto}.scroll table{min-width:42rem}}' : ''}</style></head><body>
<nav aria-label="${english ? 'Workshop materials' : '教材'}">
<a href="${portal}?lang=${lang}">${english ? 'Tekona of Mama · 40-minute workshop' : '真間の手児奈 40分ワークショップ'}</a>
<a href="README${suffix}">${english ? 'Materials' : '教材一覧'}</a>
<a href="participant${suffix}">${english ? 'Participant guide' : '参加者用手順'}</a>
<a href="reflection-worksheet${suffix}">${english ? 'Reflection' : '振り返り'}</a>
<a href="privacy${suffix}">${english ? 'Photos and data' : '写真とデータの扱い'}</a>
<a href="${alternate}.html" lang="${english ? 'ja' : 'en'}">${english ? '日本語' : bilingual.includes(name) ? 'English' : 'English materials'}</a></nav>
<main>${notes ? formatNotes(html) : html}</main>
<footer>${english ? 'Hiroya Kubo, Chiba University of Commerce' : '千葉商科大学 総合政策学部 久保裕也'}</footer></body></html>`;
    files[name + '.html'] = Buffer.from(document);
  }
  for (const [file, contents] of Object.entries(files)) await writeFile(path.join(output, file), contents);
  await writeFile(path.join(outputDirectory, 'handouts.zip'), zipSync(files, {mtime: new Date(2000, 0, 1)}));
}
