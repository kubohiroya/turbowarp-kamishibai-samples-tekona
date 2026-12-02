import {readFile, writeFile} from 'node:fs/promises';

import {cleanUpSb3Archive} from '@kubohiroya/sb3-toolchain';

/** Arrange scripts on the Stage and every sprite before the archive is distributed. */
export function arrangeSb3(archive: Uint8Array): Buffer {
  return Buffer.from(cleanUpSb3Archive(archive).archive);
}

/** Arrange a built archive before it is hashed, copied, or packaged for the Web. */
export async function arrangeSb3File(filename: string): Promise<void> {
  const archive = await readFile(filename);
  const arranged = arrangeSb3(archive);
  if (!archive.equals(arranged)) await writeFile(filename, arranged);
}
