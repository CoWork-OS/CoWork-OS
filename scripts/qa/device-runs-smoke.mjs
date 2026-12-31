// node scripts/qa/drive-desktop.mjs scripts/qa/device-runs-smoke.mjs --shots=/tmp/device-runs
// Needs build:electron, build:react and build:daemon. The second host is a real
// headless daemon on loopback with a separate database and a scripted Ollama.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import path from "node:path";
import os from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { BoundedControlPlaneClient } from "./run_battery.cjs";

const host = "127.0.0.1";
async function listen(server) {
  server.listen(0, host);
  await once(server, "listening");
  return server.address().port;
}

export default async function run({ app, page, profile, seeded, shot, relaunch, model }) {
  if (process.env.COWORK_QA_ROOM_CLI === "1") {
    const backup = fs.mkdtempSync(path.join(profile, "mounted-"));
    await app.evaluate((_, dir) => {
      process.env.COWORK_ROOM_BLOB_DIR = dir;
    }, backup);
  }
  const remote = path.join(profile, "second-host");
  const folder = path.join(remote, "workspace");
  fs.mkdirSync(folder, { recursive: true });
  let asked = process.env.COWORK_QA_ROOMS === "1";
  const failover = process.env.COWORK_QA_FAILOVER === "1";
  const ownerOffline = process.env.COWORK_QA_OWNER_OFFLINE === "1";
  let releaseDependency;
  const dependency = new Promise((resolve) => {
    releaseDependency = resolve;
  });
  let posted = false;
  let commandRequested = false;
  const command = "printf 'reviewed' > review-proof.txt";
  const provider = http.createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/api/tags")
      return res.end(
        JSON.stringify({
          models: [{ name: "fixture-model:latest", model: "fixture-model:latest" }],
        }),
      );
    if (req.url !== "/api/chat")
      return res.end(
        JSON.stringify({
          model_info: { "llama.context_length": 32768 },
          details: { family: "llama" },
        }),
      );
    let body = "";
    for await (const chunk of req) body += chunk;
    const input = JSON.parse(body);
    // Keep the worker alive on a provider request across a transport partition.
    if (failover && body.includes("List possible workshop venues")) return;
    if (ownerOffline && body.includes("Draft the first workshop note")) await dependency;
    const message = { role: "assistant", content: "The workshop brief is ready." };
    if (
      !commandRequested &&
      body.includes("review-proof.txt") &&
      input.tools?.some((t) => t.function?.name === "run_command")
    ) {
      commandRequested = true;
      message.content = "";
      message.tool_calls = [{ function: { name: "run_command", arguments: { command } } }];
    } else if (
      !posted &&
      body.includes("Share the workshop outline") &&
      input.tools?.some((t) => t.function?.name === "team_room")
    ) {
      posted = true;
      message.content = "";
      message.tool_calls = [
        {
          function: {
            name: "team_room",
            arguments: { kind: "message", text: "The outline is ready for review." },
          },
        },
      ];
    } else if (!asked && input.tools?.some((t) => t.function?.name === "request_user_input")) {
      asked = true;
      message.content = "";
      message.tool_calls = [
        {
          function: {
            name: "request_user_input",
            arguments: {
              questions: [
                {
                  id: "audience",
                  header: "Audience",
                  question: "Who should read the brief?",
                  options: [
                    { label: "Staff", description: "Internal team" },
                    { label: "Partners", description: "External readers" },
                  ],
                },
              ],
            },
          },
        },
      ];
    }
    res.end(
      JSON.stringify({
        model: input.model,
        message,
        done: true,
        done_reason: "stop",
        prompt_eval_count: 20,
        eval_count: 10,
      }),
    );
  });
  const modelPort = await listen(provider);
  const probe = net.createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));
  const child = spawn(
    process.execPath,
    [
      path.resolve("dist/daemon/daemon/main.js"),
      "--headless",
      "--enable-control-plane",
      "--import-env-settings",
      "--user-data-dir",
      remote,
    ],
    {
      // The daemon imports and renames a .env file in its folder, so never start it in the checkout.
      cwd: remote,
      env: {
        HOME: remote,
        PATH: process.env.PATH,
        TMPDIR: remote,
        COWORK_USER_DATA_DIR: remote,
        COWORK_DISABLE_OS_KEYCHAIN: "1",
        COWORK_DISABLE_UPDATE_CHECK: "1",
        COWORK_BACKGROUND_AUTOSTART: "0",
        COWORK_HEADLESS: "1",
        // An unattended daemon denies inline asks by default. Opt this fixture into
        // the supported approval queue to exercise the remote approval transport.
        COWORK_APPROVAL_PROMPTS: "on",
        COWORK_CONTROL_PLANE_HOST: host,
        COWORK_CONTROL_PLANE_PORT: String(port),
        COWORK_IMPORT_ENV_SETTINGS: "1",
        COWORK_SKIP_ENV_FILE: "1",
        COWORK_LLM_PROVIDER: "ollama",
        OLLAMA_BASE_URL: `http://${host}:${modelPort}`,
        OLLAMA_MODEL: "fixture-model",
      },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 420000,
    },
  );
  const done = once(child, "close");
  let logs = "";
  const collect = (chunk) => {
    logs += chunk;
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const id = "qa-device";
  const url = `ws://${host}:${port}`;
  let kitDir;
  let client;
  try {
    for (let i = 0; i < 300 && !logs.includes("Control Plane listening:"); i++) await delay(100);
    const token = logs.match(/Control Plane token: (\S+)/)?.[1];
    assert.ok(token, "Disposable host did not start");
    client = new BoundedControlPlaneClient({ url, token, deviceName: "device-runs-qa" });
    await client.connect(Date.now() + 5000);
    const request = (method, params) => client.request(method, params, Date.now() + 5000);
    const { workspace } = await request("workspace.create", { name: "Workshop", path: folder });
    const connect = async () => {
      const connected = await page.evaluate(
        async ({ id, url, token }) => {
          const api = window.electronAPI;
          const config = { url, token, deviceName: "Workshop PC" };
          const device = {
            id,
            name: "Workshop PC",
            role: "remote",
            purpose: "general",
            transport: "direct",
            status: "disconnected",
            platform: "linux",
            taskNodeId: "remote-gateway:" + id,
            config,
          };
          await api.saveControlPlaneSettings({
            managedDevices: [device],
            activeManagedDeviceId: id,
            savedRemoteDevices: [{ id, name: device.name, config }],
          });
          return (await api.connectDevice(id)).ok;
        },
        { id, url, token },
      );
      assert.ok(connected);
      await page.locator('.sidebar-rail button[aria-label="More"]').click();
      await page.getByRole("menuitem", { name: "Devices", exact: true }).click();
    };
    await connect();
    if (process.env.COWORK_QA_ROOMS === "1") {
      // Two disposable repositories share a commit, with different current
      // heads. Handoff must use the sender's commit and leave both heads alone.
      const source = seeded.workspace.path;
      assert.equal(source, path.join(profile, "workspace"));
      const git = (cwd, ...args) =>
        execFileSync(
          "git",
          [
            "-c",
            "user.name=Room Test",
            "-c",
            "user.email=room@example.test",
            "-c",
            "commit.gpgsign=false",
            ...args,
          ],
          {
            cwd,
            encoding: "utf8",
            env: {
              PATH: process.env.PATH,
              HOME: profile,
              TMPDIR: remote,
              GIT_CONFIG_NOSYSTEM: "1",
            },
          },
        ).trim();
      git(source, "init", "-b", "main");
      fs.writeFileSync(
        path.join(source, ".gitignore"),
        ".cowork/\n.cowork-worktrees/\n.DS_Store\n",
      );
      fs.writeFileSync(path.join(source, "outline.md"), "Original");
      git(source, "add", ".gitignore", "outline.md");
      git(source, "commit", "-m", "Workshop outline");
      const pinned = git(source, "rev-parse", "HEAD");
      git(folder, "init", "-b", "main");
      git(folder, "fetch", source, "main");
      git(folder, "checkout", "-b", "workshop", "FETCH_HEAD");
      fs.writeFileSync(path.join(folder, "outline.md"), "Local draft");
      git(folder, "commit", "-am", "Local draft");
      const target = git(folder, "rev-parse", "HEAD");
      assert.notEqual(pinned, target);
      model.reply = () =>
        "The workshop outline is ready for review. The next step is to confirm a venue with the organizing team.";
      const room = page.getByRole("region", { name: "Team rooms" });
      const managed = process.env.COWORK_QA_DIRECTORY === "1";
      if (managed) {
        await room.getByText("Organizations", { exact: true }).click();
        await room.getByLabel("Directory host").selectOption(id);
        await room.getByLabel("Organization name").fill("Workshop Studio");
        await room.getByLabel("Team name").fill("Design");
        await room.getByLabel("Owner name").fill("Workspace lead");
        await room.getByText("Create organization", { exact: true }).click();
        await room.getByLabel("Device to enroll").selectOption(id);
        await room.getByText("Save member", { exact: true }).click();
        await room.getByText("2 members", { exact: false }).waitFor();
        await room.getByText("Organization policy", { exact: true }).click();
        await room.getByText("Allow encrypted bucket backups").check();
        await room.getByText("Save policy").click();
        await room.getByText(/Directory activity · revision 3/).waitFor();
        await room.getByText("Organization policy", { exact: true }).click();
        await room.scrollIntoViewIfNeeded();
        await shot("directory");
        await room.getByText("New managed room").click();
      } else await room.getByText("New room").click();
      await room.getByLabel("Room name").fill("Workshop planning");
      await room.getByRole("checkbox", { name: "Workshop PC" }).check();
      await room.getByLabel("Room workspace on This device").selectOption(seeded.workspace.id);
      await room.getByLabel("Room workspace on Workshop PC").selectOption(workspace.id);
      await room.getByLabel("Skills on Workshop PC").fill("Writing");
      if (process.env.COWORK_QA_ROOM_CLI === "1")
        await room.getByLabel("External clients").selectOption("read");
      await room.getByText("Create room").click();
      await room.getByLabel("Room message").waitFor({ timeout: 15000 });
      await room.getByLabel("Room message").fill("Please review the venue shortlist.");
      await room.getByText("Send message").click();
      await room.getByText(/1 received/).waitFor({ timeout: 22000 });
      await room.scrollIntoViewIfNeeded();
      await shot("room-chat");
      if (process.env.COWORK_QA_ROOM_CLI === "1") {
        const roomId = await room.getByLabel("Open room").inputValue();
        const output = execFileSync(
          process.execPath,
          ["dist/cli/cli/main.js", "room", "read", roomId, "--remote", "--json"],
          {
            timeout: 20000,
            encoding: "utf8",
            env: {
              HOME: remote,
              PATH: process.env.PATH,
              TMPDIR: remote,
              COWORK_CONTROL_PLANE_URL: url,
              COWORK_CONTROL_PLANE_TOKEN: token,
            },
          },
        );
        assert.equal(
          JSON.parse(output).messages.at(-1).data.text,
          "Please review the venue shortlist.",
        );
        console.log("127.0.0.1: CLI read the replicated public message.");
      }
      await room.getByRole("button", { name: "Work", exact: true }).click();
      if (managed) {
        await room.getByLabel("Room assignment").fill("Draft a workshop outline.");
        await room.getByLabel("Assign to").selectOption("2");
        await room.getByText("Execute with approvals").check();
        await room.getByText("Assign task").click();
        await room.getByText("Approve assignment").waitFor();
        assert.equal((await request("task.list", { workspaceId: workspace.id })).tasks.length, 0);
        await room.getByText("Approve assignment").click();
        await room.getByText(/Workshop PC · completed/).waitFor({ timeout: 45000 });
        await room.scrollIntoViewIfNeeded();
        await shot("managed-room");
        await room.getByText("Organizations", { exact: true }).click();
        await room.getByLabel("Directory host").selectOption(id);
        await room.getByText("Pause managed rooms").click();
        await room.getByText("Resume managed rooms").waitFor();
        await room.getByText("Organizations", { exact: true }).click();
        await room.getByText(/Managed by Workshop Studio · paused/).waitFor();
        ({ page } = await relaunch());
        await connect();
        const reopened = page.getByRole("region", { name: "Team rooms" });
        await reopened.getByLabel("Open room").selectOption({ label: "Workshop planning" });
        await reopened.getByText(/Managed by Workshop Studio · paused/).waitFor();
        await reopened.getByText("Organizations", { exact: true }).click();
        await reopened.getByLabel("Directory host").selectOption(id);
        await reopened.getByText("Resume managed rooms").click();
        await reopened.getByText("Pause managed rooms").waitFor();
        await reopened.getByText("Organizations", { exact: true }).click();
        await reopened.getByText(/Managed by Workshop Studio · active/).waitFor();
        console.log(
          "127.0.0.1: remote directory enrollment, mandatory approval, execution, pause, restart and resume verified.",
        );
        return;
      }
      if (ownerOffline) {
        await room.getByLabel("Room assignment").fill("Draft the first workshop note.");
        await room.getByLabel("Assign to").selectOption("2");
        await room.getByText("Execute with approvals").check();
        await room.getByText("Assign task").click();
        await room.getByText(/Workshop PC · running/).waitFor({ timeout: 40000 });
        await room.getByLabel("Room assignment").fill("Summarize the finished workshop note.");
        await room.getByLabel("Assign to").selectOption("1");
        await room.getByLabel("Offline failover").selectOption("2");
        await room.getByText("Execute with approvals").check();
        await room.getByText("Dependencies, results and resources").click();
        await room.getByLabel("Start after").selectOption({ index: 0 });
        await room.getByText("Assign task").click();
        await room.getByText(/This device · acknowledged/).waitFor({ timeout: 16000 });
        await delay(9500);
        await page.evaluate((id) => window.electronAPI.disconnectDevice(id), id);
        releaseDependency();
        const started = Date.now();
        for (let i = 0; i < 118; i++) {
          const { tasks } = await request("task.list", { workspaceId: workspace.id });
          if (tasks.length === 2 && tasks.every((t) => t.status === "completed")) break;
          await delay(1000);
        }
        const { tasks } = await request("task.list", { workspaceId: workspace.id });
        assert.equal(tasks.length, 2);
        assert.ok(tasks.every((t) => t.status === "completed"));
        assert.ok(Date.now() - started > 50000);
        assert.ok(
          await page.evaluate(async (id) => (await window.electronAPI.connectDevice(id)).ok, id),
        );
        await room
          .getByText(/Workshop PC · completed/)
          .nth(1)
          .waitFor({ timeout: 25000 });
        await room
          .getByText(/Workshop PC · completed/)
          .nth(1)
          .click();
        await room.getByText("Recovered on backup").waitFor();
        await room.locator(".tr-scroll").scrollIntoViewIfNeeded();
        await shot("owner-offline");
        console.log(
          "127.0.0.1: standby completed the owner’s dependent assignment while the owner was offline.",
        );
        return;
      }
      await room.getByLabel("Room assignment").fill("Share the workshop outline in the team room.");
      await room.getByLabel("Required skill").fill("Writing");
      await room.getByText("Dependencies, results and resources").click();
      await room.getByText("Hand off the current clean Git branch", { exact: false }).check();
      await room.getByText("Dependencies, results and resources").click();
      await room.getByText("Execute with approvals").check();
      await room.getByText("Assign task").click();
      await room.getByText(/Workshop PC · (completed|failed)/).waitFor({ timeout: 45000 });
      assert.ok(
        await room.getByText("Workshop PC · completed").isVisible(),
        "Remote handoff failed",
      );
      const worktrees = new DatabaseSync(path.join(remote, "cowork-os.db"), { readOnly: true });
      try {
        const record = worktrees.prepare("SELECT base_commit FROM worktree_info").get();
        assert.equal(record?.base_commit, pinned);
        assert.equal(git(folder, "rev-parse", "HEAD"), target);
        assert.equal(fs.readFileSync(path.join(folder, "outline.md"), "utf8"), "Local draft");
        console.log(
          "127.0.0.1: confirmed remote worktree at the sender's commit and retained the receiving checkout.",
        );
      } finally {
        worktrees.close();
      }
      await room.scrollIntoViewIfNeeded();
      await room.getByLabel("Room assignment").fill("Summarize the finished workshop outline.");
      await room.getByLabel("Assign to").selectOption("1");
      await room.getByText("Execute with approvals").check();
      await room.getByText("Dependencies, results and resources").click();
      await room.getByLabel("Start after").selectOption({ index: 0 });
      await room.getByText("Require owner approval before starting").check();
      await room.getByText("Assign task").click();
      await room.getByText("Approve assignment").waitFor();
      await shot("assignment-approval");
      await room.getByText("Approve assignment").click();
      await room.getByText(/This device · (completed|failed)/).waitFor({ timeout: 45000 });
      assert.ok(
        await room.getByText("This device · completed").isVisible(),
        "Local dependent task failed",
      );
      await room.getByText("Dependencies, results and resources").click();
      await room.getByText("Workshop PC · completed").click();
      await room.getByText("Open task on Workshop PC").waitFor();
      await room.locator(".tr-scroll").scrollIntoViewIfNeeded();
      await shot("room-work");
      await room.getByRole("button", { name: "Messages", exact: true }).click();
      await room.getByText("The outline is ready for review.").waitFor({ timeout: 12000 });
      await room.getByRole("button", { name: "Documents" }).click();
      await room.getByText("New shared document").click();
      await room.getByLabel("Document name").fill("brief.md");
      await room.getByLabel("Document content").fill("Workshop outline");
      await room.getByText("Publish version").click();
      await room.getByText(/brief.md/).waitFor();
      if (process.env.COWORK_QA_ROOM_CLI === "1") {
        await room.getByLabel("Share attachment").setInputFiles({
          name: "notes.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.6\nRoom fixture\n%%EOF"),
        });
        await room.getByText(/Download notes.pdf/).waitFor();
        await room.getByText("Back up shared files to mounted storage").click();
        await room.getByText(/2 encrypted files verified/).waitFor();
        await shot("documents");
      }
      await room.getByText("Activity", { exact: true }).click();
      await room.scrollIntoViewIfNeeded();
      await shot("room-activity");
      ({ page } = await relaunch());
      await connect();
      const reopened = page.getByRole("region", { name: "Team rooms" });
      await reopened.getByLabel("Open room").selectOption({ label: "Workshop planning" });
      await reopened.getByText("The outline is ready for review.").waitFor({ timeout: 12000 });
      await reopened.getByRole("button", { name: "Documents" }).click();
      await reopened.getByText(/brief.md/).waitFor();
      console.log(
        "127.0.0.1: room receipt, automatic assignment, dependency, agent reply and document after relaunch verified.",
      );
      return;
    }
    const coordinatorTest = process.env.COWORK_QA_COORDINATOR === "1";
    const bucketTest = coordinatorTest || process.env.COWORK_QA_BUCKET === "1";
    // Only the disposable Electron process uses this disk-backed provider.
    // Replace the HTTP boundary before selecting any test destination.
    async function installBucket() {
      await app.evaluate(
        ({ app }, dir) => {
          const path = process.getBuiltinModule("node:path");
          const fs = process.getBuiltinModule("node:fs");
          const require = process
            .getBuiltinModule("node:module")
            .createRequire(path.join(app.getAppPath(), "package.json"));
          const adapter = Object.keys(require.cache).find((name) =>
            name.endsWith(path.join("control-plane", "room-bucket.js")),
          );
          const module = adapter && require.cache[adapter];
          if (
            !module?.exports.RoomBucket ||
            !(
              dir === path.join(process.env.COWORK_USER_DATA_DIR, "qa-bucket") ||
              process.env.COWORK_USER_DATA_DIR === path.join(path.dirname(dir), "qa-standby")
            )
          )
            throw new Error("Missing test profile or bucket adapter");
          fs.mkdirSync(dir, { recursive: true });
          module.exports.RoomBucket.prototype.request = async function (hash, bytes, version) {
            if (!/^[a-f0-9]{64}$/.test(hash)) throw new Error("Invalid object name");
            const file = path.join(dir, hash);
            const current = fs.existsSync(file)
              ? String(fs.statSync(file, { bigint: true }).mtimeNs)
              : undefined;
            if (bytes) {
              if (version !== current) return new Response(null, { status: 412 });
              fs.writeFileSync(file, bytes, { flag: version ? "w" : "wx" });
              return new Response(null, { status: 200 });
            }
            return fs.existsSync(file)
              ? new Response(fs.readFileSync(file), { headers: { "x-goog-generation": current } })
              : new Response(null, { status: 404 });
          };
          process.env.COWORK_ROOM_BUCKET = "gs://workshop-example/cowork/runs";
        },
        path.join(profile, "qa-bucket"),
      );
    }
    let box;
    if (coordinatorTest) {
      ({ page, app } = await relaunch({ standby: true }));
      await installBucket();
      await connect();
      await page.getByRole("button", { name: "Coordinator recovery", exact: true }).click();
      box = [
        await page.getByLabel("This desktop’s public recovery key").inputValue(),
        (await request("room.identity", {})).box,
      ].join("\n");
      ({ page, app } = await relaunch());
      await connect();
    }
    if (bucketTest) await installBucket();
    const panel = page.getByRole("region", { name: "Device runs" });
    await panel.getByText("New device run").click();
    for (const [device, workspaceId, prompt] of [
      ["This device", seeded.workspace.id, "List ideas for the workshop."],
      [
        "Workshop PC",
        workspace.id,
        failover
          ? "List possible workshop venues."
          : "Ask who should read the workshop brief, then draft it.",
      ],
    ]) {
      await panel.getByRole("checkbox", { name: device, exact: true }).check();
      await panel.getByLabel("Workspace on " + device).selectOption(workspaceId);
      await panel.getByLabel("Task on " + device).fill(prompt);
    }
    if (failover) {
      await panel.getByLabel("Automatic offline failover").check();
      await panel.getByText("Start run").click();
      await panel.getByText(/Workshop PC · Ready for offline failover/).waitFor({ timeout: 26000 });
      const persisted = () =>
        fs.readFileSync(path.join(profile, "device-run-coordination.json"), "utf8");
      assert.ok(!persisted().includes("List possible workshop venues"));
      await page.evaluate((id) => window.electronAPI.disconnectDevice(id), id);
      await panel.getByText(/Workshop PC · Offline/).waitFor({ timeout: 18000 });
      await shot("offline");
      await panel
        .getByText(/Offline failover · Moved from Workshop PC to This device/)
        .waitFor({ timeout: 98000 });
      await panel.getByText("Completed", { exact: true }).nth(1).waitFor({ timeout: 25000 });
      await shot("takeover");
      assert.ok(
        await page.evaluate(async (id) => (await window.electronAPI.connectDevice(id)).ok, id),
      );
      for (let i = 0; i < 80; i++) {
        const { tasks } = await request("task.list", { workspaceId: workspace.id });
        if (tasks[0]?.status === "cancelled") break;
        await delay(250);
      }
      const { tasks } = await request("task.list", { workspaceId: workspace.id });
      assert.equal(tasks.length, 1);
      assert.equal(tasks[0].status, "cancelled");
      assert.equal(JSON.parse(persisted())[0].moves.length, 1);
      console.log("127.0.0.1: automatic failover completed once and the returning worker stopped.");
      return;
    }
    await panel.getByLabel("Mode on Workshop PC").selectOption("plan");
    await panel.getByLabel("Automatic task migration").check();
    await panel.getByLabel("Sync files between agents").check();
    await panel.getByText("Start run").scrollIntoViewIfNeeded();
    if (bucketTest) {
      const cloud = panel.getByLabel("Sync through an encrypted cloud bucket");
      await cloud.check();
      if (coordinatorTest) {
        await panel.getByLabel("Automatic coordinator failover").check();
        await panel.getByLabel("Standby public key").fill(box);
      }
      await panel.getByText("gs://workshop-example/cowork/runs").first().waitFor();
      await shot("bucket-preview");
    }
    await shot("assignments");
    await panel.getByText("Start run").click();
    await panel.getByText("Who should read the brief?").waitFor({ timeout: 25000 });
    await panel.getByText("Completed", { exact: true }).waitFor();
    const [runId] = fs.readdirSync(path.join(folder, "CoWork-Runs"));
    const localDir = path.join(seeded.workspace.path, "CoWork-Runs", runId);
    const remoteDir = path.join(folder, "CoWork-Runs", runId);
    async function publish(from, to, slot, text) {
      fs.writeFileSync(path.join(from, "outbox", "notes.md"), text);
      const hash = createHash("sha256").update(text).digest("hex");
      const dest = path.join(to, "inbox", "agent-" + slot, hash, "notes.md");
      for (let i = 0; i < 120 && !fs.existsSync(dest); i++) await delay(100);
      assert.equal(fs.readFileSync(dest, "utf8"), text);
      return dest;
    }
    async function kitDialogs() {
      await app.evaluate(({ dialog }, dir) => {
        const path = process.getBuiltinModule("node:path");
        if (!path.basename(dir).startsWith("qa-coordinator-kit-"))
          throw new Error("Missing QA folder");
        const choose = (options) => {
          const ext = options.filters[0].extensions[0];
          if (!["cwunlock", "cwrun"].includes(ext)) throw new Error("Unexpected dialog");
          return path.join(dir, ext, "CoWork OS." + ext);
        };
        const confirm = dialog.showMessageBox;
        dialog.showMessageBox = async (...args) =>
          /^(Create an offline coordinator recovery kit|Trust this kit)/.test(args.at(-1)?.message)
            ? { response: 1 }
            : confirm(...args);
        dialog.showSaveDialog = async (options) => ({ canceled: false, filePath: choose(options) });
        dialog.showOpenDialog = async (options) => ({
          canceled: false,
          filePaths: [choose(options)],
        });
      }, kitDir);
    }
    if (coordinatorTest) {
      kitDir = fs.mkdtempSync(path.join(os.tmpdir(), "qa-coordinator-kit-"));
      for (const ext of ["cwunlock", "cwrun"]) fs.mkdirSync(path.join(kitDir, ext));
      await kitDialogs();
      await panel.getByText(/Standby 2 · No recent check-in/).waitFor();
      await panel.getByText("Save recovery kit", { exact: true }).click();
      await panel.getByText(/Kit saved and verified/).waitFor();
      await panel.getByText("Verify kit", { exact: true }).click();
      await panel.getByText(/Kit verified against/).waitFor();
      await panel
        .getByText(/Coordinating here · Term 1/)
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
      await shot("offline-kit");
      await panel.getByText("Coordinator recovery code", { exact: true }).click();
      const ticket = await panel
        .getByLabel("Coordinator recovery code", { exact: true })
        .inputValue();
      await page.evaluate((id) => window.electronAPI.disconnectDevice(id), id);
      await panel.getByText("Offline · reconnect to sync").waitFor();
      const text = "Delivered after coordinator takeover";
      fs.writeFileSync(path.join(localDir, "outbox", "notes.md"), text);
      await panel.getByText(/1 saved · 1 pending/).waitFor({ timeout: 20000 });
      const dest = path.join(
        remoteDir,
        "inbox",
        "agent-1",
        createHash("sha256").update(text).digest("hex"),
        "notes.md",
      );
      assert.equal(fs.existsSync(dest), false);
      ({ page, app } = await relaunch({ standby: true, crash: true }));
      await installBucket();
      await connect();
      const other = page.getByRole("region", { name: "Device runs" });
      await other.getByRole("button", { name: "Coordinator recovery", exact: true }).click();
      await other.getByLabel("Run recovery code").fill(ticket);
      await other.getByText("Register standby").click();
      await other.getByText(/Standby · watching for takeover/).waitFor();
      await shot("standby");
      await other.getByText(/Coordinating here · Term 2/).waitFor({ timeout: 90000 });
      await other.getByText(/1 saved · 0 pending/).waitFor({ timeout: 20000 });
      assert.equal(fs.readFileSync(dest, "utf8"), text);
      await other.getByText(/End recovery for all coordinators/).waitFor();
      await shot("takeover");
      ({ page, app } = await relaunch({
        standby: true,
        crash: true,
        whileClosed() {
          fs.renameSync(path.join(profile, "qa-standby"), path.join(profile, "qa-retired"));
        },
      }));
      await installBucket();
      await connect();
      await kitDialogs();
      const replacement = page.getByRole("region", { name: "Device runs" });
      await replacement.getByRole("button", { name: "Coordinator recovery", exact: true }).click();
      await replacement.getByText("Recover from kit", { exact: true }).click();
      await replacement.getByText(/Standby · watching for takeover · Term 2/).waitFor();
      await replacement.getByText(/Coordinating here · Term 3/).waitFor({ timeout: 90000 });
      await replacement.getByText(/End recovery for all coordinators/).waitFor();
      await shot("replacement");
      await replacement.getByText("Stop coordination", { exact: true }).click();
      await replacement.getByText(/Coordination ended/).waitFor();
      // Exercise both confirmation outcomes on this disposable run only.
      const remove = replacement.getByText(/End recovery for all coordinators/);
      await page.evaluate(() => {
        window.confirm = () => false;
      });
      await remove.click();
      await replacement.getByText(/Coordination ended/).waitFor();
      await page.evaluate(() => {
        window.confirm = (text) => text.startsWith("End recovery for every coordinator?");
      });
      await remove.click();
      await replacement.getByLabel("Run history").waitFor({ state: "detached" });
      await replacement.getByRole("button", { name: "Coordinator recovery", exact: true }).click();
      await replacement.getByText("Recover from kit", { exact: true }).click();
      await replacement.getByText(/Check both kit files and the original bucket/).waitFor();
      assert.equal(fs.readFileSync(dest, "utf8"), text);
      console.log("127.0.0.1: confirmed removal invalidated the kit and kept delivered files.");
      console.log(
        "127.0.0.1: verified two-part kit and recovered term 3 on a fresh Electron profile.",
      );
      console.log(
        "127.0.0.1: independent standby took term 2 after coordinator crash and delivered the saved file.",
      );
      return;
    }
    const original = await publish(localDir, remoteDir, 1, "First draft");
    await publish(remoteDir, localDir, 2, "Review");
    console.log("127.0.0.1: same-named files arrived in both agent inboxes.");
    // Exceed the socket's default single-frame limit. Interrupt after a
    // partial receipt and confirm that the completed bytes are unchanged.
    const binary = Buffer.alloc(12 * 1024 * 1024 + 19);
    for (let i = 0; i < binary.length; i++) binary[i] = i % 256;
    const digest = createHash("sha256").update(binary).digest("hex");
    const revision = path.join(remoteDir, "inbox", "agent-1", digest);
    const received = path.join(revision, "sample.bin");
    fs.writeFileSync(path.join(localDir, "outbox", "sample.bin"), binary);
    let partial = 0;
    for (let i = 0; i < 1500 && !partial; i++) {
      if (fs.existsSync(revision)) {
        const part = fs.readdirSync(revision).find((name) => name.startsWith(".incoming-"));
        if (part) partial = fs.statSync(path.join(revision, part)).size;
      }
      if (!partial) await delay(10);
    }
    assert.ok(partial > 0 && partial < binary.length, "Expected a partial file");
    await page.evaluate((id) => window.electronAPI.disconnectDevice(id), id);
    await panel.getByText("Offline · reconnect to sync").waitFor();
    assert.equal(fs.existsSync(received), false);
    assert.ok(
      await page.evaluate(async (id) => (await window.electronAPI.connectDevice(id)).ok, id),
    );
    for (let i = 0; i < 300 && !fs.existsSync(received); i++) await delay(100);
    assert.ok(fs.readFileSync(received).equals(binary));
    assert.deepEqual(fs.readdirSync(revision), ["sample.bin"]);
    const text = "öğrenme\n".repeat(90000);
    await publish(remoteDir, localDir, 2, text);
    console.log(
      "127.0.0.1: verified",
      binary.length,
      "binary bytes after disconnect at",
      partial,
      "bytes, plus",
      Buffer.byteLength(text),
      "UTF-8 bytes in reverse.",
    );
    // Build the whole tree outside the outbox so a scan never sees a half-built fixture.
    const tree = path.join(profile, "Workshop files");
    fs.mkdirSync(path.join(tree, "Research", "Empty"), { recursive: true });
    fs.mkdirSync(path.join(tree, "Reports"));
    fs.writeFileSync(path.join(tree, "Research", "notes.md"), "Research notes");
    fs.writeFileSync(path.join(tree, "Reports", "notes.md"), "Report notes");
    const large = process.env.COWORK_QA_DEVICE_LARGE === "1";
    const blocks = large ? 257 : 2;
    const block = binary.subarray(0, 1024 * 1024);
    const expected = createHash("sha256");
    for (let i = 0; i < blocks; i++) {
      fs.appendFileSync(path.join(tree, "Reports", "sample.bin"), block);
      expected.update(block);
    }
    fs.renameSync(tree, path.join(localDir, "outbox", "Workshop files"));
    if (large) {
      await panel.getByText(/of 257\.0 MiB/).waitFor({ timeout: 60000 });
      await shot("folder-progress");
    }
    const inbox = path.join(remoteDir, "inbox", "agent-1");
    let receivedTree;
    for (let i = 0; i < (large ? 2400 : 240) && !receivedTree; i++) {
      receivedTree = fs
        .readdirSync(inbox)
        .map((name) => path.join(inbox, name, "Workshop files"))
        .find((dir) => fs.existsSync(dir));
      if (!receivedTree) await delay(100);
    }
    assert.ok(receivedTree, "No complete folder arrived");
    assert.deepEqual(fs.readdirSync(path.join(receivedTree, "Research", "Empty")), []);
    assert.equal(
      fs.readFileSync(path.join(receivedTree, "Research", "notes.md"), "utf8"),
      "Research notes",
    );
    assert.equal(
      fs.readFileSync(path.join(receivedTree, "Reports", "notes.md"), "utf8"),
      "Report notes",
    );
    const actual = createHash("sha256");
    for await (const data of fs.createReadStream(path.join(receivedTree, "Reports", "sample.bin")))
      actual.update(data);
    assert.equal(actual.digest("hex"), expected.digest("hex"));
    console.log(
      "127.0.0.1: verified a complete folder with same-named files, an empty directory and",
      blocks,
      "MiB of binary data.",
    );
    await panel.getByText("Pause coordination", { exact: true }).click();
    await panel.getByText("Resume coordination", { exact: true }).waitFor();
    const progress = () =>
      JSON.parse(fs.readFileSync(path.join(profile, "device-run-coordination.json"), "utf8")).find(
        (run) => run.runId === runId,
      );
    const before = progress();
    assert.equal(before.state, "paused");
    const relative = path.join("Reports", "sample.bin");
    const changed = path.join(localDir, "outbox", "Workshop files", relative);
    const handle = fs.openSync(changed, "r+");
    fs.writeSync(handle, Buffer.from([42]), 0, 1, 524288);
    fs.closeSync(handle);
    await panel.getByText("Resume coordination", { exact: true }).click();
    for (let i = 0; i < (large ? 2400 : 240) && progress().delivered === before.delivered; i++)
      await delay(100);
    const after = progress();
    assert.equal(after.sentBytes - before.sentBytes, 524288);
    const reused = blocks * block.length - 524288 + Buffer.byteLength("Research notesReport notes");
    assert.equal(after.reusedBytes - before.reusedBytes, reused);
    const revisedTree = fs
      .readdirSync(inbox)
      .map((name) => path.join(inbox, name, "Workshop files"))
      .find((dir) => dir !== receivedTree && fs.existsSync(dir));
    assert.ok(revisedTree);
    async function checksum(file) {
      const hash = createHash("sha256");
      for await (const data of fs.createReadStream(file)) hash.update(data);
      return hash.digest("hex");
    }
    assert.equal(await checksum(path.join(revisedTree, relative)), await checksum(changed));
    assert.notEqual(await checksum(path.join(receivedTree, relative)), await checksum(changed));
    console.log("127.0.0.1: one 512 KiB payload after pause and resume,", reused, "bytes reused.");
    await panel.getByText(large ? /256\.5 MiB reused/ : /1\.5 MiB reused/).waitFor();
    await shot("waiting");
    if (bucketTest) {
      assert.equal(after.cloud.uploaded - before.cloud.uploaded, 524288);
      assert.equal(after.cloud.downloaded - before.cloud.downloaded, 524288);
      assert.equal(after.cloud.pending, 0);
      assert.equal(after.cloud.saved, after.delivered);
      await panel.getByText("Stop coordination", { exact: true }).click();
      await panel.getByText("Restore saved revisions", { exact: true }).waitFor();
      fs.renameSync(original, path.join(profile, "previous.md"));
      ({ page, app } = await relaunch());
      await installBucket();
      await connect();
      const reopened = page.getByRole("region", { name: "Device runs" });
      await reopened.getByText("Restore saved revisions", { exact: true }).click();
      await reopened.getByText("Cloud restore complete.").waitFor({ timeout: 30000 });
      assert.equal(fs.readFileSync(original, "utf8"), "First draft");
      await reopened.locator(".dr-progress").scrollIntoViewIfNeeded();
      await shot("bucket-restored");
      console.log(
        "127.0.0.1: confirmed encrypted bucket sync, a 512 KiB delta and restore after relaunch.",
      );
      return;
    }
    const pending = await request("task.list", { workspaceId: workspace.id });
    assert.equal(pending.tasks.length, 1);
    // Inject a provider failure into the disposable, idle text-only assignment
    // while the desktop is closed. Recovery and the successor are real.
    ({ page } = await relaunch({
      whileClosed() {
        const db = new DatabaseSync(path.join(profile, "cowork-os.db"));
        try {
          const updated = db
            .prepare(`UPDATE tasks SET status='failed', terminal_status='failed',
          failure_class='provider_quota', outcome_reason='provider_quota', result_summary='Checked two venues'
          WHERE workspace_id=? AND raw_prompt LIKE 'List ideas for the workshop.%' AND status='completed'`)
            .run(seeded.workspace.id);
          assert.equal(updated.changes, 1);
        } finally {
          db.close();
        }
      },
    }));
    await connect();
    const recovered = page.getByRole("region", { name: "Device runs" });
    await publish(localDir, remoteDir, 1, "Second draft");
    assert.equal(fs.readFileSync(original, "utf8"), "First draft");
    await recovered.getByText("Moved from This device to Workshop PC").waitFor({ timeout: 20000 });
    await recovered.getByText("Released for migration").waitFor({ timeout: 15000 });

    await shot("migration");
    await recovered.getByRole("radio", { name: /Staff/ }).check();
    await recovered.getByText("Send answer").click();
    await recovered.getByText("Completed", { exact: true }).nth(1).waitFor({ timeout: 25000 });
    const final = await request("task.list", { workspaceId: workspace.id });
    assert.equal(final.tasks.length, 2);
    assert.ok(final.tasks.some((t) => t.id === pending.tasks[0].id));
    assert.ok(final.tasks.every((t) => t.terminalStatus === "ok"));
    console.log("127.0.0.1: one migrated task completed, earlier file revision preserved.");
    await recovered.getByText("Released for migration").waitFor({ timeout: 15000 });
    await recovered.getByText("Shared folders").click();
    await recovered.locator(".dr-progress").scrollIntoViewIfNeeded();
    await shot("completed");
    console.log("127.0.0.1: same remote task resumed after coordinator restart.");
    await recovered.getByText("New device run").click();
    for (const [device, workspaceId, prompt] of [
      ["This device", seeded.workspace.id, "Suggest two workshop dates."],
      [
        "Workshop PC",
        workspace.id,
        "Run this command once to create the requested file: " + command,
      ],
    ]) {
      await recovered.getByRole("checkbox", { name: device, exact: true }).check();
      await recovered.getByLabel("Workspace on " + device).selectOption(workspaceId);
      await recovered.getByLabel("Task on " + device).fill(prompt);
    }
    await recovered.getByText("Start run").click();
    await recovered.getByText("Allow once").waitFor({ timeout: 20000 });
    assert.equal(await recovered.locator("pre:visible").innerText(), command);
    const proof = path.join(folder, "review-proof.txt");
    assert.equal(fs.existsSync(proof), false);
    await page.evaluate((id) => window.electronAPI.disconnectDevice(id), id);
    await recovered.getByText("Offline · reconnect to sync").waitFor();
    assert.equal(await recovered.getByText("Allow once").count(), 0);
    assert.ok(
      await page.evaluate(async (id) => (await window.electronAPI.connectDevice(id)).ok, id),
    );
    await recovered.getByText("Allow once").waitFor();
    assert.equal(fs.existsSync(proof), false);
    await shot("approval");
    await recovered.getByText("Allow once").click();
    for (let i = 0; i < 100 && !fs.existsSync(proof); i++) await delay(100);
    assert.equal(fs.readFileSync(proof, "utf8"), "reviewed");
    console.log("127.0.0.1: remote command waited for one-time approval.");
  } catch (error) {
    if (failover) {
      console.error(
        await page
          .getByRole("region", { name: "Device runs" })
          .innerText({ timeout: 1500 })
          .catch(() => "No run panel"),
      );
      const db = new DatabaseSync(path.join(remote, "cowork-os.db"), { readOnly: true });
      try {
        console.error(
          db
            .prepare(
              "select datetime(updated_at/1000,'unixepoch') as utc,status,terminal_status,outcome_reason,provider_stop,failure_class from tasks",
            )
            .all(),
        );
      } finally {
        db.close();
      }
    }
    if (process.env.COWORK_QA_ROOMS === "1") {
      await shot("room-error");
      for (const location of [profile, remote]) {
        const db = new DatabaseSync(path.join(location, "cowork-os.db"), { readOnly: true });
        try {
          console.error(
            "Room task status",
            db
              .prepare(
                "SELECT status,datetime(updated_at/1000,'unixepoch') as utc,error,verification_verdict,failure_class,outcome_reason FROM tasks WHERE raw_prompt LIKE '%delegated team room task%'",
              )
              .all(),
          );
        } finally {
          db.close();
        }
      }
      console.error(
        "Team rooms",
        await page
          .locator(".tr-panel")
          .innerText({ timeout: 2000 })
          .catch(() => "unavailable"),
        { posted },
      );
    }
    console.error(
      "Fixture daemon",
      child.exitCode,
      child.signalCode,
      logs
        .split("\n")
        .filter(
          (line) =>
            /error|exception|fatal|^\s+at /i.test(line) && !/token|secret|password/i.test(line),
        )
        .slice(-14)
        .join("\n"),
    );
    throw error;
  } finally {
    if (kitDir) fs.rmSync(kitDir, { recursive: true, force: true });
    client?.close();
    child.kill("SIGTERM");
    const timeout = setTimeout(() => child.kill("SIGKILL"), 3000);
    await done;
    clearTimeout(timeout);
    provider.closeAllConnections();
    await new Promise((resolve) => provider.close(resolve));
  }
}
