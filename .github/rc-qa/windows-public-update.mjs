import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { readFile, readdir, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { _electron: electron } = require("playwright");
const { RC_EXECUTABLE, RC_EVIDENCE, RC_PROFILE, RC_BASELINE, RC_VERSION, LOCALAPPDATA } = process.env;
assert.equal(process.platform, "win32");
const installDir = path.dirname(RC_EXECUTABLE);
const asar = path.join(installDir, "resources", "app.asar");
const report = { platform: process.platform, arch: process.arch, baseline: RC_BASELINE, target: RC_VERSION, checks: [] };
const check = (sentence) => {
  report.checks.push(sentence);
  console.log("PASS", sentence);
};
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(?:COWORK_|OPENAI_|ANTHROPIC_|GEMINI_|NODE_OPTIONS|ELECTRON_RUN_AS_NODE)|TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL/i.test(key),
  ),
);
Object.assign(env, {
  NODE_ENV: "production",
  COWORK_USER_DATA_DIR: RC_PROFILE,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_PROFILE: "default",
});
const run = promisify(execFile);
const digest = async (target, algorithm, output) => {
  const hasher = createHash(algorithm);
  for await (const chunk of createReadStream(target)) hasher.update(chunk);
  return hasher.digest(output);
};
const sleepLoop = async (maxTime, check, interval = 1000) => {
  const deadline = Date.now() + maxTime;
  do {
    const value = await check();
    if (value) return value;
    if (Date.now() >= deadline) return null;
    await delay(interval);
  } while (true);
};
const log = createWriteStream(path.join(RC_EVIDENCE, "public-updater.log"));
let desktop;
let page;
let installRequested = false;
try {
  const meta = await readFile(path.join(RC_EVIDENCE, "latest.yml"), "utf8");
  const metadataDigest = /^sha512:\s*(\S+)\s*$/m.exec(meta)?.[1];
  assert(metadataDigest, "Public latest.yml lacks SHA-512.");
  const publication = JSON.parse(await readFile(path.join(RC_EVIDENCE, "public.json"), "utf8"));
  const appConfig = await readFile(path.join(installDir, "resources", "app-update.yml"), "utf8");
  assert.match(appConfig, /^owner:\s*CoWork-OS\s*$/m);
  assert.match(appConfig, /^repo:\s*CoWork-OS\s*$/m);
  assert.match(appConfig, /^provider:\s*github\s*$/m);
  const cacheName = /^updaterCacheDirName:\s*(\S+)\s*$/m.exec(appConfig)?.[1];
  assert(cacheName && /^[a-zA-Z0-9._-]+$/.test(cacheName), "Unsafe or missing updater cache name.");
  const cache = path.join(LOCALAPPDATA, cacheName, "pending");
  assert.deepEqual(await readdir(cache).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  }), [], "The fresh runner unexpectedly has pending updater downloads.");

  desktop = await electron.launch({ executablePath: RC_EXECUTABLE, env, timeout: 180_000 });
  const launched = desktop.process();
  launched.stdout?.pipe(log, { end: false });
  launched.stderr?.pipe(log, { end: false });
  const baselinePid = launched.pid;
  report.baselinePid = baselinePid;
  page = await sleepLoop(120_000, () =>
    desktop.windows().find((win) => win.url().includes("/renderer/index.html")), 200);
  assert(page, "Installed baseline did not open the desktop renderer.");
  await page.waitForFunction(() => !!window.electronAPI?.checkForUpdates, null, { timeout: 30_000 });
  const initial = await page.evaluate(async () => {
    const api = window.electronAPI;
    await api.setUpdatePreferences({ autoDownload: false, skippedVersion: null });
    return api.getAppVersion();
  });
  assert.equal(initial.version, RC_BASELINE);
  assert.equal(initial.isDev, false);
  assert.equal(initial.isNpmGlobal, false);

  const update = await page.evaluate(() => window.electronAPI.checkForUpdates("manual"));
  report.detection = {
    currentVersion: update.currentVersion, latestVersion: update.latestVersion,
    available: update.available, supported: update.supported, updateMode: update.updateMode,
    source: update.provenance?.source, releaseUrl: update.releaseUrl,
  };
  assert.deepEqual(report.detection, {
    currentVersion: RC_BASELINE, latestVersion: RC_VERSION,
    available: true, supported: true, updateMode: "electron-updater",
    source: "live", releaseUrl: publication.releaseUrl,
  });
  check("The installed 0.5.63 app detected 0.5.64 from the live public GitHub release.");
  await page.screenshot({ path: path.join(RC_EVIDENCE, "updater-baseline.png") });

  const events = await page.evaluate(async (update) => {
    const api = window.electronAPI;
    const result = { phases: [], downloaded: null, error: null, response: null };
    const cleanup = [
      api.onUpdateProgress((event) => {
        if (!result.phases.includes(event.phase)) result.phases.push(event.phase);
      }),
      api.onUpdateDownloaded((event) => { result.downloaded = event; }),
      api.onUpdateError((event) => { result.error = event.error; }),
    ];
    try {
      result.response = await api.downloadUpdate(update);
      return result;
    } catch (error) {
      result.error ||= String(error);
      return result;
    } finally {
      for (const unsubscribe of cleanup) unsubscribe();
    }
  }, update);
  report.download = events;
  assert.equal(events.error, null);
  assert.equal(events.response?.success, true);
  assert.equal(events.downloaded?.requiresRestart, true);
  assert(events.phases.includes("complete"));
  const filename = `CoWork-OS-Setup-${RC_VERSION}.exe`;
  const cachedFiles = await readdir(cache);
  const cachedInstaller = cachedFiles.find((name) => name.toLowerCase() === filename.toLowerCase());
  assert(cachedInstaller, "Updater returned ready without leaving the public installer in its cache.");
  const installer = path.join(cache, cachedInstaller);
  const sha512 = await digest(installer, "sha512", "base64");
  const size = (await stat(installer)).size;
  assert.equal(sha512, metadataDigest);
  assert.equal(size, publication.assetSize);
  const sha256 = await digest(installer, "sha256", "hex");
  if (publication.assetDigest) assert.equal(`sha256:${sha256}`, publication.assetDigest);
  report.cachedArtifact = { name: cachedInstaller, size, sha512, sha256 };
  check("The app downloaded update bytes which match public latest.yml SHA-512 and GitHub asset metadata.");

  const asarBefore = (await stat(asar)).mtimeMs;
  installRequested = true;
  try {
    assert.equal((await page.evaluate(() => window.electronAPI.installUpdate())).success, true);
  } catch (error) {
    if (!/closed|Target page|context was destroyed/i.test(String(error))) throw error;
  }
  assert(await sleepLoop(90_000, () => launched.exitCode !== null || launched.signalCode !== null),
    "Installed 0.5.63 process did not exit after the app's Install & Restart request.");
  const installed = await sleepLoop(180_000, async () => {
    const installedAsar = await stat(asar).catch(() => null);
    if (!installedAsar || installedAsar.mtimeMs === asarBefore) return null;
    const { stdout } = await run("powershell.exe", [
      "-NoProfile", "-Command", "(Get-Item -LiteralPath $env:RC_EXECUTABLE).VersionInfo.ProductVersion",
    ]).catch(() => ({ stdout: "" }));
    const version = stdout.trim();
    return version === RC_VERSION || version === `${RC_VERSION}.0` ? version : null;
  }, 2000);
  assert(installed, "The app's update installer did not replace the installed binary with 0.5.64.");
  report.installedFileVersion = installed;
  check("Install & Restart replaced the baseline executable with 0.5.64 without invoking a manual installer.");

  const relaunched = await sleepLoop(45_000, async () => {
    const { stdout } = await run("powershell.exe", ["-NoProfile", "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name = 'CoWork OS.exe'\" | Where-Object { $_.ExecutablePath -eq $env:RC_EXECUTABLE -and $_.CommandLine -notmatch '--type=' } | ForEach-Object ProcessId",
    ]).catch(() => ({ stdout: "" }));
    return stdout.split(/\s+/).map(Number).find((pid) => pid > 0 && pid !== baselinePid);
  }, 2000);
  report.automaticRelaunch = Boolean(relaunched);
  report.relaunchedPid = relaunched ?? null;
  if (relaunched) check("The updater automatically relaunched the installed CoWork app.");
  else console.log("No automatic relaunch observed. The next step verifies the installed app with a controlled start.");
  report.passed = true;
} catch (error) {
  report.passed = false;
  report.failure = String(error);
  if (page) await page.screenshot({ path: path.join(RC_EVIDENCE, "updater-failure.png"), timeout: 5000 }).catch(() => {});
  throw error;
} finally {
  await writeFile(path.join(RC_EVIDENCE, "public-updater.json"), JSON.stringify(report, null, 2));
  if (desktop && (!installRequested || desktop.process().exitCode === null)) {
    await desktop.close().catch(() => {});
  }
  log.end();
}
