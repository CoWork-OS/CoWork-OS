/**
 * node scripts/qa/drive-desktop.mjs scripts/qa/smoke-draft-launch.mjs --sessions=1 --theme=calm --mode=dark --size=1200x840 --shots=out/launch-calm
 * Only 127.0.0.1 providers and a throwaway local Git repository are used.
 * QA_SECOND_PROVIDER=1 repeats the switch with an independent Ollama protocol fixture.
 * With it, QA_REMOVED_PROVIDER=1 also removes and restores that provider between launches.
 * Set QA_LAUNCH=build, local, solo, favorites or compare to limit coverage. QA_LARGE=1 scales desktop text.
 * QA_LAUNCH=memo uses the fresh temporary folder before visiting the seeded project.
 * QA_LAUNCH=compare QA_STALE_B=1 removes B's model from the configured gateway during restart.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import {
  chooseLaunch,
  closeLaunchMenu,
  launchButton,
  launchValue,
  openLaunchMenu,
} from "./launch-line-steps.mjs";
import { startLocalOllama } from "./local-ollama-fixture.mjs";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);

export default async function (context) {
  const secondProvider =
    process.env.QA_SECOND_PROVIDER === "1" ? await startLocalOllama() : undefined;
  try {
    await run(context, secondProvider);
  } finally {
    await secondProvider?.close();
  }
}

async function run({ relaunch, seeded, profile, model, shot: defaultShot }, local) {
  const labelB = local?.label ?? "Review B";
  const keyB = local?.modelKey ?? "second-model";
  const providerB = local ? "ollama" : "openai-compatible";
  const ws = seeded.workspace;
  assert.equal(ws.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.ok(seeded.task, "Run this fixture with --sessions=1");
  const priorId = seeded.task.id;
  const git = (...args) =>
    execFileSync("git", ["-C", ws.path, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const marker = "Compare two ways to normalize birch order IDs";
  const memo = process.env.QA_LAUNCH === "memo";
  const buildMarker = memo
    ? "Create a new project from scratch in this temporary workspace. Build a small birch order counter."
    : "Make a local preview of birch order counts";
  const check = "node --version";
  const appInstruction = "self-contained interactive web app";
  const write = (name, text) => fs.writeFileSync(path.join(ws.path, name), text);
  let page, app;
  const shot = async (label) => {
    if (process.env.QA_LARGE !== "1") return defaultShot(label);
    // At 120%, capture the entire Electron window rather than just its CSS pixel bounds.
    const folder = process.argv.find((arg) => arg.startsWith("--shots="))?.slice("--shots=".length);
    assert.ok(folder);
    await page.evaluate(async () => {
      await document.fonts.ready;
      // The hidden fixture may otherwise capture the first frame of an opening menu.
      for (const animation of document.getAnimations()) {
        if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
      }
    });
    const png = await app.evaluate(async ({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes("/renderer/index.html"),
      );
      if (Math.abs(main.webContents.getZoomFactor() - 1.2) > 0.001) throw new Error("Missing zoom");
      return (await main.webContents.capturePage()).toPNG();
    });
    const file = path.join(folder, label + ".png");
    fs.writeFileSync(file, png);
    console.log("Saved", file);
  };
  let base;
  const open = async (options) => {
    ({ page, app } = await relaunch(options));
    page.setDefaultTimeout(7500);
    await page
      .locator('[data-task-id="' + priorId + '"]')
      .first()
      .waitFor();
    if (process.env.QA_LARGE === "1") {
      await app.evaluate(({ BrowserWindow }) => {
        const main = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().includes("/renderer/index.html"),
        );
        if (!main) throw new Error("Missing CoWork OS window");
        main.webContents.setZoomFactor(1.2);
      });
    }
  };
  const waitUntil = async (condition, description) => {
    for (let i = 0; i < 100; i++) {
      if (await condition()) return;
      await page.waitForTimeout(200);
    }
    const notices = await page
      .locator('[role="alert"]:visible,[role="status"]:visible')
      .allTextContents();
    throw new Error(description + " • " + notices.join(" | "));
  };
  const prior = () => page.locator('[data-task-id="' + priorId + '"]').first();
  const verify = async () => {
    const state = await page.evaluate(async (id) => {
      const current = await window.electronAPI.getLLMConfigStatus();
      const session = await window.electronAPI.getTask(id);
      return {
        model: current.currentModel,
        provider: current.currentProvider,
        pinned: Boolean(session.agentConfig?.modelPinned),
        priorModel: session.agentConfig?.modelKey ?? null,
      };
    }, priorId);
    assert.deepEqual(state, {
      model: "scripted-model",
      provider: "openai-compatible",
      pinned: false,
      priorModel: null,
    });
  };
  const openBuild = async () => {
    if (!(await page.getByLabel("Describe what to build").isVisible())) {
      await page.locator('.sidebar-rail [data-destination="build"]').click();
    }
    await page.getByLabel("Describe what to build").waitFor();
  };
  const openProject = async () => {
    if (!(await prior().isVisible())) {
      await page.locator('.sidebar-rail [data-destination="home"]').click();
    }
    await prior().click();
    await page.locator(".title-bar-panel-toggle").waitFor();
  };
  const newSession = async () => {
    await openProject();
    await page.getByRole("button", { name: "New session", exact: true }).first().click();
    await page.locator(".welcome-input").first().waitFor();
  };
  const choose = async (trigger, label) => {
    await trigger.focus();
    await trigger.press("ArrowDown");
    await page.locator(".picker-capacity").first().waitFor();
    assert.match(await page.locator(".picker-capacity").first().innerText(), /task budget/);
    await page
      .getByRole("button", { name: /Open custom model picker|Choose model or agent/ })
      .first()
      .press("Enter");
    if (local && label === labelB) await page.getByRole("tab", { name: /Ollama/ }).press("Enter");
    if (local && label === "Review A")
      await page.getByRole("tab", { name: /Compatible/i }).press("Enter");
    await page
      .getByRole("option", { name: new RegExp(label) })
      .first()
      .press("Enter");
    await waitUntil(
      async () => (await trigger.getAttribute("aria-label"))?.includes(label),
      "Missing picker label " + label,
    );
  };
  const clearRequests = () => {
    model.requests.splice(0);
    local?.requests.splice(0);
  };
  const requestModels = (text) =>
    [...model.requests, ...(local?.requests ?? [])].filter(
      (req) => req.tools?.length && JSON.stringify(req.messages).includes(text),
    );
  const readTasks = async (text) =>
    page.evaluate(async (marker) => {
      const tasks = await window.electronAPI.listTasks({ limit: 15 });
      const details = await Promise.all(tasks.map((t) => window.electronAPI.getTask(t.id)));
      return details
        .filter((t) => t?.prompt?.includes(marker))
        .map((t) => ({
          id: t.id,
          status: t.status,
          title: t.title,
          prompt: t.prompt,
          successCriteria: t.successCriteria,
          model: t.agentConfig?.modelKey,
          provider: t.agentConfig?.providerType,
          effort: t.agentConfig?.modelOptions?.reasoningEffort,
          pinned: t.agentConfig?.modelPinned,
          origin: t.agentConfig?.taskOrigin,
          group: t.agentConfig?.compareGroupId,
          variant: t.agentConfig?.compareVariant,
          check: t.agentConfig?.compareCheckCommand ?? t.agentConfig?.worktreeCheckCommand,
          base: t.agentConfig?.worktreeBaseCommit,
          branch: t.agentConfig?.worktreeBaseBranch,
          worktree: t.worktreePath,
          isolated: t.agentConfig?.worktreeMode,
        }));
    }, text);
  model.reply = () => "Local test response. No files need editing for this demonstration.";
  await open({
    whileClosed: async () => {
      assert.ok(!fs.existsSync(path.join(ws.path, ".git")));
      git("init", "-b", "main");
      git("config", "user.name", "Launch fixture");
      git("config", "user.email", "fixture@example.invalid");
      write(".gitignore", ".cowork-worktrees/\n.cowork/\n");
      write("orders.txt", "original order\n");
      git("add", ".gitignore", "orders.txt");
      git("commit", "-m", "Seed the sample project");
      git("branch", "release");
      base = git("rev-parse", "HEAD");
      write("orders.txt", "original order\nlocal edit to keep\n");
      assert.equal(git("status", "--short"), "M orders.txt");
      const manager = new DatabaseManager();
      try {
        const settings = new SecureSettingsRepository(manager.getDatabase());
        const primary = settings.load("llm");
        assert.equal(new URL(primary.openaiCompatible.baseUrl).hostname, "127.0.0.1");
        settings.save("llm", {
          ...primary,
          ...local?.settings,
          cachedOpenAICompatibleModels: [
            {
              key: "scripted-model",
              displayName: "Review A",
              description: "Scripted local model",
              reasoningEfforts: ["low", "high"],
            },
            { key: "second-model", displayName: "Review B", description: "Second local model" },
          ],
        });
      } finally {
        manager.close();
      }
    },
  });
  await verify();
  if (!["compare", "solo", "favorites", "local"].includes(process.env.QA_LAUNCH)) {
    if (!memo) await openProject();
    await openBuild();
    const picker = () =>
      page.getByRole("button", { name: /Change model source.*This build/ }).first();
    await page.getByLabel("Describe what to build").fill(buildMarker);
    await choose(picker(), labelB);
    await choose(picker(), "Review A");
    await choose(picker(), labelB);
    if (!memo) {
      await chooseLaunch(page, "Where to work", "worktree");
      await chooseLaunch(page, "Starting branch", "release");
      await page.getByLabel("Check command for this branch").fill(check);
    }
    await verify();
    await page.waitForTimeout(800);
    if (local && process.env.QA_REMOVED_PROVIDER === "1") {
      const withProvider = (connected) => ({
        whileClosed: async () => {
          const manager = new DatabaseManager();
          try {
            const settings = new SecureSettingsRepository(manager.getDatabase());
            const primary = settings.load("llm");
            assert.equal(new URL(primary.openaiCompatible.baseUrl).hostname, "127.0.0.1");
            delete primary.ollama;
            delete primary.cachedOllamaModels;
            settings.save("llm", { ...primary, ...(connected ? local.settings : {}) });
          } finally {
            manager.close();
          }
        },
      });
      await open(withProvider(false));
      if (!memo) await openProject();
      await openBuild();
      await waitUntil(
        async () => (await page.getByLabel("Describe what to build").inputValue()) === buildMarker,
        "Missing saved draft",
      );
      clearRequests();
      await page
        .getByText(/This draft’s provider is unavailable/)
        .first()
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: "Start building", exact: true }).isDisabled(),
        true,
      );
      await page.getByLabel("Describe what to build").press("Enter");
      assert.equal((await readTasks(buildMarker)).length, 0);
      assert.equal(requestModels(buildMarker).length, 0);
      assert.equal(await page.getByLabel("Describe what to build").inputValue(), buildMarker);
      await verify();
      await shot("build-provider-unavailable");
      await open(withProvider(true));
    } else await open();
    if (!memo) await openProject();
    await openBuild();
    await waitUntil(
      async () => (await picker().getAttribute("aria-label"))?.includes(labelB),
      "Build lost model on restart",
    );
    assert.equal(await page.getByLabel("Describe what to build").inputValue(), buildMarker);
    if (!memo) {
      assert.equal(await launchValue(page, "Where to work"), "worktree");
      assert.equal(await page.getByLabel("Check command for this branch").inputValue(), check);
      await waitUntil(
        async () => (await launchValue(page, "Starting branch")) === "release",
        "Build lost branch",
      );
    }
    await shot("build-restored");
    clearRequests();
    await page.getByRole("button", { name: "Start building", exact: true }).click();
    await waitUntil(() => requestModels(buildMarker).length > 0, "Build request missing");
    assert.ok(
      requestModels(buildMarker).every(
        (r) => r.model === keyB && JSON.stringify(r.messages).includes(appInstruction),
      ),
    );
    const build = await readTasks(buildMarker);
    assert.equal(build.length, 1);
    assert.equal(build[0].model, keyB);
    assert.equal(build[0].provider, providerB);
    if (local) assert.ok(local.requests.some((r) => r.model === keyB));
    assert.equal(build[0].pinned, true);
    if (!memo) {
      assert.equal(build[0].group, undefined);
      assert.equal(build[0].base, base);
      assert.equal(build[0].branch, "release");
      assert.equal(build[0].check, check);
      assert.deepEqual(build[0].successCriteria, { type: "shell_command", command: check });
    }
    await verify();
    console.log(
      "Build persisted across restart, selected model reached loopback, prior and default stayed unchanged.",
    );
    await shot("build-started");
    if (process.env.QA_LAUNCH === "build") return;
    if (memo) {
      await page.getByRole("button", { name: "New session", exact: true }).first().press("Enter");
      const input = page.locator(".welcome-input").first();
      await input.waitFor();
      assert.equal(await launchButton(page, "Where to work").count(), 0);
      const modelPicker = page
        .locator(".welcome-input-container")
        .getByRole("button", { name: /Change model source/ })
        .first();
      await choose(modelPicker, labelB);
      const brief = "Write a two-sentence memo about oak leaf colors";
      await input.fill(brief);
      await shot("memo-ready");
      clearRequests();
      await input.press("Enter");
      await waitUntil(
        () => requestModels(brief).some((r) => r.model === keyB),
        "Memo did not reach selected model",
      );
      const [task] = await readTasks(brief);
      assert.equal(task.prompt, brief);
      assert.equal(task.model, keyB);
      assert.equal(task.provider, providerB);
      assert.equal(task.base, undefined);
      assert.equal(task.origin, undefined);
      await verify();
      await shot("memo-submitted");
      console.log(
        "The empty temporary folder retained a Build draft across restart. A separate keyboard-only memo reached the chosen model without Git controls.",
      );
      return;
    }
  }
  await newSession();
  const checkout = () => launchButton(page, "Where to work");
  const first = () =>
    page
      .locator(".welcome-input-container")
      .getByRole("button", { name: /Change model source/ })
      .first();
  const second = () =>
    page.getByRole("button", { name: /Change model source.*Approach B/ }).first();
  const message = () => page.locator(".welcome-input").first();
  const inViewport = async (control) => {
    const box = await control.evaluate((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height, windowWidth: innerWidth, windowHeight: innerHeight };
    });
    assert.ok(
      box.width > 0 &&
        box.height > 0 &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= box.windowWidth + 1 &&
        box.y + box.height <= box.windowHeight + 1,
      control.toString() + " outside the initial viewport " + JSON.stringify(box),
    );
  };
  await checkout().waitFor();
  await waitUntil(
    async () => (await first().getAttribute("aria-label"))?.includes("Review A"),
    "New session inherited a different model",
  );
  const launch = page.locator(".launch-line");
  await waitUntil(
    async () => /1 existing edit/.test(await launch.innerText()),
    "Missing the existing edit",
  );
  const location = await launch.innerText();
  assert.match(location, /main/);
  assert.match(location, /workspace/i);
  assert.equal(await page.locator(".repository-launch").count(), 0, "Local work needs no options");
  assert.match(await first().innerText(), /Default effort/);
  assert.equal(
    await page
      .locator(".welcome-content .ascii-art:visible, .welcome-content .cli-commands:visible")
      .count(),
    0,
  );
  const folder = launch.locator(".workspace-dropdown-container button").first();
  for (const control of [message(), first(), checkout(), folder, launch]) await inViewport(control);
  await shot("repository-local");
  const key = process.platform === "darwin" ? "Meta" : "Control";
  const focused = async (control) => control.evaluate((node) => node === document.activeElement);
  await message().press(key + "+Shift+m");
  const search = page.getByRole("combobox", { name: /^Search .* models$/ });
  await search.waitFor();
  assert.ok(await focused(search), "Model search should take focus");
  await inViewport(search);
  await shot("repository-keyboard-models");
  await search.press("Escape");
  assert.ok(await focused(message()), "Closing search should restore the prompt");
  await message().press(key + "+Shift+o");
  const chosen = page.getByRole("menuitemradio", { name: /^In this folder/ });
  await waitUntil(async () => await focused(chosen), "The current place should take focus");
  await inViewport(page.locator(".launch-menu"));
  await shot("repository-keyboard-place");
  await closeLaunchMenu(page);
  await waitUntil(
    async () => await focused(message()),
    "Closing the place menu should restore the prompt",
  );
  assert.equal(await launchValue(page, "Where to work"), "local");
  await folder.press("Enter");
  await waitUntil(
    async () => (await folder.getAttribute("aria-expanded")) === "true",
    "The project picker did not open",
  );
  await page.keyboard.press("Escape");
  await waitUntil(
    async () => (await folder.getAttribute("aria-expanded")) === "false",
    "Escape did not close the project picker",
  );
  const taskCount = () => page.evaluate(async () => (await window.electronAPI.listTasks()).length);
  const before = await taskCount();
  if (process.env.QA_LAUNCH === "favorites") {
    assert.ok(local, "This path requires QA_SECOND_PROVIDER=1");
    const show = async () => {
      await first().press("Shift+ArrowDown");
      const input = page.getByRole("combobox", { name: /^Search .* models$/ });
      await input.waitFor();
      return input;
    };
    const search = await show();
    await search.fill("Review");
    await search.press("ArrowDown");
    await search.press("ArrowDown");
    await shot("01-keyboard-choice");
    await search.press("Enter");
    await waitUntil(
      async () => (await first().getAttribute("aria-label"))?.includes("Review B"),
      "Keyboard selection did not choose Review B",
    );
    await show();
    await page.getByRole("tab", { name: /Ollama/ }).press("Enter");
    await page.getByRole("button", { name: "Save favorite " + labelB, exact: true }).press("Enter");
    await page.getByRole("button", { name: "Remove favorite " + labelB, exact: true }).waitFor();
    const starIcon = await page.locator(".msp-entry .msp-favorite svg").first().boundingBox();
    assert.ok(
      starIcon && starIcon.width >= 13 && starIcon.height >= 13,
      "The star must be visible beside the model",
    );
    await shot("02-favorite-saved");
    await page.keyboard.press("Escape");
    assert.ok(await first().evaluate((el) => document.activeElement === el));
    assert.match(await first().getAttribute("aria-label"), /Review B/);
    await verify();
    assert.equal(await taskCount(), before);
    await open();
    await newSession();
    await first().press("ArrowDown");
    const star = page.getByRole("button", { name: /Use favorite Ollama/ });
    await star.waitFor();
    await shot("03-favorite-after-restart");
    await star.press("Enter");
    await waitUntil(
      async () => (await first().getAttribute("aria-label"))?.includes(labelB),
      "Favorite did not choose the configured provider",
    );
    await first().press("ArrowDown");
    await page.getByRole("button", { name: /Remove favorite Ollama/ }).press("Enter");
    await star.waitFor({ state: "detached" });
    await page.keyboard.press("Escape");
    await verify();
    assert.equal(await taskCount(), before);
    const sample = "Draft one sentence on labeling an export";
    await message().fill(sample);
    clearRequests();
    await message().press("Enter");
    await waitUntil(
      () => requestModels(sample).some((r) => r.model === keyB),
      "Favorite model did not receive the request",
    );
    const [savedTask] = await readTasks(sample);
    assert.equal(savedTask.provider, providerB);
    assert.equal(savedTask.model, keyB);
    assert.ok(requestModels(sample).every((r) => r.model === keyB));
    console.log(
      "Keyboard search, two providers, favorite save, restart, use, removal and send reached only the selected model.",
    );
    return;
  }
  const trigger = page.getByRole("button", { name: "Inspect 1 existing edit" });
  await trigger.press("Enter");
  const edits = page.getByRole("dialog", { name: "Existing edits" });
  await edits.getByText("orders.txt", { exact: true }).waitFor();
  await edits
    .getByText(/local edit to keep/)
    .first()
    .waitFor();
  await shot("repository-preflight");
  await page.keyboard.press("Escape");
  await edits.waitFor({ state: "hidden" });
  assert.equal(await taskCount(), before);
  assert.equal((await message().evaluate((node) => node.value ?? node.innerText)).trim(), "");
  if (process.env.QA_LAUNCH === "local") {
    const prompt = "Describe the existing order edit without changing the files";
    await message().fill(prompt);
    clearRequests();
    await message().press("Enter");
    await waitUntil(
      async () => (await readTasks(prompt))[0]?.status === "completed",
      "Local session did not finish",
    );
    const [task] = await readTasks(prompt);
    assert.equal(task.isolated, "local");
    assert.ok(!task.worktree);
    await page.getByRole("button", { name: "Show changes beside conversation" }).press("Enter");
    const pane = page.getByRole("complementary", { name: "Project changes beside conversation" });
    await pane
      .getByText(/local edit to keep/)
      .first()
      .waitFor();
    assert.match(await pane.innerText(), /Shared checkout/);
    assert.equal(await pane.getByRole("button", { name: "Merge" }).count(), 0);
    await pane.getByRole("button", { name: "Reference orders.txt in your draft" }).press("Enter");
    await pane.getByText(/Added to your draft/).waitFor();
    const branch = git("branch", "--show-current");
    const draft = page.locator(".input-textarea").last();
    const read = () => draft.evaluate((node) => node.value ?? node.innerText);
    const original = await read();
    assert.ok(original.includes("project edits against " + git("rev-parse", "HEAD").slice(0, 8)));
    assert.ok(!original.includes("local edit to keep"));
    await shot("local-diff");
    git("switch", "-c", "manual-review");
    write("notes.md", "A separate manual note\n");
    const refresh = pane.getByRole("button", { name: "Refresh project changes" });
    await refresh.click();
    await pane.getByText("manual-review", { exact: true }).waitFor();
    const file = pane.getByRole("combobox", { name: "Changed file" });
    await file.selectOption("notes.md");
    await pane
      .getByText(/separate manual note/)
      .first()
      .waitFor();
    assert.equal(await read(), original);
    await shot("local-switched");
    await page.keyboard.press(key + "+Shift+d");
    await pane.waitFor({ state: "detached" });
    git("switch", branch);
    assert.equal(
      fs.readFileSync(path.join(ws.path, "orders.txt"), "utf8"),
      "original order\nlocal edit to keep\n",
    );
    assert.equal((await readTasks(prompt)).length, 1);
    console.log(
      "Shared checkout labelled, changed branch and untracked preview confirmed, existing human edit and unsent reference intact.",
    );
    return;
  }
  await message().fill(marker);
  await chooseLaunch(page, "Where to work", "worktree");
  await chooseLaunch(page, "Starting branch", "release");
  await page.locator(".repository-launch code").waitFor();
  assert.equal(await page.locator(".repository-launch code").getAttribute("title"), base);
  if (process.env.QA_LAUNCH === "solo") {
    const soloPrompt = "Normalize duplicate orders on one branch";
    await message().fill(soloPrompt);
    await choose(first(), labelB);
    await page.getByLabel("Check command for this branch").fill(check);
    await shot("repository-solo");
    clearRequests();
    await message().press("Enter");
    await waitUntil(
      () => requestModels(soloPrompt).some((r) => r.model === keyB),
      "Solo request missing",
    );
    const tasks = await readTasks(soloPrompt);
    assert.equal(tasks.length, 1);
    const [task] = tasks;
    assert.equal(task.model, keyB);
    assert.equal(task.provider, providerB);
    assert.equal(task.prompt, soloPrompt);
    assert.equal(task.base, base);
    assert.equal(task.branch, "release");
    assert.equal(task.group, undefined);
    assert.equal(task.isolated, "worktree");
    assert.ok(task.worktree && task.worktree !== ws.path);
    assert.equal(
      fs.readFileSync(path.join(task.worktree, "orders.txt"), "utf8"),
      "original order\n",
    );
    assert.equal(
      fs.readFileSync(path.join(ws.path, "orders.txt"), "utf8"),
      "original order\nlocal edit to keep\n",
    );
    assert.equal(task.check, check);
    assert.deepEqual(task.successCriteria, { type: "shell_command", command: check });
    assert.ok(
      requestModels(soloPrompt).every((r) => !JSON.stringify(r.messages).includes(appInstruction)),
    );
    await verify();
    console.log(
      "The chosen provider received one isolated task on the selected commit. Local edits, check and model scope verified.",
    );
    return;
  }
  await shot("repository-isolated");
  await chooseLaunch(page, "Where to work", "compare");
  await waitUntil(
    async () =>
      /2 runs.*budget per run.*Cost unknown/.test(
        await page.locator(".repository-launch").innerText(),
      ),
    "Missing what the comparison costs",
  );
  await choose(first(), labelB);
  assert.match(await second().getAttribute("aria-label"), /Review A/);
  const start = () => page.getByRole("button", { name: "Start comparison", exact: true });
  assert.equal(await start().isDisabled(), true);
  await page.getByLabel("Check command for both approaches").fill(check);
  await choose(second(), labelB);
  await choose(first(), "Review A");
  await first().press("ArrowDown");
  const effort = () => page.getByRole("slider", { name: "Reasoning effort" }).first();
  await effort().press("End");
  await waitUntil(
    async () => (await effort().getAttribute("aria-valuetext")) === "High",
    "Effort could not be changed",
  );
  await effort().press("Escape");
  await verify();
  await page.waitForTimeout(800);
  const stale = process.env.QA_STALE_B === "1";
  if (stale) assert.ok(!local, "Use QA_STALE_B with the single gateway fixture");
  let originalCatalog;
  const changeCatalog = async (removeB) => {
    const manager = new DatabaseManager();
    try {
      const settings = new SecureSettingsRepository(manager.getDatabase());
      const saved = settings.load("llm");
      assert.equal(new URL(saved.openaiCompatible.baseUrl).hostname, "127.0.0.1");
      if (removeB) originalCatalog = saved.cachedOpenAICompatibleModels;
      assert.ok(originalCatalog.some((entry) => entry.key === keyB));
      settings.save("llm", {
        ...saved,
        cachedOpenAICompatibleModels: removeB
          ? originalCatalog.filter((entry) => entry.key !== keyB)
          : originalCatalog,
      });
    } finally {
      manager.close();
    }
  };
  await open(stale ? { whileClosed: () => changeCatalog(true) } : undefined);
  await newSession();
  await waitUntil(
    async () => (await launchValue(page, "Where to work")) === "compare",
    "Comparison lost on restart",
  );
  if (stale) {
    await waitUntil(async () => await start().isEnabled(), "Waiting for the restored comparison");
    clearRequests();
    await start().press("Enter");
    await page
      .getByText(/Approach B.*model is unavailable/)
      .first()
      .waitFor();
    assert.equal((await readTasks(marker)).length, 0, "A ran after B's model disappeared");
    assert.equal(requestModels(marker).length, 0);
    assert.equal(await message().evaluate((node) => node.value ?? node.innerText), marker);
    await shot("comparison-b-unavailable");
    await open({ whileClosed: () => changeCatalog(false) });
    await newSession();
    await waitUntil(
      async () => (await launchValue(page, "Where to work")) === "compare",
      "Missing saved pair",
    );
    assert.equal(await message().evaluate((node) => node.value ?? node.innerText), marker);
  }
  assert.equal(await page.getByLabel("Check command for both approaches").inputValue(), check);
  assert.equal(await launchValue(page, "Starting branch"), "release");
  assert.match(await first().getAttribute("aria-label"), /Review A/);
  await first().press("ArrowDown");
  await effort().waitFor();
  assert.equal(await effort().getAttribute("aria-valuetext"), "High");
  await shot("repository-effort-restored");
  await effort().press("Escape");
  await waitUntil(
    async () => (await second().getAttribute("aria-label"))?.includes(labelB),
    "Approach B model lost on restart",
  );
  await waitUntil(async () => await start().isEnabled(), "Comparison disabled");
  for (const control of [first(), second(), checkout(), start()]) {
    const withinWindow = await control.evaluate((node) => {
      const box = node.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight;
    });
    assert.ok(
      withinWindow,
      (await control.getAttribute("aria-label")) + " is outside the viewport",
    );
  }
  git("branch", "-m", "release", "paused-release");
  await openLaunchMenu(page, "Starting branch");
  await closeLaunchMenu(page);
  await page.getByText("This branch is unavailable. Choose a starting branch.").first().waitFor();
  assert.equal(await start().isDisabled(), true);
  assert.equal((await readTasks(marker)).length, 0);
  assert.equal(await message().evaluate((field) => field.value ?? field.innerText), marker);
  await shot("repository-branch-unavailable");
  git("branch", "-m", "paused-release", "release");
  await openLaunchMenu(page, "Starting branch");
  await closeLaunchMenu(page);
  await waitUntil(
    async () => await start().isEnabled(),
    "Comparison blocked after branch returned",
  );
  await shot("repository-compare");
  clearRequests();
  await start().press("Enter");
  await waitUntil(async () => (await readTasks(marker)).length === 2, "Two variants not admitted");
  await waitUntil(
    () => new Set(requestModels(marker).map((r) => r.model)).size === 2,
    "Missing model request for comparison",
  );
  const runs = (await readTasks(marker)).sort((a, b) => a.variant - b.variant);
  assert.equal(runs.length, 2);
  assert.ok(runs[0].group && runs[0].group === runs[1].group);
  assert.ok(runs[0].worktree && runs[1].worktree && runs[0].worktree !== runs[1].worktree);
  assert.deepEqual(
    runs.map((t) => t.variant),
    [1, 2],
  );
  assert.deepEqual(
    runs.map((t) => t.model),
    ["scripted-model", keyB],
  );
  assert.deepEqual(
    runs.map((t) => t.provider),
    ["openai-compatible", providerB],
  );
  assert.deepEqual(
    runs.map((t) => t.effort),
    ["high", undefined],
  );
  const firstCalls = requestModels(marker).filter((r) => r.model === "scripted-model");
  assert.ok(
    firstCalls.length && firstCalls.every((r) => r.reasoning_effort === "high"),
    "The effort must reach every call to the first model",
  );
  assert.ok(
    requestModels(marker)
      .filter((r) => r.model === keyB)
      .every((r) => r.reasoning_effort === undefined),
    "The second model must not inherit the first model's effort",
  );
  if (local) {
    assert.ok(
      local.requests.some((r) => r.model === keyB && JSON.stringify(r.messages).includes(marker)),
    );
    assert.ok(
      model.requests.some(
        (r) => r.model === "scripted-model" && JSON.stringify(r.messages).includes(marker),
      ),
    );
  }
  for (const run of runs) {
    assert.equal(run.isolated, "worktree");
    assert.equal(run.prompt, marker);
    assert.equal(run.branch, "release");
    assert.equal(run.base, base);
    assert.equal(run.check, check);
    assert.equal(run.pinned, true);
    assert.equal(run.origin, undefined);
    assert.deepEqual(run.successCriteria, { type: "shell_command", command: check });
  }
  assert.ok(
    requestModels(marker).every((r) => !JSON.stringify(r.messages).includes(appInstruction)),
  );
  assert.equal(git("status", "--short"), "M orders.txt");
  assert.equal(
    fs.readFileSync(path.join(ws.path, "orders.txt"), "utf8"),
    "original order\nlocal edit to keep\n",
  );
  assert.equal(git("symbolic-ref", "--short", "HEAD"), "main");
  await verify();
  await shot("comparison-started");
  console.log(
    "Both variants reached their loopback providers. Independent models and effort, distinct worktrees, identical prompt, pinned commit and success criteria verified. Prior selection and user edit preserved.",
  );
}
