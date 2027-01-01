import {loaderProject, publishLoaderProjects} from './publish-loader-projects.ts';
import assert from 'node:assert/strict';
import {copyFile, cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {appFavicon, withAppFavicon} from './app-favicon.ts';
import {renderSiteHeader} from '@kubohiroya/turbowarp-kamishibai-site-navigation';
import {publishEditionPages, renderEditionHistory} from '@kubohiroya/turbowarp-kamishibai-work-tools/edition-pages';
import {publishTekonaLatestPages} from './tekona-latest-pages.ts';
import {readPreviousEditions} from '@kubohiroya/turbowarp-kamishibai-work-tools/previous-pages';
import {retainPreviousPages} from '@kubohiroya/turbowarp-kamishibai-work-tools/retain-pages';
import {readThumbnailGallery} from '@kubohiroya/turbowarp-kamishibai-work-tools/thumbnail-gallery';
import {projectRoot, readAppRelease, work} from './app-dependency.ts';
import {stageWs40Handouts} from './ws40-handouts.ts';
import {buildWs40} from './build-tekona-ws40.ts';
import {buildTekona} from './build-tekona.ts';
import {tekonaPackageRoot, tekonaWorkshopRoot} from 'turbowarp-kamishibai-samples-tekona';
import {stageWs40Builder, stageWs40Portal} from './ws40-portal.ts';

const site = path.join(projectRoot, 'site');
const publish = JSON.parse(await readFile(path.join(site, 'publication.json'), 'utf8')) as {
  title: string;
  story: string;
  edition: string;
  publicUrl: string;
  runtimeBinding?: 'remote-cacheable' | 'embedded';
  appVersion: string;
  sb3AppVersion: string;
  samplesSourceCommit: string;
  workSourceCommit: string;
};
const sb3AppVersion = (await readAppRelease()).version;
const webRelease = publish.runtimeBinding === 'remote-cacheable' ? await readAppRelease(site) : undefined;
const appVersion = webRelease?.version ?? sb3AppVersion;
assert.equal(publish.appVersion, appVersion);
assert.equal(publish.sb3AppVersion, sb3AppVersion);
assert.match(publish.samplesSourceCommit, /^[a-f0-9]{40}$/u);
assert.match(publish.workSourceCommit, /^[a-f0-9]{40}$/u);
assert.equal(
  publish.edition,
  'editions/app-' + appVersion + '-' + publish.workSourceCommit.slice(0, 7),
);
assert.equal(publish.story, 'tekona');
assert(new URL(publish.publicUrl).pathname.endsWith(`/${publish.edition}/stories/${publish.story}/`));

const previousEditions = await readPreviousEditions(work);

const thumbnails = await readThumbnailGallery(projectRoot);
const pages = path.join(projectRoot, 'dist/pages');
const edition = path.join(pages, publish.edition);
const story = path.join(edition, 'stories', publish.story);
const template = async (name: string) => withAppFavicon(await readFile(path.join(site, name), 'utf8'))
  .replaceAll('{{sb3AppVersion}}', sb3AppVersion)
  .replaceAll('{{playbackNote}}', webRelease
    ? '初回はインターネット接続が必要です。上演ごとに互換性のある最新の App 4.0 を確認し、検証済みの再生プログラムを保存します。'
    : '再生プログラムは埋め込み済みです。')
  .replaceAll('{{appVersion}}', appVersion);
const details = (await template('details.html'))
  .replaceAll('{{edition}}', publish.edition)
  .replaceAll('{{thumbnailPath}}', thumbnails.href)
  .replaceAll('{{editionPath}}', path.posix.basename(publish.edition) + '/')
  .replaceAll('{{storyPath}}', `${publish.edition}/stories/${publish.story}/`)
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl))
  .replaceAll('{{previousEditions}}', renderEditionHistory(previousEditions));
const storyHtml = (await template('story.html'))
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl));
const workshop = path.join(edition, 'resources/tekona-workshop');
await rm(pages, {recursive: true, force: true});
await cp(path.join(site, 'thumbnail-history'), path.join(pages, 'media'), {recursive: true});
await thumbnails.publish(pages);
await buildTekona({outputDirectory: story, webRelease});
await mkdir(path.join(workshop, 'assistant'), {recursive: true});
const handouts = [
  'README.md', 'pose-dataset-plan.md', 'research-notes.md', 'research-worksheet.md',
  'tekona-workshop.md', 'tekona-workshop-staff.md', 'assistant/compose.html',
];
const artArchive = 'https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/blob/main/packages/turbowarp-kamishibai-samples-tekona/resources/tekona-workshop/art-versions/README.md';
await Promise.all(handouts.map(async (file) => {
  const source = await readFile(path.join(tekonaWorkshopRoot, file), 'utf8');
  const content = file.endsWith('.html') ? withAppFavicon(source) : source;
  await writeFile(path.join(workshop, file), content.replaceAll('](art-versions/README.md)', `](${artArchive})`));
}));
await Promise.all([
  writeFile(path.join(story, 'index.html'), storyHtml),
  copyFile(path.join(site, 'site-shell.css'), path.join(edition, 'site-shell.css')),
  copyFile(path.join(site, 'favicon.png'), path.join(edition, 'favicon.png')),
  copyFile(path.join(site, 'publication.json'), path.join(edition, 'publication.json')),
  copyFile(path.join(site, 'previous-pages.json'), path.join(edition, 'previous-pages.json')),
  copyFile(path.join(projectRoot, 'LICENSE'), path.join(edition, 'LICENSE')),
  writeFile(path.join(pages, '.nojekyll'), ''),
  cp(path.join(site, 'suitors'), path.join(pages, 'suitors'), {recursive: true}),
  cp(path.join(site, 'camera-notes'), path.join(pages, 'camera-notes'), {recursive: true}),
  writeFile(path.join(pages, 'index.html'), details),
]);

const ws40 = {projectRoot, packageRoot: tekonaPackageRoot, outputDirectory: path.join(pages, 'ws40')};
await stageWs40Portal(ws40);
await stageWs40Handouts(ws40.outputDirectory);
// The workshop audience needs a camera-free edition even without the optional browser builder.
const viewingRoot = path.join(projectRoot, '.tmp/ws40-viewing');
await rm(viewingRoot, {recursive: true, force: true});
const [viewing] = await buildWs40({suitorIds: [], web: () => true, outputRoot: viewingRoot});
assert(viewing?.html && viewing.summary.recognised.length === 0);
await cp(path.dirname(viewing.html), path.join(ws40.outputDirectory, 'appreciation/web-4.0'), {recursive: true});
const viewingDownload = loaderProject(await readFile(path.join(viewingRoot, 'appreciation.sb3')), sb3AppVersion);
await writeFile(path.join(ws40.outputDirectory, 'appreciation.sb3'), viewingDownload.bytes);
const ws40Builder = await stageWs40Builder(ws40);
console.log(ws40Builder.available
  ? `ws40: browser builds with ${'@kubohiroya/turbowarp-kamishibai-app'}@${ws40Builder.appVersion} (${ws40Builder.bytes} bytes of materials).`
  : 'ws40: no App browser entry is vendored yet; the portal says it cannot build works.');
if (!ws40Builder.available) {
  const portal = path.join(ws40.outputDirectory, 'index.html');
  const html = await readFile(portal, 'utf8');
  await writeFile(portal, html.replace('id="builder-notice" class="ws40-notice" hidden', 'id="builder-notice" class="ws40-notice"'));
}
// These pages are copied from static sources or generated by the workshop Packager.
const currentPages = [
  'camera-notes/index.html',
  'ws40/index.html',
  'ws40/appreciation/web-4.0/index.html',
  ...(ws40Builder.available ? ['ws40/player/index.html'] : []),
];
for (const relative of currentPages) {
  const file = path.join(pages, relative);
  await writeFile(file, withAppFavicon(await readFile(file, 'utf8')));
}

await retainPreviousPages(work, pages);
await publishEditionPages(pages, publish, previousEditions, 'web-4.0/index.html', {
  headHtml: appFavicon,
  renderHeader: (assetBase) => renderSiteHeader({
    assetBase, site: 'turbowarp-kamishibai-samples', pathname: '/turbowarp-kamishibai-samples/',
  }),
});
await publishTekonaLatestPages(pages, publish, thumbnails.href);

for (const [html, directory] of [[storyHtml, story], [details, pages]] as const) {
  for (const match of html.matchAll(/(?:href|src|srcset)="([a-z0-9./-]+)"/giu)) {
    const relative = match[1]!;
    const target = path.join(directory, relative.endsWith('/') ? relative + 'index.html' : relative);
    assert((await stat(target)).isFile(), `Missing public file ${relative}`);
  }
}

await publishLoaderProjects(pages, publish.publicUrl, (await readAppRelease()).version, ['dsl4-artifacts.lock.json']);
await copyFile(path.join(pages, 'latest/tekona-blocks-4.0.sb3'), path.join(pages, 'latest/downloads/blocks.sb3'));
