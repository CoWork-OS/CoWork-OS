#!/usr/bin/env node

import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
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

const SERVER_DEPENDENCY_EXCLUDES = new Set(["@electron/rebuild", "electron", "electron-updater"]);
const REQUIRED_PATHS = [
  "bin/coworkd-node.js",
  "bin/coworkctl.js",
  "dist/daemon/daemon/main.js",
  "dist/web/index.html",
  "dist/web/web-manifest.json",
  "deploy/systemd/cowork-os-node.service",
  "deploy/systemd/cowork-os.env.example",
];

function prunePackageJsonForServer(pkg) {
  const serverPkg = {
    name: pkg.name,
    version: pkg.version,
    description: pkg.description,
    license: pkg.license,
    homepage: pkg.homepage,
    repository: pkg.repository,
    bugs: pkg.bugs,
    overrides: pkg.overrides,
    bundleDependencies: pkg.bundleDependencies,
    main: "dist/daemon/daemon/main.js",
    bin: {
      coworkctl: "bin/coworkctl.js",
      "coworkd-node": "bin/coworkd-node.js",
    },
    engines: pkg.engines,
    dependencies: {},
    optionalDependencies: pkg.optionalDependencies ?? {},
  };

  for (const [name, version] of Object.entries(pkg.dependencies ?? {})) {
    if (!SERVER_DEPENDENCY_EXCLUDES.has(name)) {
      serverPkg.dependencies[name] = version;
    }
  }

  return serverPkg;
}

async function writeInstallNotes(packageRoot, version) {
  const content = `# CoWork OS Linux Server Package

Version: ${version}

This package runs the Node-only headless daemon. It does not launch the desktop UI or require Xvfb.

Quick start:

\`\`\`bash
export COWORK_USER_DATA_DIR=/var/lib/cowork-os
export COWORK_IMPORT_ENV_SETTINGS=1
export OPENAI_API_KEY=your_key_here
node bin/coworkd-node.js --print-control-plane-token
\`\`\`

For an always-on service, use:

- deploy/systemd/cowork-os-node.service
- deploy/systemd/cowork-os.env.example

See docs/vps-linux.md and docs/self-hosting.md for full setup, SSH tunnel, and Control Plane instructions.
`;

  await fsp.writeFile(path.join(packageRoot, "INSTALL.md"), content);
}

async function assertRequiredBuildOutputs() {
  const missing = [];
  for (const relativePath of REQUIRED_PATHS) {
    if (!(await exists(path.join(ROOT, relativePath)))) {
      missing.push(relativePath);
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `Missing required files for Linux server package:\n${missing
        .map((item) => `  - ${item}`)
        .join("\n")}\nRun npm run build:web && npm run build:daemon && npm run build:connectors first.`,
    );
  }
}

async function main() {
  if (process.platform !== "linux" || process.arch !== "x64") {
    throw new Error(
      "Linux server packages must be built on linux x64 so native modules match the target.",
    );
  }

  await assertRequiredBuildOutputs();

  const pkg = JSON.parse(await fsp.readFile(path.join(ROOT, "package.json"), "utf8"));
  const version = pkg.version;
  const connectorPackageNames = getConnectorPackageNames(pkg);
  const packageName = `cowork-os-server-linux-x64-v${version}`;
  const tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "cowork-linux-server-package-"));
  const packageRoot = path.join(tempRoot, packageName);

  try {
    await fsp.mkdir(packageRoot, { recursive: true });

    await fsp.writeFile(
      path.join(packageRoot, "package.json"),
      `${JSON.stringify(prunePackageJsonForServer(pkg), null, 2)}\n`,
    );
    await copyIfPresent("package-lock.json", packageRoot);

    for (const relativePath of ["README.md", "CHANGELOG.md", "LICENSE"]) {
      await copyIfPresent(relativePath, packageRoot);
    }

    for (const relativePath of [
      "bin/coworkd-node.js",
      "bin/coworkctl.js",
      "dist/daemon",
      "dist/web",
      "deploy/systemd",
      "resources",
      "docs/vps-linux.md",
      "docs/self-hosting.md",
      "docs/node-daemon.md",
      "docs/remote-access.md",
    ]) {
      await copyIfPresent(relativePath, packageRoot);
    }
    await fsp.cp(
      path.join(ROOT, "build", "numbat"),
      path.join(packageRoot, "resources", "numbat"),
      {
        recursive: true,
        force: true,
        dereference: false,
      },
    );

    await copyConnectorRuntimeFiles(packageRoot, connectorPackageNames);
    await writeInstallNotes(packageRoot, version);

    await fsp.chmod(path.join(packageRoot, "bin", "coworkd-node.js"), 0o755);
    await fsp.chmod(path.join(packageRoot, "bin", "coworkctl.js"), 0o755);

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
      {
        cwd: packageRoot,
      },
    );
    run("npm", ["rebuild", "--ignore-scripts=false", "better-sqlite3", "node-pty"], {
      cwd: packageRoot,
    });

    await fsp.mkdir(RELEASE_DIR, { recursive: true });
    const tarballPath = path.join(RELEASE_DIR, `${packageName}.tar.gz`);
    const checksumPath = `${tarballPath}.sha256`;

    await fsp.rm(tarballPath, { force: true });
    await fsp.rm(checksumPath, { force: true });

    run("tar", ["-czf", tarballPath, "-C", tempRoot, packageName]);

    const checksum = await sha256File(tarballPath);
    await fsp.writeFile(checksumPath, `${checksum}  ${path.basename(tarballPath)}\n`);

    console.log(`[linux-server-package] Wrote ${tarballPath}`);
    console.log(`[linux-server-package] Wrote ${checksumPath}`);
  } finally {
    await fsp.rm(tempRoot, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(`[linux-server-package] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
