import assert from 'node:assert/strict';
import {copyFile, cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {publishEditionPages, renderEditionHistory} from './edition-pages.ts';
import {publishLatestPages} from './latest-pages.ts';
import {readPreviousEditions} from './previous-pages.ts';
import {retainPreviousPages} from './retain-pages.ts';
import {readThumbnailGallery} from './thumbnail-gallery.ts';
import {projectRoot, readAppRelease} from './app-dependency.ts';
import {buildTekona} from './build-tekona.ts';
import {tekonaWorkshopRoot} from 'turbowarp-kamishibai-samples-tekona';

const site = path.join(projectRoot, 'site');
const publish = JSON.parse(await readFile(path.join(site, 'publication.json'), 'utf8')) as {
  title: string;
  story: string;
  edition: string;
  publicUrl: string;
  samplesSourceCommit: string;
  workSourceCommit: string;
};
const appVersion = (await readAppRelease()).version;
assert.match(publish.samplesSourceCommit, /^[a-f0-9]{40}$/u);
assert.match(publish.workSourceCommit, /^[a-f0-9]{40}$/u);
assert.equal(
  publish.edition,
  'editions/app-' + appVersion + '-' + publish.workSourceCommit.slice(0, 7),
);
assert.equal(publish.story, 'tekona');
assert(new URL(publish.publicUrl).pathname.endsWith(`/${publish.edition}/stories/${publish.story}/`));

const previousEditions = await readPreviousEditions(projectRoot);

const thumbnails = await readThumbnailGallery(projectRoot);
const pages = path.join(projectRoot, 'dist/pages');
const edition = path.join(pages, publish.edition);
const story = path.join(edition, 'stories', publish.story);
const details = (await readFile(path.join(site, 'details.html'), 'utf8'))
  .replaceAll('{{edition}}', publish.edition)
  .replaceAll('{{thumbnailPath}}', thumbnails.href)
  .replaceAll('{{editionPath}}', path.posix.basename(publish.edition) + '/')
  .replaceAll('{{storyPath}}', `${publish.edition}/stories/${publish.story}/`)
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl))
  .replaceAll('{{appVersion}}', appVersion)
  .replaceAll('{{previousEditions}}', renderEditionHistory(previousEditions));
const storyHtml = (await readFile(path.join(site, 'story.html'), 'utf8'))
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl))
  .replaceAll('{{appVersion}}', appVersion);
const workshop = path.join(edition, 'resources/tekona-workshop');
await rm(pages, {recursive: true, force: true});
await cp(path.join(site, 'thumbnail-history'), path.join(pages, 'media'), {recursive: true});
await thumbnails.publish(pages);
await buildTekona({outputDirectory: story});
await mkdir(path.join(workshop, 'assistant'), {recursive: true});
const handouts = [
  'README.md', 'pose-dataset-plan.md', 'research-notes.md', 'research-worksheet.md',
  'tekona-workshop.md', 'tekona-workshop-staff.md', 'assistant/compose.html',
];
const artArchive = 'https://github.com/kubohiroya/turbowarp-kamishibai-samples-tekona/blob/main/packages/turbowarp-kamishibai-samples-tekona/resources/tekona-workshop/art-versions/README.md';
await Promise.all(handouts.map(async (file) => {
  const source = await readFile(path.join(tekonaWorkshopRoot, file), 'utf8');
  await writeFile(path.join(workshop, file), source.replaceAll('](art-versions/README.md)', `](${artArchive})`));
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

await retainPreviousPages(projectRoot, pages);
await publishEditionPages(pages, publish, previousEditions, 'web-4.0/index.html');
const latest = await publishLatestPages(pages, `${publish.edition}/stories/${publish.story}`,
  ['tekona-4.0.sb3'], '真間の手児奈の作品ページを開く');
// Earlier fixed URLs of latest/ stay as they were first published.
await Promise.all([
  mkdir(path.join(latest, 'web'), {recursive: true}),
  mkdir(path.join(latest, 'downloads'), {recursive: true}),
]);
await Promise.all([
  copyFile(path.join(story, 'web-4.0/index.html'), path.join(latest, 'web/index.html')),
  copyFile(path.join(story, 'tekona-blocks-4.0.sb3'), path.join(latest, 'downloads/blocks.sb3')),
  copyFile(path.join(pages, path.posix.basename(publish.edition), 'metadata.json'), path.join(latest, 'metadata.json')),
  cp(path.join(pages, thumbnails.href), path.join(latest, 'gallery'), {recursive: true}),
]);

for (const [html, directory] of [[storyHtml, story], [details, pages]] as const) {
  for (const match of html.matchAll(/(?:href|src|srcset)="([a-z0-9./-]+)"/giu)) {
    const relative = match[1]!;
    const target = path.join(directory, relative.endsWith('/') ? relative + 'index.html' : relative);
    assert((await stat(target)).isFile(), `Missing public file ${relative}`);
  }
}
