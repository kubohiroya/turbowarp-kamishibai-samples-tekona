import {copyFile, cp, mkdir} from 'node:fs/promises';
import path from 'node:path';

import {publishLatestPages} from './latest-pages.ts';

/** Publish latest/ with the routes Tekona published before the shared layout. */
export async function publishTekonaLatestPages(
  pages: string,
  publication: {edition: string; story: string},
  galleryPath: string,
): Promise<void> {
  const story = path.join(pages, publication.edition, 'stories', publication.story);
  const latest = await publishLatestPages(pages, `${publication.edition}/stories/${publication.story}`,
    ['tekona-4.0.sb3'], '真間の手児奈の作品ページを開く');
  await Promise.all([
    mkdir(path.join(latest, 'web'), {recursive: true}),
    mkdir(path.join(latest, 'downloads'), {recursive: true}),
  ]);
  await Promise.all([
    copyFile(path.join(story, 'web-4.0/index.html'), path.join(latest, 'web/index.html')),
    copyFile(path.join(story, 'tekona-blocks-4.0.sb3'), path.join(latest, 'downloads/blocks.sb3')),
    copyFile(path.join(pages, path.posix.basename(publication.edition), 'metadata.json'),
      path.join(latest, 'metadata.json')),
    cp(path.join(pages, galleryPath), path.join(latest, 'gallery'), {recursive: true}),
  ]);
}
