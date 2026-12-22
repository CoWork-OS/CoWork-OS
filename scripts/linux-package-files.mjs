/** Steps shared by the Linux server package and the Linux command-line package. */

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const RELEASE_DIR = path.join(ROOT, "release");

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    stdio: options.stdio ?? "inherit",
    shell: process.platform === "win32",
  });

  if (result.error) throw result.error;
  if ((result.status ?? 1) !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status ?? 1}`);
  }

  return result;
}

export async function exists(targetPath) {
  try {
    await fsp.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

export async function copyIfPresent(fromRelative, toRoot) {
  const from = path.join(ROOT, fromRelative);
  if (!(await exists(from))) return false;
  await fsp.cp(from, path.join(toRoot, fromRelative), {
    recursive: true,
    force: true,
    dereference: false,
  });
  return true;
}

export function getConnectorPackageNames(pkg) {
  const buildConnectorsScript = pkg.scripts?.["build:connectors"];
  if (typeof buildConnectorsScript !== "string" || buildConnectorsScript.length === 0) {
    throw new Error(
      "Missing package.json scripts.build:connectors; cannot derive the connector package list.",
    );
  }

  const names = new Set();
  const connectorPattern = /connectors\/([^/\s"']+)\/tsconfig\.json/g;
  for (const match of buildConnectorsScript.matchAll(connectorPattern)) {
    names.add(match[1]);
  }

  if (names.size === 0) {
    throw new Error(
      "Could not derive connector package list from package.json scripts.build:connectors.",
    );
  }

  return [...names].sort();
}

export async function copyConnectorRuntimeFiles(toRoot, connectorPackageNames) {
  const connectorsRoot = path.join(ROOT, "connectors");
  if (!(await exists(connectorsRoot))) {
    throw new Error("Missing connectors directory. Run npm run build:connectors first.");
  }

  const missing = [];
  for (const connectorName of connectorPackageNames) {
    const connectorRoot = path.join(connectorsRoot, connectorName);
    const packageJsonPath = path.join(connectorRoot, "package.json");
    const distIndexPath = path.join(connectorRoot, "dist", "index.js");

    if (!(await exists(packageJsonPath))) {
      missing.push(`${connectorName}/package.json`);
    }
    if (!(await exists(distIndexPath))) {
      missing.push(`${connectorName}/dist/index.js`);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required connector runtime files:\n${missing
        .map((item) => `  - connectors/${item}`)
        .join("\n")}\nRun npm run build:connectors first.`,
    );
  }

  for (const connectorName of connectorPackageNames) {
    const connectorRoot = path.join(connectorsRoot, connectorName);
    const targetRoot = path.join(toRoot, "connectors", connectorName);
    for (const name of ["dist", "README.md", "package.json"]) {
      const source = path.join(connectorRoot, name);
      if (await exists(source)) {
        await fsp.cp(source, path.join(targetRoot, name), {
          recursive: true,
          force: true,
          dereference: false,
        });
      }
    }
  }
}

export async function sha256File(filePath) {
  const hash = createHash("sha256");
  const stream = fs.createReadStream(filePath);
  for await (const chunk of stream) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}
