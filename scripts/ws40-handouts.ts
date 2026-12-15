import assert from 'node:assert/strict';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {zipSync} from 'fflate';
import {marked} from 'marked';
import {tekonaPackageRoot} from 'turbowarp-kamishibai-samples-tekona';

import {appFavicon} from './app-favicon.ts';

const names = ['README', 'participant', 'reflection-worksheet', 'privacy', 'staff', 'fallback', 'preflight-checklist', 'rehearsal-plan', 'e2e-test-plan'];
const directory = 'resources/tekona-workshop-ws40';
const repository = 'https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/blob/main/';
const portal = 'https://kubohiroya.github.io/turbowarp-kamishibai-samples-tekona/ws40/';

// Render only the checked-in handouts. Keep internal links and styles usable after unzipping.
export async function stageWs40Handouts(outputDirectory: string) {
  const output = path.join(outputDirectory, 'handouts');
  await mkdir(output, {recursive: true});
  const files: Record<string, Uint8Array> = {'portal-qr.svg': await readFile(path.join(outputDirectory, 'portal-qr.svg'))};
  for (const name of names) {
    const markdown = await readFile(path.join(tekonaPackageRoot, directory, name + '.md'), 'utf8');
    const title = markdown.split('\n')[0]!.replace(/^# /u, '');
    assert(!/[<>&]/u.test(title));
    const html = marked.parse(markdown, {async: false}).replace(/href="([^"]+)"/gu, (_, href: string) => {
      if (href === portal + 'portal-qr.svg') return 'href="portal-qr.svg"';
      if (href.startsWith('https://')) return 'href="' + href + '"';
      if (href.startsWith('../')) {
        const relative = path.posix.join('packages/turbowarp-kamishibai-samples-tekona', directory, href);
        assert(!relative.startsWith('../'));
        return 'href="' + repository + relative + '"';
      }
      assert(names.includes(href.replace(/\.md$/u, '')), 'Unknown handout: ' + href);
      return 'href="' + href.replace(/\.md$/u, '.html') + '"';
    });
    const document = `<!doctype html><html lang="ja"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
${appFavicon}
<title>${title} | 真間の手児奈</title>
<style>
body{max-width:55rem;margin:auto;padding:1.5rem;color:#362b25;background:#fffcf6;font:1rem/1.8 system-ui,sans-serif;overflow-wrap:anywhere}
nav{display:flex;gap:1rem;flex-wrap:wrap;border-bottom:2px solid #9f412f;padding-bottom:1rem}
a{color:#853623}h1,h2,h3{line-height:1.45;break-after:avoid}h1{font-size:1.75rem}h2{font-size:1.3rem;margin-top:2em}
table{border-collapse:collapse;width:100%;font-size:.94em}td,th{border:1px solid #b59e89;vertical-align:top;padding:.45em}
th{background:#f6ecdf}tr,li{break-inside:avoid}pre{white-space:pre-wrap}
footer{margin-top:2rem;padding-top:1rem;border-top:1px solid #b59e89;font-size:.9em;text-align:center;word-break:keep-all;break-inside:avoid}
@media print{nav{display:none}body{padding:0;color:black;background:white;font-size:10pt;line-height:1.5}a{color:inherit}}
</style></head><body><nav aria-label="教材"><a href="${portal}">真間の手児奈 40分ワークショップ</a>
<a href="README.html">教材一覧</a><a href="participant.html">参加者用手順</a><a href="reflection-worksheet.html">振り返り</a></nav>
<main>${html}</main>
<footer>千葉商科大学 総合政策学部 久保裕也</footer></body></html>`;
    files[name + '.html'] = Buffer.from(document);
  }
  for (const [file, contents] of Object.entries(files)) await writeFile(path.join(output, file), contents);
  await writeFile(path.join(outputDirectory, 'handouts.zip'), zipSync(files, {mtime: new Date(2000, 0, 1)}));
}
