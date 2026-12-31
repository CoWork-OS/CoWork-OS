import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { findRegistryDrift } from "./validate-skills-registry.mjs";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const skill = {
  id: "demo",
  description: "Demo skill",
  prompt: "Use model-b.",
  metadata: { version: "1.1.0", routing: { useWhen: "Asked for a demo" } },
};
const catalogEntry = { id: "demo", description: "Demo skill", version: "1.1.0" };

function drift(t, { bundled = [skill], registry = [skill], catalog = [catalogEntry] }) {
  const root = mkdtempSync(path.join(os.tmpdir(), "skills-registry-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (relativePath, value) => {
    const file = path.join(root, relativePath);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify(value));
  };
  mkdirSync(path.join(root, "registry", "skills"), { recursive: true });
  for (const entry of bundled) write(`resources/skills/${entry.id}.json`, entry);
  for (const entry of registry) write(`registry/skills/${entry.id}.json`, entry);
  write("registry/catalog.json", { version: 1, skills: catalog });
  return findRegistryDrift(root);
}

test("accepts matching copies and registry-only skills", (t) => {
  const community = { id: "community", description: "Not bundled", prompt: "Hi" };
  assert.deepEqual(
    drift(t, {
      registry: [skill, community],
      catalog: [catalogEntry, { id: "community", description: "Other", version: "3.0.0" }],
    }),
    [],
  );
});

test("reports an old prompt even when the description still matches", (t) => {
  assert.deepEqual(drift(t, { registry: [{ ...skill, prompt: "Use model-a." }] }), [
    "registry/skills/demo.json: prompt differs from resources/skills/",
  ]);
});

test("reports nested changes and fields only one copy has", (t) => {
  const copy = { ...skill, metadata: { ...skill.metadata, routing: {} }, icon: "x" };
  assert.deepEqual(drift(t, { registry: [copy] }), [
    "registry/skills/demo.json: icon, metadata differs from resources/skills/",
  ]);
});

test("reports an old catalog version and description", (t) => {
  assert.deepEqual(
    drift(t, { catalog: [{ ...catalogEntry, version: "1.0.0", description: "Old" }] }),
    [
      'registry/catalog.json "demo": description differs from resources/skills/demo.json',
      'registry/catalog.json "demo": version differs from resources/skills/demo.json',
    ],
  );
});

test("expects catalog version 1.0.0 for a bundled skill without a version", (t) => {
  const unversioned = { ...skill, metadata: {} };
  const options = { bundled: [unversioned], registry: [unversioned] };
  assert.equal(drift(t, options).length, 1);
  assert.deepEqual(drift(t, { ...options, catalog: [{ ...catalogEntry, version: "1.0.0" }] }), []);
});

test("the repository's registry matches its bundled skills", () => {
  assert.deepEqual(findRegistryDrift(fileURLToPath(new URL("../..", import.meta.url))), []);
});
