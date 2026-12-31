#!/usr/bin/env node

/**
 * Builds release/cowork-os-cli-linux-x64-v<version>.tar.gz: the `cowork` command with its own
 * Node.js, for machines where nothing else can be installed (containers, CI, evaluation runs).
 */

import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  copyConnectorRuntimeFiles,
  copyIfPresent,
  exists,
  getConnectorPackageNames,
  RELEASE_DIR,
  ROOT,
  run,
  sha256File,
} from "./linux-package-files.mjs";
import { useQaTemp } from "./qa/qa-temp.mjs";

useQaTemp();

/** Named by the CLI build, but only used by the desktop app and the browser host. */
const DESKTOP_ONLY_DEPENDENCIES = new Set([
  // With Electron installed, the CLI would run on it instead of the packaged Node.js.
  "electron",
  // The terminal dock. It is compiled on the build machine, which would tie the package to that
  // machine's glibc. The CLI loads it on first use only.
  "node-pty",
]);

/** Matches require("x"), require.resolve("x"), import("x"), nativeDynamicImport("x") and from "x". */
const IMPORT_PATTERN =
  /(?:\brequire(?:\.resolve)?|[iI]mport)\(\s*["']([^"'.][^"']*)["']|\bfrom\s+["']([^"'.][^"']*)["']/g;

/**
 * The declared dependencies that the built files import, also lazily. The rest of package.json
 * belongs to the renderer and the gateway.
 */
export async function selectCliDependencies(pkg, directories) {
  const declared = { ...pkg.dependencies, ...pkg.optionalDependencies };
  const selected = new Set();
  for (const directory of directories) {
    for (const entry of await fsp.readdir(directory, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.[cm]?js$/.test(entry.name)) continue;
      const source = await fsp.readFile(path.join(entry.parentPath, entry.name), "utf8");
      for (const match of source.matchAll(IMPORT_PATTERN)) {
        const parts = (match[1] ?? match[2]).split("/");
        const name = parts.slice(0, parts[0].startsWith("@") ? 2 : 1).join("/");
        if (declared[name] && !DESKTOP_ONLY_DEPENDENCIES.has(name)) selected.add(name);
      }
    }
  }
  return Object.fromEntries([...selected].sort().map((name) => [name, declared[name]]));
}

function cliPackageJson(pkg, dependencies) {
  return {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    license: pkg.license,
    homepage: pkg.homepage,
    repository: pkg.repository,
    bugs: pkg.bugs,
    overrides: pkg.overrides,
    main: "dist/cli/cli/main.js",
    bin: { cowork: "bin/cowork" },
    engines: pkg.engines,
    dependencies,
  };
}

const LAUNCHER = `#!/bin/sh
# Runs the CoWork CLI with the Node.js in this package, also through a symbolic link.
self=$(readlink -f -- "$0") || exit 1
root=$(dirname -- "$(dirname -- "$self")")
exec "$root/runtime/bin/node" "$root/bin/cowork-cli.js" "$@"
`;

/** The Node.js that runs this script. It matches the ABI the dependencies were installed for. */
async function copyNodeRuntime(packageRoot) {
  if (process.config.variables.node_shared) {
    throw new Error(
      "This Node.js needs a separate libnode, so it can't be packaged. Use a nodejs.org build.",
    );
  }
  const licensePath = path.join(path.dirname(path.dirname(process.execPath)), "LICENSE");
  if (!(await exists(licensePath))) {
    throw new Error(`Missing the Node.js license (${licensePath}). Use a nodejs.org build.`);
  }
  const runtime = path.join(packageRoot, "runtime");
  await fsp.mkdir(path.join(runtime, "bin"), { recursive: true });
  await fsp.copyFile(process.execPath, path.join(runtime, "bin", "node"));
  await fsp.chmod(path.join(runtime, "bin", "node"), 0o755);
  await fsp.copyFile(licensePath, path.join(runtime, "LICENSE"));
}

function installNotes(version) {
  return `# CoWork OS command line for Linux x64

Version: ${version}
Node.js: ${process.version} (included)

Needs glibc 2.34 or later (Ubuntu 22.04, Debian 12, RHEL 9). Nothing else has to be installed.
The Monty script tools and policies need glibc 2.38 (Ubuntu 24.04, Debian 13).

\`\`\`bash
export OPENAI_COMPATIBLE_API_KEY=your_key_here
bin/cowork providers configure openai-compatible --base-url https://example.com/v1 --model my-model
bin/cowork run "fix the failing test" --cwd /path/to/project
\`\`\`

\`bin/cowork\` can be linked from a folder on your PATH. Settings and tasks are stored in the
folder named by COWORK_USER_DATA_DIR, or in the default one for this user.

This package holds the command line only. The daemon and browser app are in the Linux server
package. Browser automation needs a browser that Playwright can start.

Documentation: docs/cli.md
`;
}

async function main() {
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error("The Linux CLI package must be built on linux x64: it includes Node.js.");
  }
  const cliDist = path.join(ROOT, "dist", "cli");
  if (!(await exists(path.join(cliDist, "cli", "direct-run.js")))) {
    throw new Error("Missing dist/cli. Run npm run build:cli first.");
  }

  const pkg = JSON.parse(await fsp.readFile(path.join(ROOT, "package.json"), "utf8"));
  const packageName = `cowork-os-cli-linux-x64-v${pkg.version}`;
  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "cowork-linux-cli-package-"));
  const packageRoot = path.join(tempRoot, packageName);

  try {
    await fsp.mkdir(packageRoot, { recursive: true });
    await copyConnectorRuntimeFiles(packageRoot, getConnectorPackageNames(pkg));
    const dependencies = await selectCliDependencies(pkg, [
      cliDist,
      path.join(packageRoot, "connectors"),
    ]);
    await fsp.writeFile(
      path.join(packageRoot, "package.json"),
      `${JSON.stringify(cliPackageJson(pkg, dependencies), null, 2)}\n`,
    );

    for (const relativePath of [
      "package-lock.json",
      "LICENSE",
      "bin/cowork-cli.js",
      "dist/cli",
      "resources/fonts",
      "resources/plugin-packs",
      "resources/skills",
      "docs/cli.md",
    ]) {
      if (!(await copyIfPresent(relativePath, packageRoot))) {
        throw new Error(`Missing ${relativePath}.`);
      }
    }
    await fsp.writeFile(path.join(packageRoot, "bin", "cowork"), LAUNCHER, { mode: 0o755 });
    await fsp.writeFile(path.join(packageRoot, "INSTALL.md"), installNotes(pkg.version));
    await copyNodeRuntime(packageRoot);

    // Every native dependency ships its Linux build, so no install script has to run.
    run(
      "npm",
      [
        "install",
        "--omit=dev",
        "--include=optional",
        "--ignore-scripts",
        "--no-audit",
        "--no-fund",
      ],
      { cwd: packageRoot },
    );
    if (await exists(path.join(packageRoot, "node_modules", "electron"))) {
      throw new Error("A dependency installed Electron, which the CLI would run on.");
    }

    await fsp.mkdir(RELEASE_DIR, { recursive: true });
    const tarballPath = path.join(RELEASE_DIR, `${packageName}.tar.gz`);
    await fsp.rm(tarballPath, { force: true });
    run("tar", [
      // Extracting as root must not leave files owned by the build machine's user.
      "--owner=0",
      "--group=0",
      "--numeric-owner",
      "-czf",
      tarballPath,
      "-C",
      tempRoot,
      packageName,
    ]);
    const checksum = await sha256File(tarballPath);
    await fsp.writeFile(`${tarballPath}.sha256`, `${checksum}  ${path.basename(tarballPath)}\n`);

    const size = ((await fsp.stat(tarballPath)).size / 1024 / 1024).toFixed(0);
    console.log(`[linux-cli-package] Wrote ${tarballPath} (${size} MB) and its .sha256`);
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`[linux-cli-package] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
