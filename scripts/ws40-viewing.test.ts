import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import {readFile} from 'node:fs/promises';
import {strFromU8, unzipSync} from 'fflate';
import {chromium} from 'playwright';
import {parse} from 'yaml';
import {ws40PoseSections} from 'turbowarp-kamishibai-samples-tekona/ws40';
import {servePortal} from './ws40-e2e-helpers.ts';

test('配布ポータルから教材と鑑賞版を開く。鑑賞はカメラを要求しない', {timeout: 120_000}, async (t) => {
  const root = path.resolve(import.meta.dirname, '../dist/pages');
  const {server, origin} = await servePortal(root);
  t.after(() => server.close());
  const browser = await chromium.launch({executablePath: process.env.WS40_TEST_CHROMIUM || undefined});
  t.after(() => browser.close());
  const context = await browser.newContext({locale: 'ja-JP'});
  let cameras = 0;
  await context.exposeFunction('unexpectedCamera', () => { cameras++; });
  await context.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      await (window as any).unexpectedCamera();
      throw new Error('鑑賞中にカメラが要求されました');
    };
  });
  const page = await context.newPage();
  await page.goto(origin + '/ws40/');
  await page.waitForSelector('html[data-ready="true"]');
  const lock = JSON.parse(await readFile(path.join(import.meta.dirname,
    '../packages/turbowarp-kamishibai-samples-tekona/stories/tekona/ws40/ws40.lock.json'), 'utf8'));
  assert.equal(await page.locator('#builder-notice').isVisible(), lock.browserEntry.publishedVersion === null);
  await page.locator('#workshop-materials > summary').click();
  const [archive] = await Promise.all([page.waitForEvent('download'), page.click('a[href="handouts.zip"]')]);
  const handouts = unzipSync(await readFile(await archive.path()));
  for (const name of ['README.html', 'participant.html', 'reflection-worksheet.html', 'research-notes.html', 'portal-qr.svg']) {
    assert(handouts[name]?.length, name);
  }
  const [memo] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', {name: '考証メモ', exact: true}).click()]);
  await memo.setViewportSize({width: 375, height: 720});
  await memo.getByRole('heading', {level: 1, name: '手児奈 考証メモ（進行役用）'}).waitFor();
  assert.equal(await memo.locator('h1').count(), 1);
  assert(await memo.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await memo.getByRole('link', {name: '参考資料', exact: true}).click();
  assert.match(memo.url(), /research-notes\.html#section-7$/u);
  await memo.close();
  const [guide] = await Promise.all([page.waitForEvent('popup'), page.click('a[href="handouts/participant.html"]')]);
  await guide.getByRole('heading', {level: 1}).waitFor();
  await guide.getByRole('link', {name: '振り返り', exact: true}).click();
  await guide.getByText('3分で答える3問').waitFor();
  await guide.close();
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('a[href="appreciation.sb3"]')]);
  const entries = unzipSync(await readFile(await download.path()), {filter: ({name}) => name === 'project.json'});
  const project = JSON.parse(strFromU8(entries['project.json']!));
  const story = parse(project.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4.source.text);
  const sections = ws40PoseSections(story);
  assert.equal(sections.length, 16);
  assert(sections.every((section) => section.guard.condition === false));
  const [viewer] = await Promise.all([page.waitForEvent('popup'), page.click('#tekona-viewing')]);
  await viewer.locator('[data-dsl4-title-action=start]').click({timeout: 60_000});
  await viewer.waitForFunction(() => {
    const commands = (window as any).Scratch.vm.runtime._primitives;
    return commands.kubohiroyakamishibai4_kubohiroyakamishibairuntime4__currentSceneIdReporter({}, {}) === 'avant';
  });
  assert.equal(cameras, 0);
});
