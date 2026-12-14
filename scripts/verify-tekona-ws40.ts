// ws40 の Web 版を Playwright で再生し、止まらずに終わるか・上映時間・通った場面を記録する。
// 入力は build-tekona-ws40.ts --web=... が書く .tmp/ws40/builds.json。
// 認識を有効にした版は、カメラとモデルがないため認識待ちに入るところまでを確かめる。
//   WS40_CHROME_EXECUTABLE=/usr/bin/google-chrome node scripts/verify-tekona-ws40.ts [名前の正規表現] [--until-pose]
import assert from 'node:assert/strict';
import {readFile, writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import path from 'node:path';
import {performance} from 'node:perf_hooks';
import {fileURLToPath} from 'node:url';

import {chromium} from 'playwright';

const projectRoot = fileURLToPath(new URL('../', import.meta.url));
const outputRoot = path.join(projectRoot, '.tmp/ws40');
const diagnostics = 'kubohiroyakamishibai4_kubohiroyakamishibairuntime4__runtimeDiagnosticsReporter';

interface Reading {
  sceneId?: string;
  actionIndex?: number;
  status?: string;
  runtimeError: boolean;
}

export async function playWs40(html: string, {timeoutMs = 900_000, untilPose = false} = {}) {
  const bytes = await readFile(html);
  const server = createServer((request, response) => {
    if (request.url !== '/') return response.writeHead(404).end();
    response.writeHead(200, {'content-type': 'text/html; charset=utf-8'}).end(bytes);
  });
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({
    // The opening video is H.264; a Chrome build plays it where the bundled Chromium cannot.
    executablePath: process.env.WS40_CHROME_EXECUTABLE || undefined,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
  });
  const errors: string[] = [];
  try {
    const page = await browser.newPage({viewport: {width: 960, height: 720}, locale: 'ja-JP'});
    page.on('pageerror', (error) => errors.push(String(error)));
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    const start = page.locator('[data-dsl4-title-action=start]');
    await start.waitFor({timeout: 60_000});
    await page.evaluate((key) => {
      const vm = (window as unknown as {Scratch: {vm: {runtime: {_primitives: Record<string, (a: object, b: object) => string>}}}}).Scratch.vm;
      (window as unknown as {readWs40: () => unknown}).readWs40 = () => {
        const {sceneId, actionIndex, status} = JSON.parse(vm.runtime._primitives[key]!({}, {})).runtime;
        const overlay = document.querySelector<HTMLElement>('[data-dsl4-runtime-error=true]');
        return {sceneId, actionIndex, status, runtimeError: overlay?.style.display === 'flex'};
      };
    }, diagnostics);
    await start.click();
    const began = performance.now();
    const scenes: string[] = [];
    const sceneStarts: Record<string, number> = {};
    const statuses = new Set<string>();
    let last: Reading | undefined;
    let still = 0;
    while (performance.now() - began < timeoutMs) {
      await page.waitForTimeout(1000);
      const reading = await page.evaluate(() => (window as unknown as {readWs40: () => Reading}).readWs40());
      if (reading.sceneId && scenes.at(-1) !== reading.sceneId) {
        scenes.push(reading.sceneId);
        sceneStarts[reading.sceneId] ??= Math.round((performance.now() - began) / 1000);
      }
      if (reading.status) statuses.add(reading.status);
      if (reading.runtimeError || reading.status === 'finished' || reading.status === 'error') {
        last = reading;
        break;
      }
      // A pose wait shows as the same action for a long time while running.
      still = last && last.sceneId === reading.sceneId && last.actionIndex === reading.actionIndex ? still + 1 : 0;
      last = reading;
      if (untilPose && still >= 15) break;
      if (!untilPose && still >= 90) break;
    }
    return {
      html: path.relative(projectRoot, html),
      seconds: Math.round((performance.now() - began) / 100) / 10,
      finished: last?.status === 'finished',
      stalledAt: last?.status === 'finished' ? undefined : {scene: last?.sceneId, action: last?.actionIndex, status: last?.status},
      runtimeError: last?.runtimeError ?? false,
      scenes,
      sceneStarts,
      statuses: [...statuses],
      errors,
    };
  } finally {
    await browser.close();
    server.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const pattern = new RegExp(process.argv.slice(2).find((value) => !value.startsWith('--')) ?? '.', 'u');
  const untilPose = process.argv.includes('--until-pose');
  const builds = JSON.parse(await readFile(path.join(outputRoot, 'builds.json'), 'utf8')) as {name: string; html?: string}[];
  const selected = builds.filter(({name, html}) => html && pattern.test(name));
  assert(selected.length > 0, 'No packaged ws40 build matches.');
  const results = [];
  for (const {name, html} of selected) {
    const result = {name, ...(await playWs40(html!, {untilPose}))};
    console.log(JSON.stringify(result));
    results.push(result);
  }
  const report = path.join(outputRoot, `playback${untilPose ? '-until-pose' : ''}.json`);
  await writeFile(report, JSON.stringify(results, null, 2) + '\n');
}
