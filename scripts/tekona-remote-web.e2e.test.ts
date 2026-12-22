import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import path from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {webAppRoot} from './tekona-remote-web.ts';

test('current Pages routes share a single App favicon', async () => {
  const pages = path.resolve('dist/pages');
  const {edition, runtimeBinding} = JSON.parse(await readFile('site/publication.json', 'utf8'));
  const routes = [
    'index.html', 'latest/index.html', path.basename(edition) + '/index.html',
    edition + '/stories/tekona/index.html', 'camera-notes/index.html',
    'ws40/index.html', 'ws40/handouts/participant.html', 'ws40/appreciation/web-4.0/index.html',
  ];
  if (runtimeBinding === 'remote-cacheable') {
    routes.push('latest/web/index.html', 'latest/web-4.0/index.html', edition + '/stories/tekona/web-4.0/index.html');
  }
  for (const route of routes) {
    const html = await readFile(path.join(pages, route), 'utf8');
    const head = html.slice(0, html.indexOf('</head>'));
    const icons = head.match(/<link\b[^>]*rel="icon"[^>]*>/gu) ?? [];
    assert.equal(icons.length, 1, route);
    assert(icons[0]!.includes('href="https://kubohiroya.github.io/turbowarp-kamishibai-app/favicon.png"'), route);
  }
});

test('Tekona requires a verified runtime, retries and reopens the player offline', {timeout: 120000}, async t => {
  const root = path.resolve('dist/pages/latest');
  const lock = JSON.parse(await readFile(path.join(root, 'dsl4-artifacts.lock.json'), 'utf8'));
  if (!lock.web.contract) {
    assert.equal(JSON.parse(await readFile('site/publication.json', 'utf8')).runtimeBinding, 'embedded');
    return;
  }
  const html = await readFile(path.join(root, 'web/index.html'));
  assert.equal(createHash('sha256').update(html).digest('hex'), lock.web.output.sha256);
  assert.equal(lock.web.contract.binding, 'remote-cacheable');
  assert.equal(lock.web.contract.version, 'latest-compatible');
  const worker = await readFile(path.join(root, 'web/player-worker.js'));
  const server = createServer((req, res) => {
    if (req.url === '/web/') res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(html);
    else if (req.url === '/web/player-worker.js') res.writeHead(200, {'Content-Type': 'text/javascript'}).end(worker);
    else res.writeHead(404).end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const address = server.address();
  assert(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port + '/web/';
  const browser = await chromium.launch(process.env.WS40_TEST_CHROMIUM
    ? {executablePath: process.env.WS40_TEST_CHROMIUM}
    : process.env.TEKONA_CHROME ? {channel: 'chrome'} : {});
  t.after(() => browser.close());
  const page = await browser.newPage({locale: 'ja-JP'});
  const version = lock.web.builder.version;
  const name = lock.web.builder.package;
  const filename = '/dist/builder/generated/dsl4-narrative-playback-runtime-extension.js';
  const runtime = await readFile(path.join(webAppRoot, filename));
  const hash = createHash('sha256').update(runtime).digest('base64');
  let mode = 'offline';
  let downloads = 0;
  await page.route('https://**/*', async route => {
    const request = new URL(route.request().url());
    if (mode === 'offline') return route.abort();
    if (request.hostname === 'api.github.com') {
      return route.fulfill({json: [{tag_name: 'v' + version, draft: false, prerelease: false}]});
    }
    if (request.hostname === 'data.jsdelivr.com') {
      return route.fulfill({json: {name, version, files: [{name: filename, size: runtime.length, hash}]}});
    }
    if (request.href === 'https://cdn.jsdelivr.net/npm/' + name + '@' + version + filename) {
      downloads++;
      const body = Buffer.from(runtime);
      if (mode === 'corrupt') body[0] ^= 1;
      return route.fulfill({body});
    }
    return route.abort();
  });
  const dialog = page.getByRole('dialog', {name: '上演の準備'});
  const retry = page.getByRole('button', {name: '再試行'});
  const start = page.locator('[data-dsl4-title-action=start]');
  await page.goto(url);
  await dialog.getByText(/初回/).waitFor();
  assert.equal(await start.count(), 0);
  mode = 'corrupt';
  await retry.click();
  await dialog.getByText(/検証/).waitFor();
  assert.equal(await start.count(), 0);
  mode = 'online';
  await retry.click();
  await page.locator('[data-dsl4-title-action=config]').click();
  // App 4.0.124 offers each language as a radio choice inside the channel's fieldset.
  const subtitles = page.locator('[data-dsl4-settings-language=subtitle]');
  assert.equal(await subtitles.locator('input:checked').inputValue(), 'ja');
  await subtitles.locator('input[value="en"]').check();
  assert.equal(await subtitles.locator('input:checked').inputValue(), 'en');
  await page.locator('[data-dsl4-settings-done]').click();
  await start.click();
  // The opening animation precedes the first dialogue by more than thirty seconds.
  await page.waitForFunction(() => {
    const vm = (window as any).Scratch.vm;
    const primitives = vm.runtime._primitives;
    const key = Object.keys(primitives).find(name => name.endsWith('_runtimeDiagnosticsReporter'));
    return key && JSON.parse(primitives[key]({}, {})).runtime.sceneId === 'avant';
  });
  assert.equal(await page.locator('html').getAttribute('data-runtime-version'), version);
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  assert.equal(downloads, 2);
  mode = 'offline';
  await page.context().setOffline(true);
  await page.reload();
  await start.waitFor();
  assert.equal(await page.locator('html').getAttribute('data-runtime-version'), version);
  assert.equal(downloads, 2);
});
