#!/usr/bin/env node
// Fails when a SkillHub registry entry differs from the bundled skill of the same id.
// registry/ is a copy of resources/skills/ that the app downloads from GitHub, and nothing
// updates it automatically, so an edited bundled skill would keep installing with its old
// instructions. Registry entries with no bundled skill are left alone.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";

const readJson = (filePath) => JSON.parse(fs.readFileSync(filePath, "utf8"));

/** Every way registry/ differs from resources/skills/ under `root`, one message each. */
export function findRegistryDrift(root) {
  const bundledPath = (id) => path.join(root, "resources", "skills", `${id}.json`);
  const registryDir = path.join(root, "registry", "skills");
  const errors = [];

  for (const file of fs
    .readdirSync(registryDir)
    .filter((name) => name.endsWith(".json"))
    .sort()) {
    const bundledFile = bundledPath(path.basename(file, ".json"));
    if (!fs.existsSync(bundledFile)) continue;
    const entry = readJson(path.join(registryDir, file));
    const bundled = readJson(bundledFile);
    const fields = [...new Set([...Object.keys(entry), ...Object.keys(bundled)])]
      .filter((key) => !isDeepStrictEqual(entry[key], bundled[key]))
      .sort();
    if (fields.length > 0) {
      errors.push(`registry/skills/${file}: ${fields.join(", ")} differs from resources/skills/`);
    }
  }

  for (const entry of readJson(path.join(root, "registry", "catalog.json")).skills || []) {
    if (!fs.existsSync(bundledPath(entry.id))) continue;
    const bundled = readJson(bundledPath(entry.id));
    // The same defaults scripts/generate-skill-catalog.ts writes.
    const expected = {
      description: bundled.description || "",
      version: bundled.metadata?.version || "1.0.0",
    };
    for (const [field, value] of Object.entries(expected)) {
      if (entry[field] !== value) {
        errors.push(
          `registry/catalog.json "${entry.id}": ${field} differs from resources/skills/${entry.id}.json`,
        );
      }
    }
  }

  return errors;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = findRegistryDrift(process.cwd());
  if (errors.length > 0) {
    console.error("[skills-registry] registry entries drifted from bundled skills:");
    for (const error of errors) console.error(`  - ${error}`);
    console.error(
      "Copy resources/skills/<id>.json to registry/skills/ and update version and updatedAt in the registry/catalog.json entry.",
    );
    process.exit(1);
  }
  console.log("[skills-registry] registry entries match bundled skills");
}
