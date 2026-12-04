import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(path.join(process.cwd(), "package.json"));
const { _electron: electron } = require("playwright");
const phase = process.argv[2];
assert(["clean", "seed", "verify", "verify-after-migration"].includes(phase));
const { RC_EXECUTABLE, RC_EVIDENCE, RC_PROFILE, RC_BASELINE, RC_VERSION } = process.env;
const profile = path.resolve(RC_PROFILE);
const workspace = path.join(profile, "Baseline saved workspace");
const state = path.join(RC_EVIDENCE, "baseline.json");
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(?:COWORK_|OPENAI_|ANTHROPIC_|GEMINI_|NODE_OPTIONS|ELECTRON_RUN_AS_NODE)|TOKEN|API_KEY|SECRET|PASSWORD|CREDENTIAL/i.test(key),
  ),
);
Object.assign(env, {
  NODE_ENV: "production",
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_PROFILE: "default",
});
let desktop;
let page;
const log = createWriteStream(path.join(RC_EVIDENCE, phase + ".log"));
const result = { phase, platform: process.platform, arch: process.arch, checks: [] };
const check = (sentence) => {
  result.checks.push(sentence);
  console.log("PASS", sentence);
};
try {
  assert.equal(process.platform, "win32");
  if (phase === "seed") await mkdir(workspace, { recursive: true });
  desktop = await electron.launch({ executablePath: RC_EXECUTABLE, env, timeout: 180_000 });
  desktop.process().stdout?.pipe(log, { end: false });
  desktop.process().stderr?.pipe(log, { end: false });
  const app = await desktop.evaluate(({ app }) => ({
    version: app.getVersion(),
    userData: app.getPath("userData"),
    executable: process.execPath,
  }));
  result.app = app;
  assert.equal(app.version, phase === "seed" ? RC_BASELINE : RC_VERSION);
  assert.equal(path.resolve(app.userData).toLowerCase(), profile.toLowerCase());
  assert.equal(path.resolve(app.executable).toLowerCase(), path.resolve(RC_EXECUTABLE).toLowerCase());
  check("The versioned installer executable launched against the isolated profile.");
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    page = desktop.windows().find((win) => win.url().includes("/renderer/index.html"));
    if (page) break;
    await delay(200);
  }
  assert(page, "No desktop renderer opened.");
  await page.waitForFunction(() => !!window.electronAPI?.listWorkspaces, null, { timeout: 30_000 });

  if (phase === "clean") {
    const initial = await page.evaluate(async () => ({
      appearance: await window.electronAPI.getAppearanceSettings(),
      workspaces: await window.electronAPI.listWorkspaces(),
      personalApps: !!window.electronAPI.personalApps,
    }));
    assert.equal(initial.appearance.onboardingCompleted, false);
    const managedWorkspace = path.join(profile, "company-workspaces", "local").toLowerCase();
    assert(initial.workspaces.every((workspace) =>
      workspace.name === "Company: Local Company" &&
        path.resolve(workspace.path).toLowerCase() === managedWorkspace
    ), "The clean profile contains a workspace other than the built-in Local Company workspace.");
    assert.equal(initial.personalApps, true);
    check("A clean profile booted with default onboarding, no user-created workspaces, and Personal Apps available.");
  } else if (phase === "seed") {
    const seeded = await page.evaluate(async (folder) => {
      const api = window.electronAPI;
      await api.saveAppearanceSettings({ onboardingCompleted: true, disclaimerAccepted: true, accentColor: "purple" });
      return {
        saved: await api.createWorkspace({ name: "Baseline saved workspace", path: folder }),
        appearance: await api.getAppearanceSettings(),
        personalApps: !!api.personalApps,
      };
    }, workspace);
    assert(seeded.saved.id);
    assert.equal(seeded.appearance.accentColor, "purple");
    assert.equal(seeded.personalApps, false, "The released baseline unexpectedly contains Personal Apps.");
    await writeFile(state, JSON.stringify({ id: seeded.saved.id, folder: workspace }, null, 2));
    check("Released v0.5.63 saved a workspace and appearance preference before the in-place upgrade.");
  } else {
    const baseline = JSON.parse(await readFile(state, "utf8"));
    const current = await page.evaluate(async () => ({
      appearance: await window.electronAPI.getAppearanceSettings(),
      workspaces: await window.electronAPI.listWorkspaces(),
      personalApps: !!window.electronAPI.personalApps,
    }));
    assert.equal(current.appearance.accentColor, "purple");
    assert.equal(current.appearance.onboardingCompleted, true);
    assert.equal(current.personalApps, true);
    assert(current.workspaces.some(({ id, name, path }) =>
      id === baseline.id && name === "Baseline saved workspace" &&
        path.toLowerCase() === baseline.folder.toLowerCase()
    ), "The old workspace identity or path was lost.");
    check("The upgraded profile kept the old workspace identity, path, onboarding, and appearance preference.");
  }
  await page.screenshot({ path: path.join(RC_EVIDENCE, phase + ".png") });
  result.passed = true;
} catch (error) {
  result.passed = false;
  result.failure = String(error);
  if (page) await page.screenshot({ path: path.join(RC_EVIDENCE, phase + "-failure.png") }).catch(() => {});
  throw error;
} finally {
  await writeFile(path.join(RC_EVIDENCE, phase + ".json"), JSON.stringify(result, null, 2));
  if (desktop) await desktop.close();
  log.end();
}
