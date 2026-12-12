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
  const player = path.posix.join(publication.edition, 'stories', publication.story, 'web-4.0');
  const story = path.dirname(path.join(pages, player));
  const latest = path.join(pages, 'latest');
  const editionId = path.posix.basename(publication.edition);

  for (const file of ['index.html', path.posix.join(player, 'index.html')]) {
    assert((await stat(path.join(pages, file))).isFile(), `Missing public file ${file}`);
  }
  await Promise.all([
    mkdir(path.join(latest, 'web'), {recursive: true}),
    mkdir(path.join(latest, 'downloads'), {recursive: true}),
  ]);
  await Promise.all([
    writeFile(path.join(latest, 'index.html'), redirect('../', '真間の手児奈の作品ページを開く')),
    writeFile(path.join(latest, 'web/index.html'), redirect(`../../${player}/`, '真間の手児奈を再生する')),
    copyFile(path.join(story, 'tekona-blocks-4.0.sb3'), path.join(latest, 'downloads/blocks.sb3')),
    ...['LICENSES.md', 'tekona.k4.yml', 'tekona-4.0.sb3'].map(file =>
      copyFile(path.join(story, file), path.join(latest, file))),
    copyFile(path.join(pages, editionId, 'metadata.json'), path.join(latest, 'metadata.json')),
    cp(path.join(pages, galleryPath), path.join(latest, 'gallery'), {recursive: true}),
  ]);
}
