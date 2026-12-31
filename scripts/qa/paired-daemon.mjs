// A second computer for the desktop checks: a real headless daemon on loopback with its own
// profile. It can be switched off and on again at the same address. Needs build:daemon.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const host = "127.0.0.1";

async function freePort() {
  const probe = net.createServer();
  probe.listen(0, host);
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

/**
 * `modelUrl` is the address of a scripted Ollama, for checks that run tasks on the daemon.
 * The daemon asks for approvals instead of refusing them, as a person may set it up to.
 */
export async function createPairedDaemon({ dir, modelUrl = `http://${host}:9` }) {
  fs.mkdirSync(dir, { recursive: true });
  const port = await freePort();
  let child;
  let token;
  const daemon = {
    url: `ws://${host}:${port}`,
    get token() {
      return token;
    },
    async start() {
      let logs = "";
      child = spawn(
        process.execPath,
        [
          path.resolve("dist/daemon/daemon/main.js"),
          "--headless",
          "--enable-control-plane",
          "--import-env-settings",
          "--user-data-dir",
          dir,
        ],
        {
          // The daemon imports and renames a .env file in its folder, so never start it in the
          // checkout.
          cwd: dir,
          env: {
            HOME: dir,
            PATH: process.env.PATH,
            TMPDIR: dir,
            COWORK_USER_DATA_DIR: dir,
            COWORK_DISABLE_OS_KEYCHAIN: "1",
            COWORK_DISABLE_UPDATE_CHECK: "1",
            COWORK_BACKGROUND_AUTOSTART: "0",
            COWORK_HEADLESS: "1",
            COWORK_APPROVAL_PROMPTS: "on",
            COWORK_CONTROL_PLANE_HOST: host,
            COWORK_CONTROL_PLANE_PORT: String(port),
            COWORK_IMPORT_ENV_SETTINGS: "1",
            COWORK_SKIP_ENV_FILE: "1",
            COWORK_LLM_PROVIDER: "ollama",
            OLLAMA_BASE_URL: modelUrl,
            OLLAMA_MODEL: "fixture-model",
          },
          stdio: ["ignore", "pipe", "pipe"],
          timeout: 420_000,
        },
      );
      const collect = (chunk) => {
        logs += chunk;
      };
      child.stdout.on("data", collect);
      child.stderr.on("data", collect);
      for (let i = 0; i < 300 && !logs.includes("Control Plane listening:"); i++) await delay(100);
      assert.ok(logs.includes("Control Plane listening:"), "The daemon did not start");
      token ??= logs.match(/Control Plane token: (\S+)/)?.[1];
      assert.ok(token, "The daemon did not show its token");
    },
    /** Switch the computer off. `crash` leaves no time for goodbyes, like a pulled plug. */
    async stop({ crash = false } = {}) {
      const running = child;
      if (!running || running.exitCode !== null || running.signalCode) return;
      const closed = once(running, "close");
      running.kill(crash ? "SIGKILL" : "SIGTERM");
      const force = setTimeout(() => running.kill("SIGKILL"), 10_000);
      await closed;
      clearTimeout(force);
    },
  };
  return daemon;
}

/** Save the daemon as a paired computer in the running desktop app. */
export async function pairDaemon(page, { id, name, url, token }) {
  await page.evaluate(
    async ({ id, name, url, token }) => {
      const config = { url, token, deviceName: name };
      const settings = await window.electronAPI.getControlPlaneSettings();
      const others = (settings.managedDevices ?? []).filter((device) => device.id !== id);
      const device = {
        id,
        name,
        role: "remote",
        purpose: "general",
        transport: "direct",
        status: "disconnected",
        platform: "linux",
        taskNodeId: `remote-gateway:${id}`,
        config,
      };
      await window.electronAPI.saveControlPlaneSettings({
        managedDevices: [...others, device],
        savedRemoteDevices: [...others, device]
          .filter((entry) => entry.role === "remote")
          .map((entry) => ({ id: entry.id, name: entry.name, config: entry.config })),
      });
    },
    { id, name, url, token },
  );
}
