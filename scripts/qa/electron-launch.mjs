// Launches the CoWork desktop app with Playwright's _electron.
//
// Without `executablePath`, Playwright preloads its Electron loader, which adds Chromium's
// test switches, including --use-mock-keychain: safeStorage then uses a mock key, so a real
// profile's settings are unreadable (the app refuses to save and logs why). That is fine
// for disposable profiles. Pass `realKeychain: true` to keep the OS keychain, e.g. to drive
// the user's own profile; Playwright then skips the loader.
import assert from "node:assert/strict";
import { once } from "node:events";
import { createRequire } from "node:module";
import path from "node:path";

export async function launchCoworkDesktop(
  electron,
  { root, realKeychain = false, args = [], ...options },
) {
  const require = createRequire(path.join(root, "package.json"));
  return electron.launch({
    ...options,
    // The app imports and renames a .env file in the checkout, so a check must never read it.
    env: { ...(options.env ?? process.env), COWORK_SKIP_ENV_FILE: "1" },
    args: [root, ...args],
    cwd: options.cwd ?? root,
    ...(realKeychain ? { executablePath: require("electron") } : {}),
  });
}

// Only for a child launched by the test with a disposable profile. Playwright
// can resolve close() after a signal, which would turn a crash into a passing restart.
export async function closeDisposableDesktop(app, timeoutMs = 30_000) {
  const child = app.process();
  const alive = () => child.exitCode === null && child.signalCode === null;
  const exited = alive() ? once(child, "exit") : Promise.resolve();
  let guard;
  const deadline = new Promise((_, reject) => {
    guard = setTimeout(
      () => reject(new Error("Timed out waiting for Electron to quit")),
      timeoutMs,
    );
  });
  try {
    await Promise.race([Promise.all([app.close(), exited]), deadline]);
    assert.equal(child.exitCode, 0, "Electron should exit cleanly");
  } finally {
    clearTimeout(guard);
    if (alive()) {
      child.kill("SIGKILL");
      await exited;
    }
  }
}
