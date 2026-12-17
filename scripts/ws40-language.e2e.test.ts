import assert from 'node:assert/strict';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';
import {chromium} from 'playwright';
import {tekonaPackageRoot} from 'turbowarp-kamishibai-samples-tekona';
import {makeImage, next, servePortal} from './ws40-e2e-helpers.ts';
import {stageWs40Handouts} from './ws40-handouts.ts';
import {stageWs40Portal} from './ws40-portal.ts';

test('教材の全工程を英語で表示し、言語切替後も選択と入力を保持する', {timeout: 60_000}, async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'ws40-language-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  await stageWs40Portal({
    projectRoot: path.resolve(import.meta.dirname, '..'),
    packageRoot: tekonaPackageRoot,
    outputDirectory: path.join(root, 'ws40'),
  });
  await stageWs40Handouts(path.join(root, 'ws40'));
  const {server, origin} = await servePortal(root);
  t.after(() => server.close());
  const browser = await chromium.launch({executablePath: process.env.WS40_TEST_CHROMIUM || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({locale: 'ja-JP', viewport: {width: 375, height: 720}});
  await page.route('https://**/*', route => route.abort());
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const ready = (lang: string) => page.locator('html[data-ready=true][lang=' + lang + ']').waitFor();
  const checkEnglish = async () => {
    const untranslated = await page.evaluate(() => {
      const strings = [document.title];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (n.parentElement?.id !== 'workshop-language') strings.push(n.textContent ?? '');
      }
      for (const el of document.querySelectorAll('[alt],[title],[aria-label],[placeholder]')) {
        for (const attr of ['alt', 'title', 'aria-label', 'placeholder']) strings.push(el.getAttribute(attr) ?? '');
      }
      return strings.filter(text => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text));
    });
    assert.deepEqual(untranslated, []);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), page.url());
  };
  const url = origin + '/ws40/';
  for (const [languages, expected] of [
    [['en-GB', 'ja-JP'], 'en'],
    [['fr-FR', 'en-US'], 'en'],
    [['fr-FR'], 'ja'],
  ] as const) {
    const fresh = await browser.newPage({locale: languages[0], viewport: {width: 375, height: 720}});
    try {
      await fresh.route('https://**/*', route => route.abort());
      await fresh.addInitScript(preferred => {
        Object.defineProperty(navigator, 'languages', {value: preferred});
      }, languages);
      const check = (lang: string) => fresh.locator('html[data-ready=true][lang=' + lang + ']').waitFor();
      await fresh.goto(url);
      await check(expected);
      assert.equal(await fresh.evaluate(() => localStorage.getItem('tekona-ws40:language')), null);
      if (languages[0] === 'en-GB') {
        assert.equal(await fresh.locator('a[href$="/handouts/participant.en.html"]').count(), 1);
        await fresh.getByRole('button', {name: '日本語', exact: true}).click();
        await check('ja');
        await fresh.goto(url);
        await check('ja');
      }
    } finally {
      await fresh.close();
    }
  }
  await page.goto(url + '?extra=1');
  await ready('ja');
  await page.getByRole('button', {name: 'English'}).click();
  await ready('en');
  assert.equal(new URL(page.url()).searchParams.get('extra'), '1');
  await checkEnglish();
  const handouts = await page.locator('a[href$=".en.html"]').all();
  assert.equal(handouts.length, 4);
  for (const link of handouts) {
    const response = await page.request.get(await link.evaluate(a => (a as HTMLAnchorElement).href));
    assert.equal(response.status(), 200);
    assert.match(await response.text(), /<html lang="en">/u);
  }
  await page.getByRole('button', {name: 'Contents', exact: true}).click();
  await page.getByRole('navigation', {name: 'Workshop contents'}).waitFor();
  await page.keyboard.press('Escape');
  await next(page, 'portal');
  await page.getByTestId('suitor-option-ryoshi').check();
  await page.locator('#suitor-profile').waitFor();
  await checkEnglish();
  await next(page, 'suitor');
  await checkEnglish();
  await page.frameLocator('#stick-editor-host iframe').locator('html[lang=en] #canvas').waitFor();
  await page.locator('#stick-export').click();
  await page.locator('#description').fill('Smile and wave');
  await checkEnglish();
  await page.getByRole('button', {name: '日本語'}).click();
  await ready('ja');
  assert.equal(new URL(page.url()).hash, '#/copilot');
  assert.equal(await page.locator('#description').inputValue(), 'Smile and wave');
  await page.goto(url + '?lang=en#/copilot');
  await ready('en');
  assert.equal(await page.locator('#description').inputValue(), 'Smile and wave');
  await next(page, 'copilot');
  await checkEnglish();
  await next(page, 'train');
  await page.locator('#generated-file').setInputFiles({name: 'art.png', mimeType: 'image/png', buffer: await makeImage(page, 'image/png')});
  await page.locator('#kime-confirm').click();
  await checkEnglish();
  await page.locator('#import-next').click();
  await page.locator('#model-skip').check();
  await checkEnglish();
  await page.locator('#tm-continue').click();
  await page.locator('#build-summary').waitFor();
  await checkEnglish();
  await page.goto(url + '#/suitor');
  await ready('en');
  assert(await page.getByTestId('suitor-option-ryoshi').isChecked());
  await page.setViewportSize({width: 1200, height: 800});
  await page.goto(url + '?lang=ja#/copilot');
  await ready('ja');
  await page.locator('#description').fill('人物像');
  await page.getByRole('button', {name: 'English'}).click();
  await ready('en');
  assert.equal(await page.locator('#description').inputValue(), '人物像');
  assert.match(await page.locator('#copilot-prompt mark').innerText(), /人物像/u);
  assert.deepEqual(errors, []);
});
