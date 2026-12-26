/**
 * Publish the recorded files as GitHub Releases, without anyone uploading a file.
 *
 * sb3-assets.json (the work's SB3 files) and site/previous-pages.json (the ZIP of each retired
 * edition) already record the name, size, SHA-256 and Release URL of every file. GitHub Actions
 * makes the files that are not published yet again: the SB3 files from this repository's sources
 * and the pinned App, the ZIPs from their `legacy/pages-*` snapshots. Only files that match their
 * records are uploaded, and a published file is never replaced.
 *
 * - `record`: record new local SB3 files and retired editions under the Releases to be created.
 * - `status`: list the recorded files that are not published yet. `--require-all` fails on any;
 *   in GitHub Actions it also writes the output `sb3` (whether an SB3 must be built).
 * - `inputs`: fetch what building the SB3 files needs: the App base and the published soundtrack.
 * - `check`: compare the rebuilt ZIPs to be published with their records; `--sb3` also compares
 *   every local SB3 file.
 * - `publish`: do the same, then create the Releases (GitHub Actions, on main).
 */
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {appendFile, mkdir, readFile, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

import {appBaseRelativePath, projectRoot, readAppRelease} from './app-dependency.ts';
import {
  archiveName, buildEditionArchive, pagesRepository, pendingPreviousEditions, readPreviousEditions,
  releaseTag, writePreviousEditions, type PreviousEdition,
} from './previous-pages.ts';
import {
  fetchSb3Assets, readSb3Manifest, recordSb3Assets, repository, type RunCommand,
} from './sb3-assets.ts';

const execFileAsync = promisify(execFile);
const runCommand: RunCommand = async (command, args) =>
  (await execFileAsync(command, [...args], {cwd: projectRoot, maxBuffer: 16 * 1024 * 1024})).stdout;

/** The published SB3 that the build takes the soundtrack from; the tracks are not in the repository. */
const soundtrackPath = 'stories/tekona/tekona-4.0.sb3';

export interface RecordedFile {
  kind: 'sb3' | 'archive';
  /** What the Release says about this file. */
  label: string;
  size: number;
  sha256: string;
  url: string;
  /** Make the file and return where it is. */
  make: () => Promise<string>;
}

interface PublishedAsset {name: string; size: number; digest?: string | null; browser_download_url: string}
interface Release {tag_name: string; draft: boolean; assets: PublishedAsset[]}

/** The tag and file name in a recorded Release URL. */
function releaseOf({url}: Pick<RecordedFile, 'url'>): {tag: string; name: string} {
  const prefix = `https://github.com/${repository}/releases/download/`;
  const [tag, name, ...rest] = url.startsWith(prefix) ? url.slice(prefix.length).split('/') : [];
  assert(tag && name && rest.length === 0, `${url} is not a Release file of this work.`);
  return {tag, name};
}

async function readRelease(tag: string, run: RunCommand): Promise<Release | undefined> {
  try {
    return JSON.parse(await run('gh', ['api', `repos/${repository}/releases/tags/${tag}`])) as Release;
  } catch (error) {
    // Any other failure must stop the job: it does not mean that the Release is missing.
    if (/HTTP 404/u.test((error as {stderr?: string}).stderr ?? '')) return undefined;
    throw error;
  }
}

export interface MissingRelease {tag: string; exists: boolean; files: RecordedFile[]}

/** The recorded files that are not published, by Release. A published file must match its record. */
export async function missingFiles(files: readonly RecordedFile[], run: RunCommand = runCommand): Promise<MissingRelease[]> {
  const byTag = Map.groupBy(files, (file) => releaseOf(file).tag);
  const missing: MissingRelease[] = [];
  for (const [tag, recorded] of byTag) {
    const release = await readRelease(tag, run);
    const absent = recorded.filter((file) => {
      const {name} = releaseOf(file);
      const asset = release?.assets.find((candidate) => candidate.name === name);
      if (!asset) return true;
      assert.equal(asset.size, file.size, `${tag}/${name}: the published size differs from its record.`);
      if (asset.digest) {
        assert.equal(asset.digest, `sha256:${file.sha256}`, `${tag}/${name}: the published file differs from its record.`);
      }
      return false;
    });
    if (absent.length > 0) missing.push({tag, exists: release !== undefined, files: absent});
  }
  return missing;
}

/** Make a recorded file and check it against its record. */
export async function makeVerified(file: RecordedFile): Promise<string> {
  const filename = await file.make();
  const {name} = releaseOf(file);
  assert.equal(path.basename(filename), name);
  const bytes = await readFile(filename);
  assert.deepEqual(
    {size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex')},
    {size: file.size, sha256: file.sha256},
    `${file.label} differs from its record.`,
  );
  return filename;
}

/** Verify every missing file of a Release before writing anything to that Release. */
export async function publishFiles(missing: readonly MissingRelease[], {target, run = runCommand}: {
  /** The commit a new tag points at. */
  target: string;
  run?: RunCommand;
}): Promise<void> {
  assert.match(target, /^[a-f0-9]{40}$/u);
  for (const {tag, exists, files} of missing) {
    const filenames: string[] = [];
    for (const file of files) filenames.push(await makeVerified(file));
    if (exists) {
      await run('gh', ['release', 'upload', tag, ...filenames, '--repo', repository]);
      continue;
    }
    const notes = [
      '記録したサイズと SHA-256 に一致することを確かめて、GitHub Actions が公開したファイルです。',
      '',
      ...files.map((file) => `- ${file.label}（${file.size} bytes、SHA-256 ${file.sha256}）`),
    ].join('\n');
    // gh publishes the Release only after every file is uploaded.
    await run('gh', ['release', 'create', tag, ...filenames, '--repo', repository, '--target', target,
      '--title', tag, '--latest=false', '--notes', notes]);
  }
}

async function buildFromSnapshot(edition: PreviousEdition) {
  await runCommand('git', ['fetch', '--quiet', '--depth', '1', 'origin',
    `+refs/heads/${edition.ref}:refs/remotes/origin/${edition.ref}`]);
  return buildEditionArchive({edition});
}

/** Every file that sb3-assets.json and site/previous-pages.json record. */
async function recordedFiles(): Promise<RecordedFile[]> {
  const sb3 = (await readSb3Manifest()).files.map((file): RecordedFile => ({
    kind: 'sb3', label: file.path, size: file.size, sha256: file.sha256, url: file.url,
    make: async () => path.join(projectRoot, file.path),
  }));
  const archives = (await readPreviousEditions()).flatMap((edition): RecordedFile[] => edition.archive ? [{
    kind: 'archive', label: edition.edition, size: edition.archive.size, sha256: edition.archive.sha256,
    url: edition.archive.url, make: async () => (await buildFromSnapshot(edition)).filename,
  }] : []);
  return [...sb3, ...archives];
}

/** Record the ZIP of each retired edition that has none, under the Release that Actions will create. */
async function recordPreviousEditions(date: Date): Promise<string[]> {
  const recorded: string[] = [];
  for (const edition of await pendingPreviousEditions()) {
    const {size, sha256} = await buildFromSnapshot(edition);
    const name = archiveName(edition.edition);
    const url = `https://github.com/${pagesRepository}/releases/download/${releaseTag([{name, sha256}], date)}/${name}`;
    await writePreviousEditions((await readPreviousEditions()).map((entry) =>
      entry.edition === edition.edition ? {...entry, archive: {name, size, sha256, url}} : entry));
    recorded.push(name);
  }
  return recorded;
}

/** Fetch the App base and the newest published SB3; build-tekona.ts checks both against its pins. */
async function fetchBuildInputs(): Promise<void> {
  const {version} = await readAppRelease();
  await fetchSb3Assets({paths: [appBaseRelativePath(version)]});
  const releases = JSON.parse(await runCommand('gh', ['api', `repos/${repository}/releases?per_page=100`])) as Release[];
  const asset = releases
    .filter((release) => !release.draft && release.tag_name.startsWith('sb3-'))
    .flatMap((release) => release.assets)
    .find(({name}) => name === path.basename(soundtrackPath));
  assert(asset, `No Release has ${path.basename(soundtrackPath)}.`);
  const response = await fetch(asset.browser_download_url, {signal: AbortSignal.timeout(120_000)});
  assert(response.ok, `Cannot download ${asset.browser_download_url} (HTTP ${response.status}).`);
  const filename = path.join(projectRoot, soundtrackPath);
  await mkdir(path.dirname(filename), {recursive: true});
  // Never replace an SB3 someone has just built.
  await writeFile(filename, Buffer.from(await response.arrayBuffer()), {flag: 'wx'});
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...options] = process.argv.slice(2);
  const known = {status: '--require-all', check: '--sb3'}[command ?? ''];
  assert(options.every((option) => option === known), `Unknown option: ${options.join(' ')}`);
  const names = (missing: readonly MissingRelease[]) =>
    missing.flatMap(({tag, files}) => files.map((file) => `${tag}/${releaseOf(file).name}`)).join('\n  ') || 'none';
  if (command === 'record') {
    const date = new Date();
    const sb3 = await recordSb3Assets({date});
    const recorded = [...(sb3?.files ?? []).map((file) => file.path), ...await recordPreviousEditions(date)];
    console.log(`Recorded:\n  ${recorded.join('\n  ') || 'none'}`);
  } else if (command === 'inputs') {
    await fetchBuildInputs();
  } else if (command === 'status' || command === 'check' || command === 'publish') {
    const files = await recordedFiles();
    const missing = await missingFiles(files);
    if (command === 'status') {
      if (process.env.GITHUB_OUTPUT) {
        const sb3 = missing.some((release) => release.files.some((file) => file.kind === 'sb3'));
        await appendFile(process.env.GITHUB_OUTPUT, `sb3=${sb3}\n`);
      }
      console.log(`Not published yet:\n  ${names(missing)}`);
      assert(!options.includes('--require-all') || missing.length === 0,
        'Wait until GitHub Actions has published these files.');
    } else if (command === 'check') {
      const checked = missing.flatMap((release) => release.files).filter(({kind}) => kind === 'archive');
      // SB3 files are compared even when they are published, so a rebuild is always tested.
      if (options.includes('--sb3')) checked.push(...files.filter(({kind}) => kind === 'sb3'));
      for (const file of checked) await makeVerified(file);
      console.log(`Match their records:\n  ${checked.map(({label}) => label).join('\n  ') || 'none to check'}`);
    } else {
      await publishFiles(missing, {target: (await runCommand('git', ['rev-parse', 'HEAD'])).trim()});
      console.log(`Published:\n  ${names(missing)}`);
    }
  } else {
    throw new Error(`Unknown command: ${command} (record, status, inputs, check, publish)`);
  }
}
