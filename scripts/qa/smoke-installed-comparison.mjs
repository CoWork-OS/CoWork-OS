/** Run with drive-desktop.mjs --sessions=1. QA_COMPARE_PAIR=programs|build|mixed|adapters|experimental.
 * The only executable sources are synthetic agents in the disposable home. The
 * mixed control uses drive-desktop's 127.0.0.1 model. No real sign-in or services. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import {
  adapterLabels,
  sharedTest,
  setupAcpPrograms,
  verifyAcpBranches,
} from "./installed-adapter-steps.mjs";

const req = createRequire(path.join(process.cwd(), "package.json"));
const { DatabaseManager } = req("./dist/electron/electron/database/schema.js");
const { SecureSettingsRepository } = req(
  "./dist/electron/electron/database/SecureSettingsRepository.js",
);
const { CLAUDE_CODE_DISCLOSURE_VERSION } = req("./dist/electron/shared/claude-code-runtime.js");

export default async function ({ relaunch, seeded, profile, model, shot }) {
  const mode = process.env.QA_COMPARE_PAIR || "programs";
  assert.ok(["programs", "build", "mixed", "adapters", "experimental"].includes(mode));
  const adapterPair = mode === "adapters" || mode === "experimental";
  const build = mode === "build" || mode === "experimental";
  const mixed = mode === "mixed";
  const noProvider = adapterPair || (!mixed && process.env.QA_PROGRAMS_ONLY === "1");
  const routes = build ? ["muse", "codex-acp"] : ["codex-acp", "agy"];
  const first = adapterPair ? new RegExp(adapterLabels[routes[0]]) : /Claude Code/;
  const second = adapterPair
    ? new RegExp(adapterLabels[routes[1]])
    : mixed
      ? /Compatible/i
      : /OpenCode/;
  const home = path.join(profile, "home");
  const ws = seeded.workspace;
  assert.equal(process.env.HOME, home);
  assert.equal(ws.path, path.join(profile, "workspace"));
  assert.ok(path.basename(profile).startsWith("cowork-drive-"));
  assert.equal(seeded.tasks.length, 1, "Use --sessions=1");
  const bin = path.join(home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  const fixture = path.join(bin, "fixture.mjs");
  fs.copyFileSync(new URL("./fixtures/installed-comparison.mjs", import.meta.url), fixture);
  fs.chmodSync(fixture, 0o700);
  fs.symlinkSync(process.execPath, path.join(bin, "node"));
  for (const program of adapterPair
    ? ["claude", "codex", ...Object.keys(adapterLabels)]
    : ["claude", "opencode"])
    fs.symlinkSync("fixture.mjs", path.join(bin, program));
  const events = () =>
    !fs.existsSync(path.join(home, "comparison.jsonl"))
      ? []
      : fs
          .readFileSync(path.join(home, "comparison.jsonl"), "utf8")
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
  const turns = () => events().filter((event) => event.event === "turn");
  const git = (folder, ...args) =>
    execFileSync("git", ["-C", folder, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const priorPath = process.env.PATH;
  const marker = adapterPair
    ? "For the birch comparison, implement rows(ids) in orders.mjs. Keep one of each ID in the order it first appears."
    : "Give a short birch comparison";
  const check = adapterPair ? "node --test orders.test.mjs" : "node --version";
  let base;
  model.reply = () => "The scripted local model has finished.";
  try {
    process.env.PATH = [bin, "/usr/bin", "/bin"].join(path.delimiter);
    let { page } = await relaunch({
      whileClosed: () => {
        assert.ok(!fs.existsSync(path.join(ws.path, ".git")));
        const run = (...args) => git(ws.path, ...args);
        run("init", "-b", "main");
        run("config", "user.name", "Program fixture");
        run("config", "user.email", "fixture@example.invalid");
        fs.writeFileSync(path.join(ws.path, ".gitignore"), ".cowork-worktrees/\n.cowork/\n");
        fs.writeFileSync(path.join(ws.path, "orders.txt"), "original order\n");
        if (adapterPair) {
          fs.writeFileSync(path.join(ws.path, "orders.test.mjs"), sharedTest);
          run("add", "orders.test.mjs");
        }
        run("add", ".gitignore", "orders.txt");
        run("commit", "-m", "Seed the sample project");
        run("branch", "release");
        base = run("rev-parse", "HEAD");
        fs.writeFileSync(path.join(ws.path, "orders.txt"), "original order\nlocal edit to keep\n");
        const db = new DatabaseManager();
        try {
          const settings = new SecureSettingsRepository(db.getDatabase());
          const saved = settings.load("llm");
          assert.equal(new URL(saved.openaiCompatible.baseUrl).hostname, "127.0.0.1");
          settings.save(
            "llm",
            noProvider
              ? { providerType: "anthropic", modelKey: "opus-5-5" }
              : {
                  ...saved,
                  cachedOpenAICompatibleModels: [
                    {
                      key: "scripted-model",
                      displayName: "Review A",
                      description: "Scripted local model",
                    },
                  ],
                },
          );
        } finally {
          db.close();
        }
      },
    });
    const wait = async (test, problem) => {
      for (let i = 0; i < 80; i++) {
        if (await test()) return;
        await page.waitForTimeout(200);
      }
      const notices = await page
        .locator('[role="alert"]:visible,[role="status"]:visible')
        .allTextContents();
      throw new Error(problem + " " + notices.join(" | "));
    };
    const previous = () => page.locator('[data-task-id="' + seeded.task.id + '"]').first();
    const button = (name) =>
      page.getByRole("button", { name, exact: typeof name === "string" }).first();
    const checkout = () => page.getByLabel(build ? "Build location" : "Repository checkout");
    const input = () =>
      build ? page.getByLabel("Describe what to build") : page.locator(".welcome-input").first();
    const sharedCheck = () =>
      page.getByLabel(
        build ? "Check command for every variant" : "Check command for both approaches",
      );
    const start = () => button(build ? "Start building" : "Start comparison");
    const picker = (label) =>
      button(
        new RegExp(
          "Change model source.*Approach " +
            label +
            (label === "A" && noProvider ? "|^Connect AI$" : ""),
        ),
      );
    const access = () =>
      page
        .locator(
          (build ? ".calm-build-access" : ".welcome-input-container") + " .permission-access-btn",
        )
        .first();
    const open = async () => {
      page.setDefaultTimeout(10500);
      await previous().click();
      await page.locator(".title-bar-panel-toggle").waitFor();
      if (build) {
        // Up to 0.5.66, Build is in the More menu.
        const link = page.locator('.sidebar-rail [data-destination="build"]');
        if (await link.count()) await link.click();
        else {
          await page.locator('.sidebar-rail-btn[aria-label="More"]').click();
          await page.getByRole("menuitem", { name: "Build", exact: true }).click();
        }
      } else {
        await button("New session").click();
      }
      await input().waitFor();
      await wait(
        async () => await checkout().locator('option[value="compare"]').isEnabled(),
        "Compare unavailable",
      );
    };
    const select = async (label, source, option) => {
      await picker(label).press("Shift+ArrowDown");
      await page.getByRole("tab", { name: source }).first().press("Enter");
      await page.getByRole("option", { name: option }).first().press("Enter");
      await wait(
        async () => source.test(await picker(label).getAttribute("aria-label")),
        "Choice lost " + label,
      );
    };
    const tasks = async () =>
      page.evaluate(async (marker) => {
        const rows = await window.electronAPI.listTasks();
        const detail = await Promise.all(rows.map((row) => window.electronAPI.getTask(row.id)));
        return detail
          .filter((row) => row.prompt.includes(marker))
          .sort((a, b) => a.agentConfig.compareVariant - b.agentConfig.compareVariant);
      }, marker);
    await previous().waitFor();
    if (noProvider)
      assert.equal(
        await page.evaluate(async () =>
          (await window.electronAPI.getLLMConfigStatus()).providers.some(
            (entry) => entry.configured,
          ),
        ),
        false,
      );
    // Exercise the product's standard setup paths with only the fake programs.
    let state;
    if (adapterPair) {
      state = await setupAcpPrograms({ page, events, shot });
      ({ page } = await relaunch());
    } else {
      state = await page.evaluate(async (version) => {
        const api = window.electronAPI;
        await api.setClaudeCodeEnabled({ enabled: true, acceptedDisclosureVersion: version });
        const claude = await api.checkClaudeCode();
        const added = await api.addConnectedAgent({ program: "opencode" });
        const connected = await api.checkConnectedAgent({ id: added.agents[0].id });
        return { claude, connected };
      }, CLAUDE_CODE_DISCLOSURE_VERSION);
      assert.equal(state.claude.status.signedIn, true);
      assert.equal(state.connected.agents[0].status.state, "ready");
      assert.ok(events().some((e) => e.name === "claude" && e.event === "status"));
      assert.ok(events().some((e) => e.name === "opencode" && e.event === "initialize"));
      await page.reload();
    }
    await open();
    await button("Inspect 1 existing edit").press("Enter");
    const edits = page.getByRole("dialog");
    await edits.getByRole("button", { name: /orders.txt/ }).press("Enter");
    await edits.locator("pre").filter({ hasText: "+local edit to keep" }).waitFor();
    await shot("preflight");
    await button("Close existing edits").press("Enter");
    await checkout().selectOption("compare");
    await page.getByLabel("Starting branch").selectOption("release");
    await input().fill(marker);
    await select("A", first, adapterPair ? /Birch Small/ : /Sonnet/);
    await select("B", second, mixed ? /Review A/ : /Birch Large/);
    assert.equal(await start().isDisabled(), true, "Program pairs require a check");
    await sharedCheck().fill(check);
    const accountCopy = page.locator(".repository-program-billing").first();
    assert.match(await accountCopy.innerText(), /own accounts.*Costs unknown.*Branch review/);
    if (!mixed) {
      assert.equal(await start().isDisabled(), true, "Comparison must not change access");
      assert.match(await access().getAttribute("aria-label"), /Ask for approval/i);
      await shot("requires-access");
      await page.waitForTimeout(600);
      ({ page } = await relaunch());
      await open();
      await wait(
        async () => (await checkout().inputValue()) === "compare",
        "Comparison draft missing after restart",
      );
      assert.equal(await sharedCheck().inputValue(), check);
      assert.match(await picker("A").getAttribute("aria-label"), first);
      assert.match(await picker("B").getAttribute("aria-label"), second);
      assert.equal(await start().isDisabled(), true);
      await access().click();
      await page
        .locator(".permission-access-option")
        .filter({ hasText: /Full access/ })
        .first()
        .click();
      await page.getByRole("heading", { name: "Turn on Full access?" }).waitFor();
      assert.equal(turns().length, 0);
      assert.equal((await tasks()).length, 0);
      await button("Confirm").press("Enter");
    }
    await wait(async () => await start().isEnabled(), "Comparison not ready");
    await page.getByLabel("Starting commit " + base).waitFor();
    if (!mixed)
      await page
        .getByText(
          adapterPair
            ? /Both runs use Full access.*run outside/
            : /Both runs use Full access.*OpenCode runs outside/,
        )
        .waitFor();
    await shot("ready");
    if (mode === "programs") {
      // Another owner window changes an agent after this window's preview.
      const setEnabled = (enabled) =>
        page.evaluate((change) => window.electronAPI.updateConnectedAgent(change), {
          id: state.connected.agents[0].id,
          enabled,
        });
      await setEnabled(false);
      await start().press("Enter");
      await page
        .getByText(/agent is unavailable/i)
        .first()
        .waitFor();
      assert.equal(turns().length, 0);
      assert.equal((await tasks()).length, 0);
      await shot("unavailable-b");
      await setEnabled(true);
      // An unsuccessful launch refreshes the Git base as well. Keyboard
      // events on a disabled button do nothing while that read is pending.
      await page.getByLabel("Starting commit " + base).waitFor();
      await wait(async () => await start().isEnabled(), "Reconnected comparison not ready");
    }
    if (build) {
      git(ws.path, "switch", "release");
      git(ws.path, "commit", "--allow-empty", "-m", "Advance the disposable release branch");
      git(ws.path, "switch", "main");
      base = git(ws.path, "rev-parse", "release");
      await start().press("Enter");
      await page.getByText(/starting commit changed/i).waitFor();
      await page.getByLabel("Starting commit " + base).waitFor();
      assert.equal(turns().length, 0);
      assert.equal((await tasks()).length, 0);
      await wait(async () => await start().isEnabled(), "Updated commit not ready");
      await shot("stale-base");
    }
    await start().press("Enter");
    await wait(async () => (await tasks()).length === 2, "Missing candidates");
    await wait(async () => {
      const rows = await tasks();
      const failure = rows.find((row) => ["failed", "cancelled", "error"].includes(row.status));
      assert.ok(!failure, "Admission failed: " + failure?.status + " " + failure?.error);
      return rows.every((row) => row.worktreePath) && turns().length === (mixed ? 1 : 2);
    }, "Programs did not receive their prompts");
    const [a, b] = await tasks();
    assert.equal(a.prompt, b.prompt);
    assert.ok(a.agentConfig.compareGroupId);
    assert.equal(a.agentConfig.compareGroupId, b.agentConfig.compareGroupId);
    assert.notEqual(a.worktreePath, b.worktreePath);
    if (build) {
      assert.doesNotMatch(a.prompt, /preview_web_page/);
      assert.match(a.prompt, /self-contained interactive web app/);
    }
    for (const [index, row] of [a, b].entries()) {
      const config = row.agentConfig;
      assert.equal(config.accessProfileId, mixed ? "ask_for_approval" : "full_access");
      assert.equal(config.worktreeBaseCommit, base);
      assert.equal(config.worktreeBaseBranch, "release");
      assert.equal(config.compareVariant, index + 1);
      assert.equal(config.compareCheckCommand, check);
      assert.equal(
        adapterPair
          ? git(row.worktreePath, "merge-base", "HEAD", base)
          : git(row.worktreePath, "rev-parse", "HEAD"),
        base,
      );
      if (index && mixed) {
        assert.equal(config.externalRuntime, undefined);
        assert.equal(config.modelKey, "scripted-model");
        assert.equal(config.modelPinned, true);
        assert.equal(row.successCriteria?.command, check);
        continue;
      }
      assert.equal(config.modelPinned, undefined);
      assert.equal(config.modelKey, undefined);
      assert.equal(config.providerType, undefined);
      assert.equal(config.externalRuntime.kind, index || adapterPair ? "agent" : "acpx");
      assert.equal(row.successCriteria?.command, undefined);
      const turn = turns().find(
        (event) => event.name === (adapterPair ? routes[index] : index ? "opencode" : "claude"),
      );
      assert.equal(turn.cwd, fs.realpathSync(row.worktreePath));
      assert.equal(turn.model, index ? "large" : adapterPair ? "small" : "claude-sonnet-5-6");
    }
    assert.equal(git(ws.path, "status", "--short"), "M orders.txt");
    assert.equal(
      fs.readFileSync(path.join(ws.path, "orders.txt"), "utf8"),
      "original order\nlocal edit to keep\n",
    );
    await wait(
      async () =>
        (await tasks())
          .filter((row) => row.agentConfig.externalRuntime)
          .every((row) => row.status === "completed"),
      "Program turn did not complete",
    );
    // Older program pairs are text-only. Seed a reviewable revision as the
    // owner after each program finishes. An empty branch is never checkable.
    if (adapterPair) {
      await wait(
        async () =>
          (await tasks()).every(
            (row) =>
              row.worktreeStatus === "active" &&
              git(row.worktreePath, "rev-parse", "HEAD") !== base,
          ),
        "The program edits were not committed and ready for review",
      );
    } else {
      for (const row of [a, b].filter((item) => item.agentConfig.externalRuntime)) {
        const cwd = fs.realpathSync(row.worktreePath);
        assert.equal(path.dirname(cwd), path.join(fs.realpathSync(ws.path), ".cowork-worktrees"));
        fs.writeFileSync(path.join(cwd, "sample.txt"), row.agentConfig.compareVariant + "\n", {
          flag: "wx",
        });
        git(cwd, "add", "sample.txt");
        git(cwd, "commit", "-m", "Owner fixture revision");
      }
    }
    const review = await page.evaluate((id) => window.electronAPI.getMergeReview(id), ws.id);
    const group = review.groups.find(
      (entry) => entry.compareGroupId === a.agentConfig.compareGroupId,
    );
    assert.equal(group?.tasks.length, 2, "Both approaches must appear in one Branch review");
    for (const entry of group.tasks.filter((entry) => !mixed || entry.variant === 1)) {
      assert.equal(entry.candidate?.command, check);
      assert.equal(entry.candidate?.state, "unchecked", entry.candidate?.reason);
    }
    const requests = model.requests.filter((req) => JSON.stringify(req.messages).includes(marker));
    if (!mixed) assert.equal(requests.length, 0, "Program prompts never go to an AI provider");
    else assert.ok(requests.length);
    await shot("admitted");
    if (adapterPair) {
      await verifyAcpBranches({ page, shot, rows: [a, b], routes, git, ws, base, check, events });
    }
    console.log(
      "Verified",
      mode,
      "base",
      base,
      "routes",
      turns().map((t) => [t.name, t.model]),
      "native requests",
      requests.length,
    );
  } finally {
    process.env.PATH = priorPath;
  }
}
