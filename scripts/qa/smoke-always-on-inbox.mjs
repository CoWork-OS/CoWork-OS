import assert from "node:assert/strict";
import { spawn, execFileSync, execFile } from "node:child_process";
import { createServer, request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { mkdir, readFile, mkdtemp, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { openSync, closeSync } from "node:fs";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { chromium } from "playwright";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const decisionOnly = process.argv.includes("--decision-only");
const fixture = await mkdtemp(join(await realpath(tmpdir()), "cowork-inbox-smoke-"));
const testDir = resolve("output/playwright/always-on-inbox");
const providerFixture = fileURLToPath(
  new URL("./fixtures/always-on-inbox-provider.cjs", import.meta.url),
);
await mkdir(testDir, { recursive: true });
console.log("Isolated smoke data:", fixture);
const logs = [];
const closeables = [];
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([key]) =>
      !/^(COWORK_|OPENAI_|GOOGLE_|NODE_OPTIONS)|TOKEN|API_KEY|SECRET|PASSWORD|ELECTRON_RUN_AS_NODE/i.test(
        key,
      ),
  ),
);
let token = "";
const summary = "Synthetic inbox brief. Launch checklist due Friday.";
async function listen(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server.address().port;
}
async function freePort() {
  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  return port;
}
async function poll(name, action, timeout = 65_000) {
  const stop = Date.now() + timeout;
  let recent;
  do {
    try {
      const value = await action();
      if (value) return value;
    } catch (error) {
      recent = error;
    }
    await delay(250);
  } while (Date.now() < stop);
  throw new Error(name + " timed out " + (recent?.message ?? ""));
}
function start(command, args, env, name) {
  const file = join(fixture, name + ".log");
  logs.push(file);
  const fd = openSync(file, "w");
  const child = spawn(command, args, {
    env: { ...cleanEnv, ...env },
    detached: true,
    stdio: ["ignore", fd, fd],
  });
  closeSync(fd);
  closeables.push(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      process.kill(-child.pid, "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
    await Promise.race([new Promise((resolve) => child.once("exit", resolve)), delay(9000)]);
  });
  return child;
}
try {
  const port = await freePort();
  const ws = "ws://127.0.0.1:" + port;
  const logFile = join(fixture, "delivery.ndjson");
  const keyFile = join(fixture, "local-tls.key");
  const certFile = join(fixture, "local-tls.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-keyout",
      keyFile,
      "-out",
      certFile,
    ],
    { stdio: "ignore" },
  );
  const reverseProxy = createHttpsServer(
    {
      key: await readFile(keyFile),
      cert: await readFile(certFile),
    },
    (incoming, response) => {
      const upstream = httpRequest(
        {
          hostname: "127.0.0.1",
          port,
          path: incoming.url,
          method: incoming.method,
          headers: { ...incoming.headers, "x-forwarded-proto": "https" },
        },
        (result) => {
          response.writeHead(result.statusCode, result.headers);
          result.pipe(response);
        },
      );
      upstream.on("error", () => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
      incoming.pipe(upstream);
    },
  );
  reverseProxy.on("upgrade", (incoming, socket, head) => {
    const upstream = httpRequest({
      hostname: "127.0.0.1",
      port,
      path: incoming.url,
      method: incoming.method,
      headers: { ...incoming.headers, "x-forwarded-proto": "https" },
    });
    upstream.on("upgrade", (result, backend, pending) => {
      const headers = result.rawHeaders;
      let status = "HTTP/1.1 " + result.statusCode + " " + result.statusMessage + "\r\n";
      for (let index = 0; index < headers.length; index += 2)
        status += headers[index] + ": " + headers[index + 1] + "\r\n";
      socket.write(status + "\r\n");
      if (head.length) backend.write(head);
      if (pending.length) socket.write(pending);
      socket.on("error", () => backend.destroy());
      backend.on("error", () => socket.destroy());
      socket.pipe(backend).pipe(socket);
    });
    upstream.on("response", () => socket.destroy());
    upstream.on("error", () => socket.destroy());
    upstream.end();
  });
  const proxyPort = await listen(reverseProxy);
  closeables.push(() => reverseProxy.close());
  const origin = "https://127.0.0.1:" + proxyPort;
  const model = createServer(async (req, res) => {
    if (req.url?.endsWith("/models")) {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ data: [{ id: "p0-synthetic" }] }));
      return;
    }
    let raw = "";
    for await (const part of req) raw += part;
    const body = JSON.parse(raw || "{}");
    if (JSON.stringify(body.messages).includes("Synthetic launch checklist")) {
      assert(!body.tools?.length, "Brief summarizer exposed tools");
    }
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        id: "p0",
        object: "chat.completion",
        model: "p0-synthetic",
        choices: [
          { index: 0, message: { role: "assistant", content: summary }, finish_reason: "stop" },
        ],
        usage: { prompt_tokens: 32, completion_tokens: 16, total_tokens: 48 },
      }),
    );
  });
  const modelPort = await listen(model);
  closeables.push(() => model.close());
  const daemon = start(
    process.execPath,
    [
      "dist/daemon/daemon/main.js",
      "--headless",
      "--enable-control-plane",
      "--print-control-plane-token",
    ],
    {
      COWORK_USER_DATA_DIR: join(fixture, "daemon"),
      COWORK_PROFILE: "default",
      COWORK_BOOTSTRAP_WORKSPACE_PATH: join(fixture, "workspace"),
      COWORK_CONTROL_PLANE_HOST: "127.0.0.1",
      COWORK_CONTROL_PLANE_PORT: String(port),
      ...(decisionOnly ? { COWORK_WEB_ENABLED: "1" } : {}),
      COWORK_WEB_PUBLIC_ORIGIN: origin,
      COWORK_WEB_TRUSTED_PROXY_ADDRESSES: "127.0.0.1",
      COWORK_IMPORT_ENV_SETTINGS: "1",
      COWORK_SKIP_ENV_FILE: "1",
      COWORK_GOOGLE_WORKSPACE_EMAIL: "inbox@example.invalid",
      COWORK_GOOGLE_WORKSPACE_CLIENT_ID: "p0-synthetic-google-client",
      COWORK_GOOGLE_WORKSPACE_REFRESH_TOKEN: "p0-synthetic-google-secret",
      COWORK_GOOGLE_WORKSPACE_SCOPES:
        "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/chat.messages",
      COWORK_INBOX_SMOKE_DELIVERY_LOG: logFile,
      NODE_OPTIONS: "--require=" + JSON.stringify(providerFixture),
    },
    "daemon",
  );
  const cli = async (method) => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["bin/coworkctl.js", "--url", ws, "call", method],
      {
        timeout: 7000,
        env: { ...cleanEnv, COWORK_CONTROL_PLANE_TOKEN: token },
      },
    );
    const packet = JSON.parse(stdout);
    assert(packet.ok);
    return packet.payload;
  };
  token = await poll(
    "daemon token ready",
    async () => (await readFile(logs[0], "utf8")).match(/Control Plane token: (\S+)/)?.[1],
  );
  assert.equal((await cli("automation.runtime.status")).scheduler, "owned");
  const before = await cli("web.status");
  async function enableFromDesktop() {
    assert.equal(before.enabled, false);
    assert.equal(before.canChangeEnabled, true);
    console.log("Daemon owns its scheduler with browser access initially off.");

    const debugPort = await freePort();
    const devPort = await freePort();
    const desktop = start(
      "npm",
      ["run", "dev"],
      {
        COWORK_USER_DATA_DIR: join(fixture, "desktop"),
        COWORK_BACKGROUND_AUTOSTART: "0",
        COWORK_DEV_BRAND_APP: "0",
        COWORK_DEV_SERVER_PORT: String(devPort),
        COWORK_REMOTE_DEBUGGING_PORT: String(debugPort),
      },
      "desktop",
    );
    const cdp = await poll(
      "desktop CDP",
      () => chromium.connectOverCDP("http://127.0.0.1:" + debugPort),
      90_000,
    );
    closeables.push(() => cdp.close());
    const desktopPage = await poll("desktop renderer", () =>
      cdp
        .contexts()
        .flatMap((context) => context.pages())
        .find((page) => page.url().startsWith("http://127.0.0.1:" + devPort)),
    );
    await desktopPage.waitForFunction(
      () => typeof window.electronAPI?.connectRemoteGateway === "function",
    );
    const remote = await desktopPage.evaluate(
      async ({ ws, token }) =>
        window.electronAPI.connectRemoteGateway({
          enabled: true,
          url: ws,
          token,
          deviceName: "P0 fixture daemon",
        }),
      { ws, token },
    );
    assert(remote.ok, JSON.stringify(remote));
    const daemonDevice = await desktopPage.evaluate(async () =>
      (await window.electronAPI.listManagedDevices()).devices.find(
        (device) => device.role === "remote" && device.status === "connected",
      ),
    );
    assert(daemonDevice);
    const seenOwner = await desktopPage.evaluate(
      async (deviceId) =>
        window.electronAPI.deviceProxyRequest({ deviceId, method: "automation.runtime.status" }),
      daemonDevice.id,
    );
    assert.equal(seenOwner.payload.scheduler, "owned");
    console.log("Running Electron Desktop connected to the daemon via Devices.");
    const enabled = await desktopPage.evaluate(
      async (deviceId) =>
        window.electronAPI.deviceProxyRequest({
          deviceId,
          method: "web.setEnabled",
          params: { enabled: true },
        }),
      daemonDevice.id,
    );
    assert.equal(enabled.ok, true, JSON.stringify(enabled));
    assert.equal(enabled.payload.appUrl, origin + "/app/");
    assert.equal(enabled.payload.remote, true);
    console.log("Desktop enabled browser access on the HTTPS-configured daemon.");

    return async () => {
      await cdp.close();
      process.kill(-desktop.pid, "SIGTERM");
      await poll("desktop quit", () => desktop.exitCode !== null || desktop.signalCode !== null);
    };
  }
  // Existing headless-only hosts can exercise the paired decision without launching Desktop.
  const quitDesktop = decisionOnly ? null : await enableFromDesktop();
  if (decisionOnly) assert.equal(before.enabled, true);

  const browser = await chromium.launch({
    headless: true,
  });
  closeables.push(() => browser.close());
  const unexpectedActions = new Set();
  async function pair(viewport, isMobile = false) {
    const context = await browser.newContext({
      viewport,
      isMobile,
      hasTouch: isMobile,
      ignoreHTTPSErrors: true,
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    const page = await context.newPage();
    await page.addInitScript(() => {
      window.addEventListener("cowork-browser-unsupported-action", (event) => {
        console.warn("Unexpected browser action " + event.detail.method);
      });
    });
    page.on("console", (log) => {
      if (log.text().startsWith("Unexpected browser action ")) unexpectedActions.add(log.text());
    });
    const { url } = await cli("web.signInLink");
    await page.goto(url);
    await poll("browser connected", () =>
      page.evaluate(async () => {
        if (typeof window.electronAPI?.getRoutineWorkflowCapabilities !== "function") return false;
        return (await window.electronAPI.getRoutineWorkflowCapabilities()).templates.length > 0;
      }),
    );
    return page;
  }
  async function showAutomationActivity(page) {
    const rail = page.locator('.sidebar-rail [data-destination="automations"]');
    const skip = page.getByRole("button", { name: "Skip onboarding" });
    const start = page.getByRole("button", { name: "Start", exact: true });
    const security = page.getByRole("dialog", { name: "Before you start" });
    try {
      await poll(
        "automation navigation",
        async () => {
          if (await skip.isVisible()) await skip.click();
          else if (await page.getByRole("heading", { name: "Welcome to CoWork OS" }).isVisible()
            && await start.isVisible()) await start.click();
          else if (await security.isVisible()) {
            await security.getByRole("checkbox", { name: "Don't show this again" }).check();
            await security.getByRole("button", { name: "I understand the risks" }).click();
          } else if (await rail.isVisible()) return true;
          else if (
            await page.getByRole("button", { name: "Show sidebar", exact: true }).isVisible()
          )
            await page.getByRole("button", { name: "Show sidebar", exact: true }).click();
          return false;
        },
        18_000,
      );
      await rail.click({ timeout: 12_000 });
      await page.getByRole("button", { name: "Activity", exact: true }).click({ timeout: 12_000 });
      const workflowRow = page
        .getByRole("button", { name: /Synthetic recurring inbox brief/ })
        .filter({ hasText: /linked workflow evidence|Workflow run/ });
      await workflowRow.click({ timeout: 12_000 });
    } catch (error) {
      await page.screenshot({ path: join(fixture, "browser-navigation.png") });
      console.error((await page.locator("body").ariaSnapshot()).slice(0, 7000));
      throw error;
    }
  }
  const first = await pair({ width: 1270, height: 880 });
  await first.evaluate(
    async ({ modelPort }) => {
      const api = window.electronAPI;
      const settings = await api.getLLMSettings();
      const result = await api.saveLLMSettings({
        ...settings,
        providerType: "openai-compatible",
        modelKey: "p0-synthetic",
        openaiCompatible: {
          baseUrl: "http://127.0.0.1:" + modelPort + "/v1",
          model: "p0-synthetic",
          apiKey: "p0-synthetic-model-key",
        },
      });
      if (!result.success) throw new Error("Model fixture setup failed " + JSON.stringify(result));
      if ((await api.getLLMSettings()).providerType !== "openai-compatible")
        throw new Error("Model did not persist");
    },
    { modelPort },
  );
  const mobile = await pair({ width: 430, height: 920 }, true);
  const webCaps = await first.evaluate(async () => {
    const api = window.electronAPI;
    const result = await api.getRoutineWorkflowCapabilities();
    return {
      runtime: result.runtime,
      workflows: result.templates.map((template) => template.id),
      accounts: (await api.getGoogleWorkspaceSettings()).accounts,
    };
  });
  assert.deepEqual(webCaps.accounts, [{ email: "inbox@example.invalid" }]);
  console.log(
    "Paired desktop-width and phone-width browsers. Google account appears without credentials.",
  );

  const routineId = await first.evaluate(async () => {
    const api = window.electronAPI;
    const [{ templates }, workspaces] = await Promise.all([
      api.getRoutineWorkflowCapabilities(),
      api.listWorkspaces(),
    ]);
    const workflow = structuredClone(
      templates.find((item) => item.id === "daily-unread-email-recap").workflow,
    );
    workflow.accountBindings = { "google-workspace": "inbox@example.invalid" };
    const earliest = Date.now() + 25_000;
    const firstOccurrence = new Date(Math.ceil(earliest / 60_000) * 60_000);
    workflow.nodes.find((node) => node.id === "starter").config = {
      scheduleKind: "cron",
      expression: `${firstOccurrence.getUTCMinutes()} ${firstOccurrence.getUTCHours()} * * *`,
      timezone: "UTC",
    };
    workflow.nodes.find((node) => node.id === "notify").config.spaceName = "spaces/p0test";
    const created = await api.createRoutine({
      name: "Synthetic recurring inbox brief",
      enabled: false,
      workspaceId: workspaces.find((item) => !item.isTemp).id,
      instructions: "Prepare a synthetic inbox brief.",
      executionTarget: { kind: "workspace" },
      contextBindings: {},
      outputs: [{ kind: "task_only" }],
      approvalPolicy: { mode: "confirm_external" },
      connectorPolicy: { mode: "prefer", connectorIds: [] },
      workflow,
    });
    const [version] = await api.listRoutineWorkflowVersions(created.id);
    await api.activateRoutineWorkflowVersion(created.id, version.id);
    return created.id;
  });
  const scheduled = JSON.parse(
    await readFile(join(fixture, "daemon", "cron", "jobs.json"), "utf8"),
  );
  const jobs = scheduled.jobs.filter((job) => job.name.includes("Synthetic recurring inbox brief"));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].schedule.kind, "cron");
  await quitDesktop?.();
  assert.equal(daemon.exitCode, null);
  const waiting = await poll(
    "scheduled workflow waiting",
    async () => {
      const runs = await first.evaluate(
        (id) => window.electronAPI.listRoutineWorkflowRuns(id, 10),
        routineId,
      );
      if (runs[0]?.status === "failed") {
        throw new Error(
          JSON.stringify(
            await first.evaluate(
              (id) => window.electronAPI.listRoutineWorkflowRunSteps(id),
              runs[0].id,
            ),
          ),
        );
      }
      return runs.find((run) => run.status === "waiting_for_approval");
    },
    112_000,
  );
  console.log("Desktop is off. Scheduled workflow reached its delivery review in the daemon.");
  const lookup = (page) =>
    page.evaluate((id) => window.electronAPI.listRoutineWorkflowRunSteps(id), waiting.id);
  const review = (await lookup(mobile)).find((step) => step.operation === "chat.notify");
  assert.equal(review.input.text, summary);
  const decision = (page, approval) =>
    page.evaluate(
      ({ runId, approval }) =>
        window.electronAPI.respondToRoutineWorkflowApproval({
          runId,
          stepId: approval.id,
          approvalId: approval.approvalId,
          reviewDigest: approval.reviewDigest,
          approved: true,
        }),
      { runId: waiting.id, approval },
    );
  await showAutomationActivity(first);
  await showAutomationActivity(mobile);
  const reviewLink = mobile.getByRole("link", { name: "Open review link", exact: true });
  const dialog = mobile.getByRole("dialog", { name: "Review action" });
  const approve = dialog.getByRole("button", { name: "Approve once", exact: true });
  const firstUrl = await first.getByRole("link", { name: "Open review link", exact: true })
    .getAttribute("href", { timeout: 12_000 });
  assert.equal(firstUrl, await reviewLink.getAttribute("href", { timeout: 12_000 }));
  assert.equal(new URL(firstUrl).origin, origin);
  assert.equal(new URL(firstUrl).search, "");
  assert(!firstUrl.includes("spaces") && !firstUrl.includes("Synthetic"));
  // Open the desktop link in a separately paired browser. The link carries no sign-in data.
  await mobile.goto(firstUrl);
  await dialog.getByText("spaces/p0test", { exact: true }).waitFor();
  await dialog.getByText(review.reviewDigest.slice(0, 12), { exact: true }).waitFor();
  await dialog.getByText(summary, { exact: false }).waitFor();
  await dialog.getByText("Message to send", { exact: true }).waitFor();
  assert(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth));
  await mobile.screenshot({ path: join(testDir, "phone-linked-review.png") });
  await approve.click({ timeout: 12_000 });
  const retry = await poll("new delivery review", async () => {
    const step = (await lookup(mobile)).find((item) => item.operation === "chat.notify");
    return step.approvalId !== review.approvalId && step.status === "waiting_for_approval" && step;
  });
  await dialog.getByText(/Another review is needed/).waitFor();
  await mobile.reload();
  await dialog.getByText(/expired, changed or was answered/).waitFor();
  assert.equal(await approve.count(), 0);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  const reconnectUrl = mobile.url();
  await mobile.reload();
  assert.equal(new URL(mobile.url()).origin, new URL(reconnectUrl).origin);
  await showAutomationActivity(mobile);
  await mobile.locator(".studio-activity-header code").filter({ hasText: waiting.id }).waitFor();
  assert.equal(
    (await lookup(mobile)).find((item) => item.operation === "chat.notify").approvalId,
    retry.approvalId,
  );
  await mobile
    .getByText(/Google Chat did not return a delivery receipt/)
    .first()
    .waitFor();
  const retryUrl = await reviewLink.getAttribute("href");
  assert.notEqual(firstUrl, retryUrl);
  await mobile.goto(retryUrl);
  await dialog.getByText(/Google Chat did not return a delivery receipt/).waitFor();
  await mobile.screenshot({ path: join(testDir, "phone-delivery-recovery.png") });
  await approve.click({ timeout: 12_000 });
  await dialog.getByText(/Decision recorded/).waitFor();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await poll("completed approval", async () =>
    (await lookup(first)).some(
      (step) => step.operation === "chat.notify" && step.status === "completed",
    ),
  );
  assert.equal((await decision(first, retry)).status, "completed");
  const receipt = (await lookup(first)).find((step) => step.operation === "chat.notify");
  assert.equal(receipt.output.message.name, "spaces/p0test/messages/only-message");
  const mobileReceipt = (await lookup(mobile)).find((step) => step.operation === "chat.notify");
  assert.equal(mobileReceipt.status, receipt.status);
  assert.equal(mobileReceipt.output.message.name, receipt.output.message.name);
  const remainingJobs = JSON.parse(
    await readFile(join(fixture, "daemon", "cron", "jobs.json"), "utf8"),
  );
  assert.equal(remainingJobs.jobs.filter(({ id }) => id === jobs[0].id).length, 1);
  assert.deepEqual((await readFile(logFile, "utf8")).trim().split("\n").map(JSON.parse), [
    { requestId: review.id, create: true },
    { requestId: review.id, create: false },
  ]);
  await mobile
    .locator(".studio-step-timeline article")
    .filter({ hasText: "chat.notify" })
    .getByText("completed", { exact: true })
    .waitFor();
  assert.deepEqual([...unexpectedActions], []);
  console.log(
    "Daily recurrence persisted. A reconnected phone-size browser and desktop-size browser shared one Chat receipt after a safe retry.",
  );
} catch (error) {
  console.error(error);
  console.error("Logs:", logs.join(" "));
  process.exitCode = 1;
} finally {
  for (const close of closeables.reverse()) {
    try {
      await close();
    } catch {}
  }
}
