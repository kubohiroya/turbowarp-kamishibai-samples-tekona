import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { strFromU8, unzipSync } from "fflate";

import type { ScratchProject } from "@kubohiroya/turbowarp-kamishibai-work-tools/scratch-project";

const runtimePrefix = "kubohiroyakamishibai4_kubohiroyakamishibairuntime4__";

/** The definitions that belong under a document's settings hat, and their story keys. */
const settingsDefinitions = new Map([
  ["control", "controls"],
  ["titleScreen", "titleScreen"],
  ["ending", "ending"],
  ["viewport", "viewport"],
  ["asset", "assets"],
  ["cover", "cover"],
  ["textStyle", "textStyles"],
  ["variable", "variables"],
  ["loading", "loading"],
  ["recognition", "recognition"],
  ["actor", "actors"],
]);
const settingsKeys = new Set(settingsDefinitions.values());

/** Since App 4.0.119 every document keeps its settings and actors under its own settings hat. */
export function assertSettingsHats(project: ScratchProject): void {
  const hats = project.targets.flatMap((target) =>
    Object.values(target.blocks)
      .filter(({ opcode }) => opcode === `${runtimePrefix}embeddedYamlConfig`)
      .map((hat) => ({ target, hat })),
  );
  assert(hats.length > 0, "The story must keep its settings under a settings hat.");
  /** The definitions of a script body, including the ones inside "use this part" sections. */
  const body = (
    blocks: ScratchProject["targets"][number]["blocks"],
    start: string | null | undefined,
  ): { settings: number; other: number } => {
    const count = { settings: 0, other: 0 };
    for (let id = start; id; id = blocks[id]!.next) {
      const block = blocks[id]!;
      const name = block.opcode.slice(runtimePrefix.length);
      if (name === "yamlLineComment") continue;
      if (name === "useSection") {
        const inner = body(blocks, block.inputs?.SUBSTACK?.[1] as string | undefined);
        if (inner.settings && !inner.other) count.settings += inner.settings;
        else count.other++;
        continue;
      }
      const setting =
        settingsDefinitions.has(name) ||
        (name === "property" &&
          settingsKeys.has(JSON.parse(String(block.inputs?.PATH?.[1]?.[1] ?? "null"))?.[0]));
      if (setting) count.settings++;
      else count.other++;
    }
    return count;
  };
  const owners = new Set<unknown>();
  for (const { target, hat } of hats) {
    assert.equal(hat.topLevel, true);
    assert.equal(hat.parent, null);
    const reference = hat.fields?.DOCUMENT?.[0];
    assert(!owners.has(reference), "A document must have one settings hat.");
    owners.add(reference);
    assert.equal(
      Object.values(target.blocks).filter(
        ({ opcode, fields }) =>
          opcode === `${runtimePrefix}embeddedYaml` && fields?.DOCUMENT?.[0] === reference,
      ).length,
      1,
      "A settings hat must sit beside the script of its document.",
    );
    const { settings, other } = body(target.blocks, hat.next);
    assert(settings > 0, "A settings hat must hold its settings.");
    assert.equal(other, 0, "A settings hat must hold settings and actors only.");
  }
  for (const target of project.targets)
    for (const block of Object.values(target.blocks))
      if (block.opcode === `${runtimePrefix}embeddedYaml`)
        assert.equal(
          body(target.blocks, block.next).settings,
          0,
          "Settings and actors must be under the settings hat, not in the script.",
        );
}

/** Check the editable document shape without reimplementing the App's migration or DSL parser. */
export function assertEmbeddedYamlBlockSource(project: ScratchProject): void {
  const stage = project.targets.find((target) => target.isStage);
  assert(stage, "The migrated block source must keep its Stage.");
  const roots = Object.values(stage.blocks).filter(
    ({ opcode }) => opcode === `${runtimePrefix}embeddedYamlRoot`,
  );
  assert.equal(
    roots.length,
    1,
    "The migrated story must have one explicit embedded YAML root.",
  );
  assert.equal(
    project.targets
      .flatMap((target) => Object.values(target.blocks))
      .filter(({ opcode }) => opcode === `${runtimePrefix}embeddedYamlRoot`)
      .length,
    1,
    "The only root must belong to the Stage.",
  );
  const root = roots[0]!;
  assert.equal(root.parent, null);
  assert.equal(root.next, null);
  assert.equal(root.topLevel, true);
  assert.deepEqual(root.inputs ?? {}, {});
  assert.deepEqual(root.fields?.VERSION, ["4.0", null]);
  const reference = root.fields?.DOCUMENT?.[0];
  assert(typeof reference === "string" && reference.length > 0);
  const documents = Object.values(stage.blocks).filter(
    ({ opcode, fields }) =>
      opcode === `${runtimePrefix}embeddedYaml` &&
      fields?.DOCUMENT?.[0] === reference,
  );
  assert.equal(
    documents.length,
    1,
    "The root must refer to one named document containing the script.",
  );
  assert.equal(documents[0]!.parent, null);
  assert.equal(documents[0]!.topLevel, true);
  assert(
    typeof documents[0]!.next === "string",
    "The migrated script must keep its editable block body.",
  );
  assertSettingsHats(project);
  for (const target of project.targets) {
    for (const block of Object.values(target.blocks)) {
      assert(
        !/_(?:kamishibai|kamishibaiConfig|includeBlocks)$/u.test(block.opcode),
        "New sample artifacts must not contain retired script or configuration hats.",
      );
    }
  }
}

/** Use the pinned App's official migration command after the sample's asset materialization. */
export async function migrateEditableBlockSource(
  input: Uint8Array,
  { appRoot, entryFile }: { appRoot: string; entryFile: string },
): Promise<Buffer> {
  const directory = await mkdtemp(
    path.join(tmpdir(), "samples-embedded-yaml-"),
  );
  try {
    const inputPath = path.join(directory, "legacy.sb3");
    const outputPath = path.join(directory, "migrated.sb3");
    await writeFile(inputPath, input);
    const command = spawnSync(
      process.execPath,
      [
        path.join(appRoot, "bin/turbowarp-kamishibai.mjs"),
        "migrate-embedded-yaml",
        "--input",
        inputPath,
        "--output",
        outputPath,
        "--entry-file",
        entryFile,
        "--report",
        path.join(directory, "migration.json"),
      ],
      { cwd: appRoot, encoding: "utf8" },
    );
    if (command.error) throw command.error;
    assert.equal(
      command.status,
      0,
      `The pinned App migration failed.\n${command.stdout}${command.stderr}`,
    );
    const output = await readFile(outputPath);
    const before = unzipSync(input),
      after = unzipSync(output);
    assert.deepEqual(
      Object.keys(after).sort(),
      Object.keys(before).sort(),
      "Migration must preserve every archived asset.",
    );
    for (const [name, bytes] of Object.entries(before)) {
      if (name !== "project.json")
        assert.deepEqual(
          after[name],
          bytes,
          `Migration changed asset ${name}.`,
        );
    }
    const original = JSON.parse(
      strFromU8(before["project.json"]!),
    ) as ScratchProject;
    const migrated = JSON.parse(
      strFromU8(after["project.json"]!),
    ) as ScratchProject;
    assertEmbeddedYamlBlockSource(migrated);
    assert.equal(migrated.targets.length, original.targets.length);
    for (let index = 0; index < original.targets.length; index++) {
      const {
        blocks: _oldBlocks,
        comments: _oldComments,
        ...oldTarget
      } = original.targets[index]!;
      const {
        blocks: _newBlocks,
        comments: _newComments,
        ...newTarget
      } = migrated.targets[index]!;
      assert.deepEqual(
        newTarget,
        oldTarget,
        "Migration must preserve target media, variables and layout.",
      );
    }
    return output;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
