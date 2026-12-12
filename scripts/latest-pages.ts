import assert from 'node:assert/strict';
import {copyFile, cp, mkdir, stat, writeFile} from 'node:fs/promises';
import path from 'node:path';

function redirect(target: string, label: string): string {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta http-equiv="refresh" content="0; url=${target}">
  <link rel="canonical" href="${target}">
  <title>${label}</title>
</head>
<body><p><a href="${target}">${label}</a></p></body>
</html>
`;
}

export async function publishLatestPages(
  pages: string,
  publication: {edition: string; story: string},
  galleryPath: string,
): Promise<void> {
  const story = path.join(pages, publication.edition, 'stories', publication.story);
  const latest = path.join(pages, 'latest');
  const editionId = path.posix.basename(publication.edition);

  assert((await stat(path.join(pages, 'index.html'))).isFile(), 'Missing work detail page.');
  await Promise.all([
    mkdir(path.join(latest, 'web'), {recursive: true}),
    mkdir(path.join(latest, 'downloads'), {recursive: true}),
  ]);
  await Promise.all([
    writeFile(path.join(latest, 'index.html'), redirect('../', '真間の手児奈の作品ページを開く')),
    copyFile(path.join(story, 'web-4.0/index.html'), path.join(latest, 'web/index.html')),
    copyFile(path.join(story, 'tekona-blocks-4.0.sb3'), path.join(latest, 'downloads/blocks.sb3')),
    ...['LICENSES.md', 'tekona.k4.yml', 'tekona-4.0.sb3'].map(file =>
      copyFile(path.join(story, file), path.join(latest, file))),
    copyFile(path.join(pages, editionId, 'metadata.json'), path.join(latest, 'metadata.json')),
    cp(path.join(pages, galleryPath), path.join(latest, 'gallery'), {recursive: true}),
  ]);
}
