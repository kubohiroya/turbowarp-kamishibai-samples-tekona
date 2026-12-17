import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';

import {tekonaSourceModules} from './source-modules-core.js';

export {tekonaSourceModules};

export async function writeTekonaSourceModules(
  directory,
  source,
  switches = {},
  options,
) {
  await mkdir(directory, {recursive: true});
  for (const [filename, text] of Object.entries(tekonaSourceModules(source, 'tekona.k4.yml', switches, options))) {
    const file = path.join(directory, filename);
    await mkdir(path.dirname(file), {recursive: true});
    await writeFile(file, text);
  }
}

/** Count dedicated OFF sections that retain a pose block as their body. */
export function countDisabledPoseBlocks(project) {
  let count = 0;
  for (const target of project.targets) {
    for (const block of Object.values(target.blocks)) {
      if (!block.opcode.endsWith('_poseSteps') || !block.parent) continue;
      const parent = target.blocks[block.parent];
      const mode = parent?.fields?.ENABLED?.[0];
      if (parent?.opcode.endsWith('_useSection') && (mode === 'off' || String(mode).startsWith('constant:')))
        count++;
    }
  }
  return count;
}
