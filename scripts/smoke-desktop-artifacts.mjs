#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { constants as fsConstants, readFileSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { waitForFirstWindow } from "./qa/desktop-smoke-readiness.mjs";
import { useQaTemp } from "./qa/qa-temp.mjs";

useQaTemp();

const ROOT = path.resolve(import.meta.dirname, "..");
const DEFAULT_RELEASE_DIR = path.join(ROOT, "release");
const MIN_DMG_BYTES = 50 * 1024 * 1024;
const MIN_EXE_BYTES = 100 * 1024 * 1024;
const MIN_LINUX_PACKAGE_BYTES = 100 * 1024 * 1024;
const MAC_LAUNCH_MS = 60_000;
const LINUX_LAUNCH_MS = 60_000;
const LINUX_INSTALL_DIR = "/opt/CoWork OS";
const LINUX_COMMAND = "/usr/bin/cowork-os";
const LINUX_DESKTOP_ENTRY = "/usr/share/applications/cowork-os.desktop";
// Ubuntu 22.04, the oldest system the packages support. Compiling a native module on a newer
// one can raise what it needs.
const LINUX_MAX_VERSIONS = { GLIBC: [2, 35], GLIBCXX: [3, 4, 30] };
// No single tool call may outlive this; a hung one would otherwise run to the job timeout.
const COMMAND_TIMEOUT_MS = 10 * 60_000;
const WINDOWS_LAUNCH_MS = 20_000;
const PLATFORM_SUPPORT = JSON.parse(
  readFileSync(path.join(ROOT, "src", "shared", "platform-support.json"), "utf8"),
);

function parseArgs(argv) {
  const args = {
    platform: "auto",
    releaseDir: DEFAULT_RELEASE_DIR,
    expectedVersion: undefined,
    skipLaunch: false,
    allowUnsigned: false,
    mockKeychain: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "--skip-launch") {
      args.skipLaunch = true;
      continue;
    }
    if (arg === "--allow-unsigned") {
      args.allowUnsigned = true;
      continue;
    }
    if (arg === "--mock-keychain") {
      args.mockKeychain = true;
      continue;
    }
    if (arg === "--platform" && argv[i + 1]) {
      args.platform = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--platform=")) {
      args.platform = arg.slice("--platform=".length);
      continue;
    }
    if (arg === "--release-dir" && argv[i + 1]) {
      args.releaseDir = path.resolve(argv[i + 1]);
      i += 1;
      continue;
    }
    if (arg.startsWith("--release-dir=")) {
      args.releaseDir = path.resolve(arg.slice("--release-dir=".length));
      continue;
    }
    if (arg === "--expected-version" && argv[i + 1]) {
      args.expectedVersion = argv[i + 1];
      i += 1;
      continue;
    }
    if (arg.startsWith("--expected-version=")) {
      args.expectedVersion = arg.slice("--expected-version=".length);
    }
  }

  return args;
}

function usage() {
  console.log(`Usage: node scripts/smoke-desktop-artifacts.mjs [options]

Options:
  --platform=auto|mac|win|linux  Artifact type to smoke test. Default: auto. Linux installs the
                                .deb where dpkg is present and the .rpm elsewhere, as root or
                                with passwordless sudo, and needs xvfb-run.
  --release-dir=<path>          Release artifact directory. Default: ./release.
  --expected-version=<version>  Expected app/package version. Default: package.json version.
  --skip-launch                 Windows and Linux: install/uninstall without launch hold.
  --allow-unsigned              macOS only: accept a valid ad hoc signed app bundle.
  --mock-keychain               macOS only: launch with --use-mock-keychain, for hosts where
                                nobody can answer a Keychain access prompt (CI runners).
  --help                        Show this help.
`);
}

function normalizePlatform(value) {
  const raw = String(value || "auto")
    .trim()
    .toLowerCase();
  if (raw === "auto") {
    if (process.platform === "darwin") return "mac";
    if (process.platform === "win32") return "win";
    if (process.platform === "linux") return "linux";
    throw new Error("Desktop artifact smoke tests only run on macOS, Windows or Linux.");
  }
  if (["mac", "macos", "darwin"].includes(raw)) return "mac";
  if (["win", "windows", "win32"].includes(raw)) return "win";
  if (raw === "linux") return "linux";
  throw new Error(`Unsupported platform: ${value}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    encoding: options.encoding ?? "utf8",
    stdio: options.stdio ?? "pipe",
    shell: options.shell ?? process.platform === "win32",
    timeout: options.timeoutMs ?? COMMAND_TIMEOUT_MS,
  });

  if (!options.quiet && result.stdout) process.stdout.write(result.stdout);
  if (!options.quiet && result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if ((result.status ?? 1) !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed with exit code ${result.status ?? 1}`);
  }
  return result;
}

function runStatus(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? ROOT,
    env: options.env ?? process.env,
    encoding: options.encoding ?? "utf8",
    stdio: "pipe",
    shell: options.shell ?? process.platform === "win32",
    timeout: options.timeoutMs ?? COMMAND_TIMEOUT_MS,
  });

  if (result.error) throw result.error;
  return {
    status: result.status ?? 1,
    stdout: String(result.stdout || ""),
    stderr: String(result.stderr || ""),
  };
}

async function listFiles(dir) {
  const names = await fs.readdir(dir);
  const entries = await Promise.all(
    names.map(async (name) => {
      const fullPath = path.join(dir, name);
      const stat = await fs.stat(fullPath);
      return stat.isFile() ? { name, fullPath, size: stat.size } : null;
    }),
  );
  return entries.filter(Boolean);
}

async function findSingleFile(releaseDir, predicate, label) {
  const files = await listFiles(releaseDir);
  const matches = files.filter(predicate).sort((a, b) => b.name.localeCompare(a.name));
  if (matches.length === 0) {
    throw new Error(`No ${label} found in ${releaseDir}`);
  }
  if (matches.length > 1) {
    throw new Error(`Expected one ${label}, found: ${matches.map((file) => file.name).join(", ")}`);
  }
  return matches[0];
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function findSingleVersionedFile(releaseDir, predicate, label, expectedVersion) {
  const versionPattern = new RegExp(
    `(^|[^0-9A-Za-z])${escapeRegex(expectedVersion)}([^0-9A-Za-z]|$)`,
  );
  return findSingleFile(
    releaseDir,
    (file) => predicate(file) && versionPattern.test(file.name),
    `${label} for version ${expectedVersion}`,
  );
}

function readPackageVersion() {
  return JSON.parse(
    spawnSync(process.execPath, ["-p", "JSON.stringify(require('./package.json').version)"], {
      cwd: ROOT,
      encoding: "utf8",
    }).stdout,
  );
}

function assertHostPlatform(platform) {
  if (platform === "mac" && process.platform !== "darwin") {
    throw new Error("macOS DMG smoke test must run on macOS.");
  }
  if (platform === "win" && process.platform !== "win32") {
    throw new Error("Windows installer smoke test must run on Windows.");
  }
  if (platform === "linux" && process.platform !== "linux") {
    throw new Error("Linux package smoke test must run on Linux.");
  }
}

function validateUpdaterMetadata(releaseDir) {
  run(process.execPath, ["scripts/release-artifact-names.mjs", "--check", "--dir", releaseDir]);
}

function normalizeMacMachO(buffer) {
  if (process.platform !== "darwin" || buffer.readUInt32LE(0) !== 0xfeedfacf) return;
  const commandCount = buffer.readUInt32LE(16);
  let offset = 32;
  for (let index = 0; index < commandCount; index += 1) {
    const command = buffer.readUInt32LE(offset);
    const commandSize = buffer.readUInt32LE(offset + 4);
    if (
      command === 0x19 &&
      buffer.toString("ascii", offset + 8, offset + 24).startsWith("__LINKEDIT")
    ) {
      buffer.fill(0, offset + 32, offset + 40);
      buffer.fill(0, offset + 48, offset + 56);
    }
    if (commandSize < 8) break;
    offset += commandSize;
  }
}

async function sha256File(filePath) {
  let hashPath = filePath;
  let temporaryDir;
  if (process.platform === "darwin") {
    temporaryDir = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-numbat-hash-"));
    const unsignedCopy = path.join(temporaryDir, path.basename(filePath));
    await fs.copyFile(filePath, unsignedCopy);
    const result = runStatus("codesign", ["--remove-signature", unsignedCopy], {
      shell: false,
    });
    if (result.status === 0) hashPath = unsignedCopy;
  }

  const hash = createHash("sha256");
  try {
    const data = await fs.readFile(hashPath);
    if (process.platform === "darwin") normalizeMacMachO(data);
    hash.update(data);
    return hash.digest("hex");
  } finally {
    if (temporaryDir) await fs.rm(temporaryDir, { recursive: true, force: true });
  }
}

async function validateNumbatRuntime(resourcesRoot, targetKey) {
  const numbatRoot = path.join(resourcesRoot, "numbat");
  const manifestPath = path.join(numbatRoot, "manifest.json");
  const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  const target = manifest.targets?.[targetKey];
  if (!target?.path || !target.sha256) {
    throw new Error(`Packaged Numbat manifest has no target ${targetKey}`);
  }

  const resolvedRoot = path.resolve(numbatRoot);
  const binaryPath = path.resolve(numbatRoot, target.path);
  if (binaryPath !== resolvedRoot && !binaryPath.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Packaged Numbat target escapes its resource directory");
  }
  await fs.access(binaryPath, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
  const actualSha256 = await sha256File(binaryPath);
  if (actualSha256.toLowerCase() !== String(target.sha256).toLowerCase()) {
    throw new Error(
      `Packaged Numbat checksum mismatch: expected ${target.sha256}, got ${actualSha256}`,
    );
  }

  for (const relativePath of ["NOTICE.md", "LICENSE.Numbat.txt", "rules/cowork-recommended"]) {
    await fs.access(path.join(numbatRoot, relativePath));
  }
  const version = run(binaryPath, ["version"], { shell: false, quiet: true });
  const expectedVersion = `numbat ${manifest.version} (schema ${manifest.schemaVersion})`;
  if (String(version.stdout || "").trim() !== expectedVersion) {
    throw new Error(`Unexpected packaged Numbat version output: ${version.stdout || ""}`);
  }
  run(
    binaryPath,
    ["rules", "check", "--rules-dir", path.join(numbatRoot, "rules", "cowork-recommended")],
    { shell: false, quiet: true },
  );
}

/** The desktop driver is the pinned build, starts here and brings its licences. */
async function validateLinuxDesktopDriver(resourcesRoot, targetKey) {
  const driverRoot = path.join(resourcesRoot, "linux-desktop-driver");
  const release = JSON.parse(
    await fs.readFile(path.join(ROOT, "src", "shared", "linux-desktop-driver.json"), "utf8"),
  );
  const driver = path.join(driverRoot, "cua-driver");
  await fs.access(driver, fsConstants.X_OK);
  const expected = release.targets[targetKey]?.binarySha256;
  const actual = await sha256File(driver);
  if (!expected || actual.toLowerCase() !== expected) {
    throw new Error(`Packaged desktop driver checksum mismatch: expected ${expected}, got ${actual}`);
  }
  for (const name of ["LICENSE", "THIRD_PARTY_NOTICES.md"]) {
    await fs.access(path.join(driverRoot, name));
  }
  const version = run(driver, ["--version"], { shell: false, quiet: true });
  if (!String(version.stdout || "").includes(release.version)) {
    throw new Error(`Unexpected packaged desktop driver version: ${version.stdout || ""}`);
  }
}

/**
 * The database workers (async SQLite plan, DB7: on by default) load from the app archive,
 * and better-sqlite3's native binary must be unpacked beside it for a worker to open.
 */
async function validateDatabaseWorkerAssets(resourcesRoot, targetKey) {
  const { listPackage } = await import("@electron/asar");
  const archive = path.join(resourcesRoot, "app.asar");
  const entries = new Set(listPackage(archive).map((entry) => entry.split(path.sep).join("/")));
  const workers = [
    "/dist/electron/electron/database/async/database-worker.js",
    "/dist/electron/electron/database/fts-worker.js",
    "/dist/electron/electron/database/schema-bootstrap-worker.js",
    "/dist/web/index.html",
    "/dist/web/web-manifest.json",
  ];
  const missing = workers.filter((entry) => !entries.has(entry));
  if (missing.length > 0) {
    throw new Error(`Required runtime assets missing from ${archive}: ${missing.join(", ")}`);
  }
  if (![...entries].some((entry) => /^\/dist\/web\/assets\/.*\.js$/.test(entry))) {
    throw new Error(`Browser JavaScript asset missing from ${archive}`);
  }
  // The module ships per-platform prebuilds, or a local build when rebuilt from source.
  const moduleRoot = path.join(
    resourcesRoot,
    "app.asar.unpacked",
    "node_modules",
    "better-sqlite3",
  );
  const candidates = [
    path.join(moduleRoot, "prebuilds", `${targetKey}.node`),
    path.join(moduleRoot, "build", "Release", "better_sqlite3.node"),
  ];
  const present = await Promise.all(
    candidates.map((file) =>
      fs.access(file).then(
        () => true,
        () => false,
      ),
    ),
  );
  if (!present.some(Boolean)) {
    throw new Error(
      `better-sqlite3 native binary for ${targetKey} is not unpacked: ${candidates.join(", ")}`,
    );
  }
}

/** A disposable profile for launch smokes: a packaged launch must never open the user's. */
async function disposableProfile() {
  return fs.mkdtemp(path.join(os.tmpdir(), "cowork-desktop-smoke-profile-"));
}

async function assertNoRetiredHealthBridge(resourcesRoot) {
  const bridgePath = path.join(resourcesRoot, "healthkit-bridge");
  try {
    await fs.access(bridgePath);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }
  throw new Error(`Retired HealthKit bridge is still packaged: ${bridgePath}`);
}

async function walkDirs(dir, predicate, maxDepth = 3) {
  const results = [];
  async function visit(current, depth) {
    if (depth > maxDepth) return;
    const entries = await fs.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (predicate(fullPath, entry.name)) {
          results.push(fullPath);
        } else {
          await visit(fullPath, depth + 1);
        }
      }
    }
  }
  await visit(dir, 0);
  return results;
}

function plistValue(plistPath, key) {
  const result = run("/usr/libexec/PlistBuddy", ["-c", `Print:${key}`, plistPath], {
    stdio: "pipe",
    shell: false,
    quiet: true,
  });
  return String(result.stdout || "").trim();
}

function summarizeCommandOutput(result) {
  return [result.stdout, result.stderr].filter(Boolean).join("\n").trim();
}

function assertMacCodeSignature(appPath, allowUnsigned) {
  const verify = runStatus("codesign", ["--verify", "--deep", "--strict", "--verbose=2", appPath], {
    shell: false,
  });
  if (verify.status !== 0) {
    throw new Error(
      `macOS app bundle has an invalid code signature:\n${summarizeCommandOutput(verify)}`,
    );
  }

  const display = runStatus("codesign", ["-dvvv", appPath], { shell: false });
  const details = summarizeCommandOutput(display);
  if (display.status !== 0) {
    throw new Error(`Failed to inspect macOS app code signature:\n${details}`);
  }

  const entitlements = runStatus("codesign", ["-d", "--entitlements", ":-", appPath], {
    shell: false,
  });
  const entitlementDetails = summarizeCommandOutput(entitlements);
  if (/com\.apple\.developer\.healthkit/.test(entitlementDetails)) {
    throw new Error("Retired HealthKit entitlement is still present in the macOS app");
  }

  const isAdHoc = /\bSignature=adhoc\b/.test(details);
  const teamMatch = details.match(/^TeamIdentifier=(.+)$/m);
  const teamIdentifier = teamMatch?.[1]?.trim();
  const hasTeamIdentifier = Boolean(teamIdentifier && teamIdentifier !== "not set");

  if (allowUnsigned) {
    if (!isAdHoc) {
      throw new Error("Expected an unsigned macOS app to be ad hoc signed, but it was not.");
    }
    if (/com\.apple\.developer\./.test(entitlementDetails)) {
      throw new Error(
        `Unsigned macOS app contains restricted developer entitlements:\n${entitlementDetails}`,
      );
    }
    console.log("[desktop-smoke] macOS app is validly ad hoc signed for unsigned distribution.");
    return;
  }

  if (isAdHoc || !hasTeamIdentifier) {
    throw new Error(
      "macOS app is not Developer ID signed. Re-run with --allow-unsigned only for unsigned fallback artifacts.",
    );
  }

  const gatekeeper = runStatus("spctl", ["-a", "-vv", appPath], { shell: false });
  if (gatekeeper.status !== 0) {
    throw new Error(`macOS Gatekeeper assessment failed:\n${summarizeCommandOutput(gatekeeper)}`);
  }
}

async function smokeLaunchMac(executablePath, mockKeychain) {
  // A fresh profile creates the secrets data key in the Keychain before the first window.
  // On a CI runner nobody can answer that access prompt, so the launch would wait forever.
  const args = mockKeychain ? ["--use-mock-keychain"] : [];
  await launchToFirstWindow(executablePath, args, MAC_LAUNCH_MS);
}

/** Start the installed app in a disposable profile, wait for its window, then stop it. */
async function launchToFirstWindow(command, args, timeoutMs, whileRunning) {
  const profile = await disposableProfile();
  const child = spawn(command, args, {
    env: {
      ...process.env,
      COWORK_DESKTOP_SMOKE: "1",
      COWORK_USER_DATA_DIR: profile,
    },
    stdio: ["ignore", "pipe", "pipe"],
    // Its own process group, so stopping it also stops the helpers. A renderer helper
    // outliving a killed main process kept these pipes open, and the smoke never exited.
    detached: true,
  });
  const signalApp = (signal) => {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // The group is already gone.
    }
  };

  try {
    console.log(`[desktop-smoke] Launching ${[command, ...args].join(" ")}`);
    await waitForFirstWindow(child, timeoutMs);
    await whileRunning?.();
    console.log("[desktop-smoke] First window loaded; stopping the app.");
  } finally {
    const waitForExit = (timeoutMs) =>
      new Promise((resolve) => {
        if (child.exitCode !== null || child.signalCode !== null) return resolve(true);
        const onExit = () => {
          clearTimeout(timer);
          resolve(true);
        };
        const timer = setTimeout(() => {
          child.off("exit", onExit);
          resolve(false);
        }, timeoutMs);
        child.once("exit", onExit);
      });
    if (child.pid) {
      if (child.exitCode === null && child.signalCode === null) {
        signalApp("SIGTERM");
        await waitForExit(5000);
      }
      signalApp("SIGKILL");
      await waitForExit(2000);
    }
    child.stdout?.destroy();
    child.stderr?.destroy();
    await fs.rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function smokeMac({ releaseDir, expectedVersion, allowUnsigned, mockKeychain }) {
  const dmg = await findSingleVersionedFile(
    releaseDir,
    (file) => file.name.endsWith(".dmg") && !file.name.endsWith(".blockmap"),
    "macOS DMG",
    expectedVersion,
  );
  if (dmg.size < MIN_DMG_BYTES) {
    throw new Error(`DMG is unexpectedly small: ${dmg.size} bytes (${dmg.name})`);
  }

  validateUpdaterMetadata(releaseDir);

  const zip = await findSingleVersionedFile(
    releaseDir,
    (file) => file.name.endsWith(".zip"),
    "macOS ZIP",
    expectedVersion,
  );
  const retiredZipEntries = runStatus("unzip", ["-Z1", zip.fullPath, "*/healthkit-bridge/*"], {
    shell: false,
    quiet: true,
  });
  if (retiredZipEntries.status === 0 && String(retiredZipEntries.stdout || "").trim()) {
    throw new Error(`Retired HealthKit bridge is still present in macOS ZIP: ${zip.name}`);
  }
  if (retiredZipEntries.status !== 11 && retiredZipEntries.status !== 0) {
    throw new Error(`Could not inspect macOS ZIP for retired HealthKit bridge: ${zip.name}`);
  }

  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-mac-dmg-smoke-"));
  const mountPoint = path.join(tempRoot, "mount");
  await fs.mkdir(mountPoint, { recursive: true });
  let mounted = false;
  try {
    run("hdiutil", ["attach", dmg.fullPath, "-readonly", "-nobrowse", "-mountpoint", mountPoint], {
      shell: false,
    });
    mounted = true;

    const apps = await walkDirs(mountPoint, (_fullPath, name) => name.endsWith(".app"), 2);
    if (apps.length !== 1) {
      throw new Error(`Expected one .app inside DMG, found: ${apps.join(", ") || "none"}`);
    }

    const appPath = apps[0];
    const plistPath = path.join(appPath, "Contents", "Info.plist");
    const executableName = plistValue(plistPath, "CFBundleExecutable");
    const bundleVersion = plistValue(plistPath, "CFBundleShortVersionString");
    const bundleIdentifier = plistValue(plistPath, "CFBundleIdentifier");
    const minimumSystemVersion = plistValue(plistPath, "LSMinimumSystemVersion");
    if (bundleVersion !== expectedVersion) {
      throw new Error(`Expected macOS app version ${expectedVersion}, found ${bundleVersion}`);
    }
    if (bundleIdentifier !== "com.cowork-os.app") {
      throw new Error(
        `Expected macOS bundle identifier com.cowork-os.app, found ${bundleIdentifier}`,
      );
    }
    if (minimumSystemVersion !== PLATFORM_SUPPORT.macos.minimumProductVersion) {
      throw new Error(
        `Expected LSMinimumSystemVersion ${PLATFORM_SUPPORT.macos.minimumProductVersion}, found ${minimumSystemVersion}`,
      );
    }
    // macOS reads the light and dark app icons from this catalog; without it every Mac shows one.
    if (plistValue(plistPath, "CFBundleIconName") !== "AppIcon") {
      throw new Error("Expected CFBundleIconName AppIcon in the packaged app");
    }
    await fs.access(path.join(appPath, "Contents", "Resources", "Assets.car"));

    const executablePath = path.join(appPath, "Contents", "MacOS", executableName);
    await fs.access(executablePath, fsConstants.X_OK);
    await validateNumbatRuntime(
      path.join(appPath, "Contents", "Resources"),
      `darwin-${process.arch}`,
    );
    await validateDatabaseWorkerAssets(
      path.join(appPath, "Contents", "Resources"),
      `darwin-${process.arch}`,
    );
    await assertNoRetiredHealthBridge(path.join(appPath, "Contents", "Resources"));
    assertMacCodeSignature(appPath, allowUnsigned);
    await smokeLaunchMac(executablePath, mockKeychain);
    console.log(`[desktop-smoke] macOS DMG passed: ${dmg.name} (${path.basename(appPath)})`);
  } finally {
    if (mounted) {
      try {
        console.log(`[desktop-smoke] Detaching ${mountPoint}`);
        run("hdiutil", ["detach", mountPoint, "-force"], { shell: false });
      } catch (error) {
        console.warn(`[desktop-smoke] Failed to detach ${mountPoint}: ${error.message}`);
      }
    }
    await fs.rm(tempRoot, { recursive: true, force: true });
  }

  await smokeMacInstaller({ releaseDir, zip, expectedVersion });
}

// The terminal installer (scripts/install-macos.sh) is the documented way to
// install without the Gatekeeper dialog, so each build's ZIP must install
// through it: valid signature after extraction, right version, and no
// com.apple.quarantine on the result.
async function smokeMacInstaller({ releaseDir, zip, expectedVersion }) {
  const metadataPath = path.join(releaseDir, "latest-mac.yml");
  await fs.access(metadataPath);
  const installRoot = await fs.mkdtemp(path.join(os.tmpdir(), "cowork-mac-install-smoke-"));
  try {
    console.log(`[desktop-smoke] Installing ${zip.name} with the terminal installer`);
    // /bin/bash is the bash 3.2 that `curl ... | bash` runs on a stock Mac.
    run(
      "/bin/bash",
      [
        path.join(ROOT, "scripts", "install-macos.sh"),
        "--archive",
        zip.fullPath,
        "--metadata",
        metadataPath,
        "--install-dir",
        installRoot,
        "--no-launch",
        "--yes",
      ],
      { shell: false },
    );

    const appPath = path.join(installRoot, "CoWork OS.app");
    const bundleVersion = plistValue(
      path.join(appPath, "Contents", "Info.plist"),
      "CFBundleShortVersionString",
    );
    if (bundleVersion !== expectedVersion) {
      throw new Error(
        `Terminal installer installed version ${bundleVersion}, expected ${expectedVersion}`,
      );
    }

    const verify = runStatus(
      "codesign",
      ["--verify", "--deep", "--strict", "--verbose=2", appPath],
      { shell: false },
    );
    if (verify.status !== 0) {
      throw new Error(
        `Terminal installer produced an app with an invalid code signature:\n${summarizeCommandOutput(verify)}`,
      );
    }

    const quarantine = runStatus("xattr", ["-p", "com.apple.quarantine", appPath], {
      shell: false,
    });
    if (quarantine.status === 0) {
      throw new Error(
        "Terminal installer left com.apple.quarantine on the installed app; it must never carry the attribute that triggers Gatekeeper.",
      );
    }

    console.log(`[desktop-smoke] macOS terminal installer passed: ${zip.name}`);
  } finally {
    await fs.rm(installRoot, { recursive: true, force: true });
  }
}

function powershell(command) {
  return run("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", command], {
    shell: false,
    quiet: true,
  });
}

async function findInstalledWindowsApp(programsDir) {
  const script = `
$app = Get-ChildItem -Path '${programsDir.replaceAll("'", "''")}' -Filter 'CoWork OS.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $app) { exit 2 }
Write-Output $app.FullName
`;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    { encoding: "utf8", shell: false },
  );
  if ((result.status ?? 1) !== 0) return null;
  return String(result.stdout || "").trim();
}

function resolveWindowsProgramsDir() {
  const candidates = [
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, "Programs") : null,
    process.env.USERPROFILE
      ? path.join(process.env.USERPROFILE, "AppData", "Local", "Programs")
      : null,
    path.join(os.homedir(), "AppData", "Local", "Programs"),
  ].filter(Boolean);

  return candidates[0];
}

async function uninstallWindowsApp(programsDir) {
  const script = `
$uninstaller = Get-ChildItem -Path '${programsDir.replaceAll("'", "''")}' -Filter 'Uninstall CoWork OS.exe' -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
if ($uninstaller) {
  $p = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait -PassThru
  if ($p.ExitCode -ne 0) { exit $p.ExitCode }
}
`;
  const result = spawnSync(
    "powershell.exe",
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script],
    { encoding: "utf8", shell: false },
  );
  if ((result.status ?? 0) !== 0) {
    throw new Error(`Windows uninstaller failed with exit code ${result.status ?? 1}`);
  }
}

function taskkill(pid) {
  spawnSync("taskkill.exe", ["/PID", String(pid), "/T", "/F"], {
    encoding: "utf8",
    shell: false,
  });
}

async function smokeWindows({ releaseDir, expectedVersion, skipLaunch }) {
  const installer = await findSingleVersionedFile(
    releaseDir,
    (file) => file.name.endsWith(".exe") && !/^Uninstall/i.test(file.name),
    "Windows installer",
    expectedVersion,
  );
  if (installer.size < MIN_EXE_BYTES) {
    throw new Error(`Installer is unexpectedly small: ${installer.size} bytes (${installer.name})`);
  }

  validateUpdaterMetadata(releaseDir);

  const programsDir = resolveWindowsProgramsDir();
  if (!programsDir) {
    throw new Error(
      "Could not resolve the per-user Windows Programs directory for installer smoke test.",
    );
  }

  for (const dirName of ["CoWork OS", "cowork-os"]) {
    await fs.rm(path.join(programsDir, dirName), { recursive: true, force: true });
  }

  let appExe = null;
  let child = null;
  try {
    run(installer.fullPath, ["/S"], { shell: false, stdio: "inherit" });
    appExe = await findInstalledWindowsApp(programsDir);
    if (!appExe) {
      throw new Error(`Installed app executable not found under ${programsDir}`);
    }

    const versionScript = `
$item = Get-Item '${appExe.replaceAll("'", "''")}'
Write-Output $item.VersionInfo.ProductVersion
`;
    const versionResult = powershell(versionScript);
    const installedVersion = String(versionResult.stdout || "").trim();
    if (installedVersion && !installedVersion.startsWith(expectedVersion)) {
      throw new Error(
        `Expected installed app version ${expectedVersion}, found ${installedVersion}`,
      );
    }
    await validateNumbatRuntime(
      path.join(path.dirname(appExe), "resources"),
      `win32-${process.arch}`,
    );
    await validateDatabaseWorkerAssets(
      path.join(path.dirname(appExe), "resources"),
      `win32-${process.arch}`,
    );
    await assertNoRetiredHealthBridge(path.join(path.dirname(appExe), "resources"));

    if (!skipLaunch) {
      let spawnError = null;
      child = spawn(appExe, [], {
        cwd: path.dirname(appExe),
        env: {
          ...process.env,
          COWORK_DESKTOP_SMOKE: "1",
          COWORK_USER_DATA_DIR: await disposableProfile(),
        },
        stdio: "ignore",
      });
      child.on("error", (error) => {
        spawnError = error;
      });
      await new Promise((resolve) => setTimeout(resolve, WINDOWS_LAUNCH_MS));
      if (spawnError) {
        throw spawnError;
      }
      if (child.exitCode !== null) {
        throw new Error(`Installed app exited during smoke launch with code ${child.exitCode}`);
      }
    }

    console.log(`[desktop-smoke] Windows installer passed: ${installer.name}`);
  } finally {
    if (child && child.exitCode === null) {
      taskkill(child.pid);
    }
    await uninstallWindowsApp(programsDir);
  }
}

function runAsRoot(command, args) {
  if (process.getuid() === 0) return run(command, args, { shell: false });
  return run("sudo", ["-n", command, ...args], { shell: false });
}

async function exists(filePath) {
  return fs.access(filePath).then(
    () => true,
    () => false,
  );
}

/**
 * The installed native files find every library they link to, in the package or in one it names,
 * and ask for no newer C or C++ library than the oldest supported system has.
 */
async function assertLinuxLibraries(installDir) {
  const tooNew = [];
  const missing = [];
  let checked = 0;
  const entries = await fs.readdir(installDir, { recursive: true, withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const filePath = path.join(entry.parentPath, entry.name);
    const handle = await fs.open(filePath);
    const magic = Buffer.alloc(4);
    await handle.read(magic, 0, 4, 0);
    await handle.close();
    if (!magic.equals(Buffer.from([0x7f, 0x45, 0x4c, 0x46]))) continue;
    // Builds for musl systems, such as Alpine, come along unused.
    if (filePath.includes("musl")) continue;
    checked += 1;
    const linked = runStatus("ldd", [filePath], { shell: false });
    for (const match of linked.stdout.matchAll(/^\s*(\S+) => not found/gm)) {
      missing.push(`${filePath} needs ${match[1]}`);
    }
    const text = (await fs.readFile(filePath)).toString("latin1");
    for (const [library, newest] of Object.entries(LINUX_MAX_VERSIONS)) {
      for (const match of text.matchAll(new RegExp(`\\0${library}_(\\d+(?:\\.\\d+)+)(?=\\0)`, "g"))) {
        const parts = match[1].split(".").map(Number);
        const difference = newest
          .map((part, index) => (parts[index] ?? 0) - part)
          .find((value) => value !== 0);
        if (difference > 0) tooNew.push(`${filePath} needs ${library} ${match[1]}`);
      }
    }
  }
  if (checked === 0) throw new Error(`No native files found in ${installDir}`);
  if (missing.length > 0) {
    throw new Error(`The package doesn't bring every library it needs:\n${missing.join("\n")}`);
  }
  if (tooNew.length > 0) {
    throw new Error(`Too new for the oldest supported Linux:\n${[...new Set(tooNew)].join("\n")}`);
  }
  console.log(`[desktop-smoke] ${checked} native files run on the oldest supported Linux.`);
}

/** How many process namespaces a process is in, from /proc/<pid>/status. */
function processNamespaces(status) {
  return status.match(/^NSpid:\s*(.+)$/m)?.[1].trim().split(/\s+/).length ?? 0;
}

/**
 * Chromium's own sandbox must work: web pages start from the zygote process, which the sandbox
 * puts in a process namespace of its own. Only the app's own window opts out (`sandbox: false`
 * for its preload in src/electron/main.ts), and Electron starts that one with --no-sandbox.
 */
async function assertChromiumSandbox() {
  const own = processNamespaces(await fs.readFile("/proc/self/status", "utf8"));
  const seen = [];
  let sandboxed = 0;
  for (const pid of (await fs.readdir("/proc")).filter((name) => /^\d+$/.test(name))) {
    const command = await fs.readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "");
    if (![LINUX_INSTALL_DIR, LINUX_COMMAND].some((prefix) => command.startsWith(prefix))) continue;
    const type = command.match(/--type=([\w-]+)/)?.[1] ?? "main";
    if (command.includes("--no-sandbox") && type !== "renderer") {
      throw new Error(`The app's ${type} process started without a sandbox.`);
    }
    const status = await fs.readFile(`/proc/${pid}/status`, "utf8").catch(() => "");
    const namespaces = processNamespaces(status);
    seen.push(`${type}: ${namespaces}`);
    if (type === "zygote" && namespaces > own) sandboxed += 1;
  }
  if (sandboxed === 0) {
    throw new Error(
      `Chromium's sandbox isn't on. Process namespaces (this script: ${own}):\n${seen.join("\n")}`,
    );
  }
  console.log(`[desktop-smoke] Chromium's sandbox is on (${seen.join(", ")}).`);
}

async function smokeLinux({ releaseDir, expectedVersion, skipLaunch }) {
  const debian = await exists("/usr/bin/dpkg");
  const extension = debian ? ".deb" : ".rpm";
  const linuxPackage = await findSingleVersionedFile(
    releaseDir,
    (file) => file.name.endsWith(extension),
    `Linux ${extension} package`,
    expectedVersion,
  );
  if (linuxPackage.size < MIN_LINUX_PACKAGE_BYTES) {
    throw new Error(`Package is unexpectedly small: ${linuxPackage.size} (${linuxPackage.name})`);
  }

  validateUpdaterMetadata(releaseDir);
  // The app updates itself with the kind of package it came from, so both must be listed.
  const metadata = await fs.readFile(path.join(releaseDir, "latest-linux.yml"), "utf8");
  for (const kind of [".deb", ".rpm"]) {
    if (!new RegExp(`url: .*${escapeRegex(kind)}$`, "m").test(metadata)) {
      throw new Error(`latest-linux.yml lists no ${kind} package:\n${metadata}`);
    }
  }
  if (await exists(LINUX_INSTALL_DIR)) {
    throw new Error(`${LINUX_INSTALL_DIR} already exists: remove the installed app first.`);
  }

  const manager = debian ? "apt-get" : "dnf";
  try {
    runAsRoot(manager, ["install", "-y", linuxPackage.fullPath]);

    const version = debian
      ? run("dpkg-query", ["-W", "-f=${Version}", "cowork-os"], { shell: false })
      : run("rpm", ["-q", "--qf", "%{VERSION}", "cowork-os"], { shell: false });
    if (String(version.stdout).trim() !== expectedVersion) {
      throw new Error(`Expected version ${expectedVersion}, found ${version.stdout}`);
    }
    const desktopEntry = await fs.readFile(LINUX_DESKTOP_ENTRY, "utf8");
    for (const line of [
      "Name=CoWork OS",
      `Exec="${LINUX_INSTALL_DIR}/cowork-os" %U`,
      "StartupWMClass=cowork-os",
      "MimeType=x-scheme-handler/cowork;",
    ]) {
      if (!desktopEntry.split("\n").includes(line)) {
        throw new Error(`The desktop entry has no line "${line}":\n${desktopEntry}`);
      }
    }
    // Icon themes don't list 1024 px, so that picture alone never shows in the app menu.
    const icon = "/usr/share/icons/hicolor/256x256/apps/cowork-os.png";
    if (!(await exists(icon))) throw new Error(`Missing icon ${icon}`);

    const resources = path.join(LINUX_INSTALL_DIR, "resources");
    const packageType = await fs.readFile(path.join(resources, "package-type"), "utf8");
    if (`.${packageType.trim()}` !== extension) {
      throw new Error(`Updates would install a ${packageType} package over a ${extension} one.`);
    }
    await validateNumbatRuntime(resources, `linux-${process.arch}`);
    await validateLinuxDesktopDriver(resources, `linux-${process.arch}`);
    await validateDatabaseWorkerAssets(resources, `linux-${process.arch}`);
    await assertNoRetiredHealthBridge(resources);
    await assertLinuxLibraries(LINUX_INSTALL_DIR);

    if (!skipLaunch) {
      await launchToFirstWindow(
        "xvfb-run",
        ["-a", "-s", "-screen 0 1440x900x24", LINUX_COMMAND],
        LINUX_LAUNCH_MS,
        assertChromiumSandbox,
      );
    }
  } finally {
    // Not after a failed install: that error is the one to report.
    if (await exists(LINUX_INSTALL_DIR)) runAsRoot(manager, ["remove", "-y", "cowork-os"]);
  }
  for (const leftover of [LINUX_INSTALL_DIR, LINUX_COMMAND, LINUX_DESKTOP_ENTRY]) {
    if (await exists(leftover)) throw new Error(`Removing the package left ${leftover} behind.`);
  }
  console.log(`[desktop-smoke] Linux package passed: ${linuxPackage.name}`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    usage();
    return;
  }

  const platform = normalizePlatform(args.platform);
  assertHostPlatform(platform);
  const expectedVersion = args.expectedVersion || readPackageVersion();

  if (platform === "mac") {
    await smokeMac({
      releaseDir: args.releaseDir,
      expectedVersion,
      allowUnsigned: args.allowUnsigned,
      mockKeychain: args.mockKeychain,
    });
  } else if (platform === "linux") {
    await smokeLinux({
      releaseDir: args.releaseDir,
      expectedVersion,
      skipLaunch: args.skipLaunch,
    });
  } else {
    await smokeWindows({
      releaseDir: args.releaseDir,
      expectedVersion,
      skipLaunch: args.skipLaunch,
    });
  }
}

main().catch((error) => {
  console.error(`[desktop-smoke] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
