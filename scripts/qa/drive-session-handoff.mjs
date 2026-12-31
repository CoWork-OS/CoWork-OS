/**
 * Build Electron, React and CLI first. The destination uses the headless Electron daemon. Use only a disposable desktop profile.
 * node scripts/qa/drive-desktop.mjs scripts/qa/drive-session-handoff.mjs --sessions=0 --size=1200x820 --shots=output/playwright/session-handoff
 * The desktop driver owns all cleanup of the temporary profile. The second host has
 * a separate home and database, and uses the same scripted model on 127.0.0.1.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import driveWork from "./drive-work-triage.mjs";

const require = createRequire(import.meta.url);
const { ControlPlaneClient } = require("../../dist/cli/cli/control-plane-client.js");
const run = promisify(execFile);

async function fixturePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function until(check, label) {
  for (let turn = 0; turn < 200; turn++) {
    if (await check()) return;
    await delay(100);
  }
  throw new Error("Timed out waiting for " + label);
}

export default async function (context) {
  const source = await driveWork(context);
  return driveHandoffDestination(context, source);
}

/** Reuse the same isolated host and real CLI for an optional Git checkout fixture. */
export async function driveHandoffDestination({ profile, model }, source, options = {}) {
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  const home = fs.mkdtempSync(path.join(profile, "other-host-"));
  const workspace = path.join(home, "workspace");
  const folder = path.join(workspace, ".cowork", "handoffs", source.manifest.packageId);
  const restored = path.join(workspace, "reports", "orders.csv");
  if (options.setupWorkspace) await options.setupWorkspace({ home, workspace });
  else fs.mkdirSync(workspace);
  const port = await fixturePort();
  const url = "ws://127.0.0.1:" + port;
  const env = {
    HOME: home,
    USERPROFILE: home,
    PATH: process.env.PATH,
    TMPDIR: home,
    SystemRoot: process.env.SystemRoot || "",
    NODE_ENV: "production",
    COWORK_USER_DATA_DIR: path.join(home, "data"),
    COWORK_PROFILE: "default",
    COWORK_TEST_HIDE_MAIN_WINDOW: "1",
    COWORK_TEST_NATIVE_NOTIFICATIONS: "0",
    COWORK_BOOTSTRAP_WORKSPACE_PATH: workspace,
    COWORK_DISABLE_OS_KEYCHAIN: "1",
    COWORK_IMPORT_ENV_SETTINGS: "0",
    COWORK_SKIP_ENV_FILE: "1",
    COWORK_BACKGROUND_AUTOSTART: "0",
    COWORK_DISABLE_UPDATE_CHECK: "1",
    COWORK_CONTROL_PLANE_HOST: "127.0.0.1",
    COWORK_CONTROL_PLANE_PORT: String(port),
  };
  // The headless Electron daemon owns the managed-session Control Plane.
  // Never connect to the user's profile or invoke its automatic discovery.
  const host = spawn(
    require("electron"),
    [
      process.cwd(),
      "--headless",
      "--enable-control-plane",
      "--no-import-env-settings",
      "--user-data-dir",
      env.COWORK_USER_DATA_DIR,
    ],
    { env, stdio: "ignore" },
  );
  let client;
  try {
    const pairing = path.join(env.COWORK_USER_DATA_DIR, "control-plane-local.json");
    await until(() => {
      assert.equal(host.exitCode, null, "Disposable destination exited");
      return fs.existsSync(pairing);
    }, "the disposable headless Electron destination");
    const local = JSON.parse(fs.readFileSync(pairing, "utf8"));
    assert.equal(local.pid, host.pid);
    assert.equal(local.url, url);
    const token = local.token;
    assert.equal(typeof token, "string");
    client = new ControlPlaneClient({ url, token });
    await client.connect();
    const { workspaces } = await client.request("workspace.list");
    const target = workspaces.find(
      (item) => fs.realpathSync(item.path) === fs.realpathSync(workspace),
    );
    assert(target && target.id !== source.manifest.source.workspaceId);
    assert.equal(new URL(model.baseUrl).hostname, "127.0.0.1");
    await client.request("llm.configure", {
      providerType: "openai-compatible",
      model: "scripted-model",
      apiKey: "local-fixture",
      settings: { baseUrl: model.baseUrl },
    });
    const { agent } = await client.request("managedAgent.create", {
      name: "Fixture reader",
      systemPrompt: "Summarize the handoff only. Do not write to any file.",
      executionMode: "solo",
      runtimeDefaults: { webSearchMode: "disabled", maxTurns: 2 },
    });
    const { environment } = await client.request("managedEnvironment.create", {
      name: "Destination",
      config: {
        workspaceId: target.id,
        enableShell: false,
        enableBrowser: false,
        enableComputerUse: false,
      },
    });
    fs.cpSync(source.packageDir, folder, { recursive: true, force: false, errorOnExist: true });
    const cli = async (...flags) => {
      const { stdout } = await run(
        process.execPath,
        [
          "bin/cowork-cli.js",
          "handoff",
          "import",
          folder,
          "--environment",
          environment.id,
          "--agent",
          agent.id,
          "--url",
          url,
          "--no-discover",
          "--json",
          ...flags,
        ],
        { env: { ...env, COWORK_CONTROL_PLANE_TOKEN: token }, timeout: 30_000 },
      );
      return JSON.parse(stdout);
    };
    if (options.verify)
      return await options.verify({ cli, workspace, target, client, url, until, folder });
    const plan = await cli("--dry-run");
    assert.equal(plan.review.manifestChecksum, source.manifest.checksum);
    assert.equal(plan.review.destination.workspaceId, target.id);
    assert.equal(plan.receipt, undefined);
    assert.deepEqual(plan.restoredPaths, ["reports/orders.csv"]);
    assert.equal(fs.existsSync(restored), false);
    assert.equal(model.requests.length, 0);
    fs.mkdirSync(path.dirname(restored), { recursive: true });
    fs.writeFileSync(restored, "local edit", { flag: "wx" });
    await assert.rejects(cli("--expect-review", plan.review.reviewDigest), /changed|new dry run/);
    assert.equal(fs.readFileSync(restored, "utf8"), "local edit");
    assert.equal(model.requests.length, 0);
    fs.renameSync(restored, path.join(home, "preserved.csv"));
    const preview = await cli("--dry-run");
    const result = await cli("--expect-review", preview.review.reviewDigest);
    assert.equal(result.review.verification, "rerun-required");
    assert.equal(result.originVerified, false);
    assert.equal(result.receipt.status, "received");
    assert.equal(result.receipt.reviewDigest, preview.review.reviewDigest);
    assert.equal(result.receipt.sessionId, result.session.id);
    assert.equal(result.receipt.taskId, result.session.backingTaskId);
    assert.equal(result.receipt.manifestChecksum, source.manifest.checksum);
    assert.equal(fs.readFileSync(restored, "utf8"), source.report);
    assert.equal(fs.readFileSync(source.reportPath, "utf8"), source.report);
    assert.equal(fs.readFileSync(path.join(home, "preserved.csv"), "utf8"), "local edit");
    const { events } = await client.request("managedSession.events.list", {
      sessionId: result.session.id,
    });
    const receipt = events.find((event) => event.type === "handoff.imported")?.payload?.receipt;
    assert.equal(receipt?.reviewDigest, preview.review.reviewDigest);
    await until(
      () =>
        model.requests.some((request) =>
          JSON.stringify(request.messages).includes("Rerun the relevant checks here"),
        ),
      "a destination prompt requiring fresh checks",
    );
    console.log(
      "Destination handoff passed at " +
        url +
        ". Real CLI dry run, stale conflict refusal, matching receipt, retained original and fresh verification prompt.",
    );
  } finally {
    client?.close();
    if (host.exitCode === null && host.signalCode === null) {
      const exited = once(host, "exit");
      host.kill("SIGTERM");
      const timer = setTimeout(() => host.kill("SIGKILL"), 6000);
      await exited;
      clearTimeout(timer);
    }
  }
}
