/**
 * Open an embedded story as blocks: do for every document of the SB3 what the editor's
 * "Block view" does for one, so the work opens with its script and subtitles as blocks.
 *
 * The App has no command for this, so the conversion its editor uses is imported from the pinned
 * App. The embedded YAML stays the source of playback and is not changed: this step fails unless
 * the App reads exactly the same text back from the blocks.
 */
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

import {strFromU8, strToU8, unzipSync, zipSync} from 'fflate';

import {assertEmbeddedYamlBlockSource} from './migrate-embedded-yaml.ts';
import type {ScratchProject} from '@kubohiroya/turbowarp-kamishibai-work-tools/scratch-project';

interface RuntimeComponent {
  source: {text: string};
  sourceDocuments: {entryPath: string; files: Record<string, unknown>};
  editorViews?: {views?: Record<string, {activeKind?: string}>};
}

/** The runtime component that carries the embedded story. */
export function storyComponent(project: ScratchProject): RuntimeComponent {
  const component = project.extensionStorage?.kubohiroyakamishibai4?.components
    ?.kubohiroyakamishibairuntime4 as RuntimeComponent | undefined;
  assert(component?.sourceDocuments, 'The SB3 must embed its source documents.');
  return component;
}

/** Every document must open as script blocks; one left as YAML would look like a missing script. */
export function assertShownAsBlocks(project: ScratchProject): void {
  const {sourceDocuments, editorViews} = storyComponent(project);
  const kinds = Object.values(editorViews?.views ?? {}).map(({activeKind}) => activeKind);
  assert.deepEqual(kinds, Object.keys(sourceDocuments.files).map(() => 'schema-blocks'),
    'Every document of the story must open as blocks.');
  assertEmbeddedYamlBlockSource(project);
}

export async function showScriptAsBlocks(archive: Uint8Array, appRoot: string): Promise<Buffer> {
  const load = (name: string) => import(pathToFileURL(path.join(appRoot, 'dist/dsl4', name)).href);
  const [views, provider, graphs, identity, production, state] = await Promise.all([
    'embedded-yaml-graph-views.js', 'embedded-yaml-graph-provider.js', 'embedded-yaml-source-graph.js',
    'embedded-yaml-identity.js', 'production-source-frontend.js', 'embedded-yaml-view-state.js',
  ].map(load));
  const frontend = production.createDsl4ProductionSourceFrontend(
    JSON.parse(await readFile(path.join(appRoot, 'schema/dsl-4.schema.json'), 'utf8')),
    {localizedStoryEnabled: true},
  );
  const files = unzipSync(archive);
  const project = JSON.parse(strFromU8(files['project.json']!)) as ScratchProject;
  const before = structuredClone(storyComponent(project));
  const graph = graphs.readEmbeddedYamlSourceGraphRecord(before.sourceDocuments);
  const {project: converted} = await views.buildKamishibaiGraphProjectViewCandidate({
    project,
    source: graph.files[graph.entryPath].source,
    reference: {
      providerId: identity.kamishibaiEmbeddedYamlProviderId,
      documentId: graphs.sourceGraphDocumentId(graph, graph.entryPath),
    },
    request: {kind: identity.kamishibaiProjectSchemaRepresentation, direction: 'from-source'},
  }, {
    frontend,
    replaceSource: (candidate: unknown, id: string, source: string, related?: Record<string, string>) =>
      provider.replaceGraphDocumentSource(candidate, id, source, frontend, true, related),
  }) as {project: ScratchProject};
  // The App's own start check: it reads every block view back and compares it with the YAML.
  state.assertKamishibaiDocumentSourceReady(converted);
  assertShownAsBlocks(converted);
  const {editorViews: _views, ...after} = storyComponent(converted);
  const {editorViews: _none, ...unchanged} = before;
  assert.deepEqual(after, unchanged, 'Showing the script as blocks must not change the story.');
  files['project.json'] = strToU8(JSON.stringify(converted));
  return Buffer.from(zipSync(files, {mtime: new Date(1980, 0, 1)}));
}
