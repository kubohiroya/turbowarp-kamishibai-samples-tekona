import {access, copyFile, cp, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {parseSuitors} from '../site/ws40/js/suitors.js';

/** #61 が作成する求婚者設定（契約3）。 */
export const ws40SuitorsRelativePath = 'stories/tekona/ws40/suitors.json';

export interface StageWs40PortalOptions {
  projectRoot: string;
  /** turbowarp-kamishibai-samples-tekona パッケージのルート */
  packageRoot: string;
  outputDirectory: string;
}

export interface StagedWs40Portal {
  suitorsSource: 'package' | 'fixture';
  assets: string[];
}

async function exists(file: string) {
  return access(file).then(() => true, () => false);
}

/**
 * 40分WSポータル（site/ws40）を公開ディレクトリへ配置する。
 * 求婚者設定は #61 の suitors.json があればそれを、無ければ仮データを使い、参照する画像だけを複製する。
 */
export async function stageWs40Portal({projectRoot, packageRoot, outputDirectory}: StageWs40PortalOptions): Promise<StagedWs40Portal> {
  const site = path.join(projectRoot, 'site');
  await mkdir(outputDirectory, {recursive: true});
  await cp(path.join(site, 'ws40'), outputDirectory, {recursive: true});
  await Promise.all([
    copyFile(path.join(site, 'site-shell.css'), path.join(outputDirectory, 'site-shell.css')),
    copyFile(path.join(site, 'favicon.png'), path.join(outputDirectory, 'favicon.png')),
  ]);
  const packageSuitors = path.join(packageRoot, ws40SuitorsRelativePath);
  const suitorsSource = (await exists(packageSuitors)) ? 'package' : 'fixture';
  const suitorsFile = suitorsSource === 'package'
    ? packageSuitors
    : path.join(site, 'ws40/data/suitors.fixture.json');
  const text = await readFile(suitorsFile, 'utf8');
  const {suitors} = parseSuitors(JSON.parse(text));
  if (suitorsSource === 'package') await writeFile(path.join(outputDirectory, 'data/suitors.json'), text);
  // 画像のパスはパッケージ（packages/turbowarp-kamishibai-samples-tekona/）からの相対。kimeAsset などは台本の素材IDでパスではない。
  const assets = [...new Set(suitors.flatMap((suitor) =>
    [suitor.sourceImage, suitor.standImage, suitor.rejectedImage].filter((value): value is string => typeof value === 'string')))].sort();
  for (const asset of assets) {
    const normalized = path.posix.normalize(asset);
    if (path.posix.isAbsolute(normalized) || normalized.startsWith('../') || normalized !== asset) {
      throw new Error(`求婚者設定の画像パスが不正です: ${asset}`);
    }
    const target = path.join(outputDirectory, 'story-assets', normalized);
    await mkdir(path.dirname(target), {recursive: true});
    await copyFile(path.join(packageRoot, normalized), target);
  }
  return {suitorsSource, assets};
}
