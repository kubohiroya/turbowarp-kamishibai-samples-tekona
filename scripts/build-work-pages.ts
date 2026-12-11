import assert from 'node:assert/strict';
import {copyFile, cp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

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
const previousEditionItems = [...previousEditions].reverse().map(({edition, archive}) => {
  assert(archive, `${edition} has no published archive; run pnpm previous-pages:publish.`);
  const megabytes = Math.round(archive.size / 1e6);
  return `<li><a href="${archive.url}">${path.posix.basename(edition)}</a>`
    + `<span class="work-formats__note">ZIP ${megabytes} MB・sha256 ${archive.sha256.slice(0, 12)}…</span></li>`;
}).join('\n          ');

const thumbnails = await readThumbnailGallery(projectRoot);
const pages = path.join(projectRoot, 'dist/pages');
const edition = path.join(pages, publish.edition);
const story = path.join(edition, 'stories', publish.story);
const details = (await readFile(path.join(site, 'details.html'), 'utf8'))
  .replaceAll('{{edition}}', publish.edition)
  .replaceAll('{{thumbnailPath}}', thumbnails.href)
  .replaceAll('{{storyPath}}', `${publish.edition}/stories/${publish.story}/`)
  .replaceAll('{{encodedWorkUrl}}', encodeURIComponent(publish.publicUrl))
  .replaceAll('{{appVersion}}', appVersion)
  .replaceAll('{{previousEditions}}', previousEditionItems);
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
  writeFile(path.join(pages, 'index.html'), details),
]);

for (const [html, directory] of [[storyHtml, story], [details, pages]] as const) {
  for (const match of html.matchAll(/(?:href|src|srcset)="([a-z0-9./-]+)"/giu)) {
    const relative = match[1]!;
    const target = path.join(directory, relative.endsWith('/') ? relative + 'index.html' : relative);
    assert((await stat(target)).isFile(), `Missing public file ${relative}`);
  }
}

await retainPreviousPages(projectRoot, pages);
