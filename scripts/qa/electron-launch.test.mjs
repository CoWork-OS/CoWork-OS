import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { closeDisposableDesktop, launchCoworkDesktop } from "./electron-launch.mjs";

function fixture(onClose) {
  const child = Object.assign(new EventEmitter(), { exitCode: null, signalCode: null });
  const exit = (code, signal = null) => {
    child.exitCode = code;
    child.signalCode = signal;
    child.emit("exit", code, signal);
  };
  child.kill = (signal) => exit(null, signal);
  return { process: () => child, close: async () => onClose(exit) };
}

test("a restart waits for the old Electron process to exit", async () => {
  const app = fixture((exit) => setImmediate(() => exit(0)));
  await closeDisposableDesktop(app);
  assert.equal(app.process().exitCode, 0);
});

test("a crash or signal during close cannot pass a clean restart check", async () => {
  for (const [code, signal] of [
    [1, null],
    [null, "SIGTERM"],
  ]) {
    await assert.rejects(
      closeDisposableDesktop(fixture((exit) => exit(code, signal))),
      /Electron should exit cleanly/,
    );
  }
});

test("a blocked quit fails and cleans up the disposable child", async () => {
  const app = fixture(() => new Promise(() => {}));
  await assert.rejects(closeDisposableDesktop(app, 20), /Timed out waiting for Electron/);
  assert.equal(app.process().signalCode, "SIGKILL");
});

test("a check never lets the app import the checkout's .env file", async () => {
  const electron = { launch: async (options) => options };
  const own = await launchCoworkDesktop(electron, { root: process.cwd(), env: { HOME: "/qa" } });
  assert.deepEqual(own.env, { HOME: "/qa", COWORK_SKIP_ENV_FILE: "1" });
  const inherited = await launchCoworkDesktop(electron, { root: process.cwd() });
  assert.deepEqual(inherited.env, { ...process.env, COWORK_SKIP_ENV_FILE: "1" });
});
