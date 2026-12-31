// node scripts/qa/drive-desktop.mjs scripts/qa/terminal-checkout.mjs --sessions=0 --theme=calm --shots=/private/tmp/cowork-terminal
// The desktop driver binds its model fixture to 127.0.0.1. No OS file opener is launched.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { makeCheckoutFixture } from "./checkout-fixture.mjs";
export default async function ({ relaunch, seeded, profile, shot }) {
  let { app, page, sessions, git, ws, root } = await makeCheckoutFixture({
    relaunch,
    seeded,
    profile,
  });
  const [base, a, b] = sessions;
  const select = async (s) =>
    page
      .locator('[data-task-id="' + s.id + '"]')
      .first()
      .click();
  const panel = () => page.locator(".title-bar-panel-toggle");
  const menu = async (name) => {
    await page.locator(".title-bar-more-btn").click();
    const items = page.locator(".title-bar-more-item");
    await items.first().waitFor();
    const labels = await items.allInnerTexts();
    for (const text of ["Terminal", "Files", "Open browser"])
      assert.ok(labels.includes(text), "Missing " + text + ": " + labels);
    await items.filter({ hasText: name }).first().click();
  };
  const collapse = async () => {
    await panel().waitFor();
    if ((await panel().getAttribute("aria-label")) === "Hide panel") await panel().click();
    await page.locator('.title-bar-panel-toggle[aria-label="Show panel"]').waitFor();
  };
  const tabs = async (s) =>
    page.evaluate(([id, t]) => window.electronAPI.listTerminalTabs(id, t), [ws.id, s?.id]);
  const checkTab = async (s) => {
    const location = page.locator(".terminal-dock-location").filter({ hasText: s.branch });
    await location.waitFor();
    const list = await tabs(s);
    assert.equal(list.length, 1, s.branch + " must see exactly its own tab");
    const tab = list[0];
    assert.equal(tab.checkout.branch, s.branch);
    assert.equal(tab.checkout.startingBranch, s.branch);
    assert.equal(tab.checkout.kind, s === base ? "workspace" : "worktree");
    assert.equal(fs.realpathSync(tab.cwd), s.wt);
    assert.equal(git(tab.cwd, "branch", "--show-current"), s.branch);
    if (s !== base) assert.equal(tab.checkout.changedFiles, 1);
    // Check output from the actual shell, not just the IPC session metadata.
    await page.evaluate(
      async ({ workspaceId, taskId, tabId, expect }) => {
        const api = window.electronAPI;
        let output = "";
        const done = new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            unsub();
            reject(new Error("PTY location check timed out: " + output.slice(-450)));
          }, 8000);
          const unsub = api.onTerminalTabOutput((event) => {
            if (event.tabId !== tabId) return;
            output += event.output;
            if (output.includes(expect)) {
              clearTimeout(timeout);
              unsub();
              resolve();
            }
          });
        });
        await api.writeTerminalTabInput({
          tabId,
          workspaceId,
          taskId,
          input: 'printf "\\nQA--%s--%s--END\\n" "$(pwd -P)" "$(git branch --show-current)"\r',
        });
        await done;
      },
      {
        workspaceId: ws.id,
        taskId: s.id,
        tabId: tab.id,
        expect: "QA--" + s.wt + "--" + s.branch + "--END",
      },
    );
    console.log(
      "Verified PTY",
      JSON.stringify({
        branch: s.branch,
        path: path.relative(root, tab.cwd) || ".",
        scope: tab.checkout.kind,
        changes: tab.checkout.changedFiles,
      }),
    );
    return tab.id;
  };
  const preview = async (s) => {
    await menu("Files");
    const file = page.locator(".cli-file-name").filter({ hasText: "checkout.txt" }).first();
    await file.waitFor();
    await file.click();
    await page
      .locator(".file-viewer-modal")
      .filter({ hasText: "checkout-file-" + s.branch })
      .waitFor();
    await page.keyboard.press("Escape");
    await page.locator(".file-viewer-modal").waitFor({ state: "hidden" });
    await file.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open with default app", exact: true }).click();
    for (let i = 0; i < 60; i++) {
      if (await app.evaluate(() => Boolean(globalThis.fixtureFileOpened))) break;
      await page.waitForTimeout(100);
    }
    const opened = await app.evaluate(() => {
      const value = globalThis.fixtureFileOpened;
      globalThis.fixtureFileOpened = "";
      return value;
    });
    assert.equal(opened, path.join(s.wt, "checkout.txt"));
    console.log("Verified preview and editor handoff", s.branch);
  };
  // Capture the resolved OS handoff without launching another app.
  await app.evaluate(({ shell }) => {
    shell.openPath = async (file) => {
      globalThis.fixtureFileOpened = file;
      return "";
    };
  });
  await select(base);
  await collapse();
  await menu("Terminal");
  const baseId = await checkTab(base);
  assert.equal((await tabs())[0].id, baseId);
  await select(a);
  const aId = await checkTab(a);
  assert.notEqual(aId, baseId);
  await shot("terminal-a");
  await preview(a);
  await collapse();
  await page.locator(".terminal-dock-location").filter({ hasText: a.branch }).waitFor();
  await select(b);
  const bId = await checkTab(b);
  assert.notEqual(aId, bId);
  await preview(b);
  await shot("terminal-b");
  await select(a);
  assert.equal(await checkTab(a), aId);
  await select(base);
  assert.equal(await checkTab(base), baseId);
  await collapse();
  await menu("Open browser");
  await page.getByLabel("Close browser workbench").click();
  console.log("Verified File, Browser and Terminal menu access with inspector collapsed");
  const isolated = await page.evaluate(
    async ([workspaceId, a, b, id]) => {
      const api = window.electronAPI;
      const denied = async (fn) => {
        try {
          await fn();
          return false;
        } catch {
          return true;
        }
      };
      return Promise.all([
        denied(() =>
          api.writeTerminalTabInput({ workspaceId, taskId: b.id, tabId: id, input: "" }),
        ),
        denied(() => api.createTerminalTab({ workspaceId, taskId: a.id, cwd: b.wt })),
        denied(() => api.closeTerminalTab({ workspaceId, taskId: b.id, tabId: id })),
      ]);
    },
    [ws.id, a, b, aId],
  );
  assert.deepEqual(isolated, [true, true, true]);
  const block = await page.evaluate(
    ([workspaceId, taskId]) =>
      window.electronAPI.runTerminalBlock({
        runId: "checkout-qa",
        workspaceId,
        taskId,
        command: "pwd -P && git branch --show-current",
      }),
    [ws.id, a.id],
  );
  assert.equal(fs.realpathSync(block.cwd), a.wt);
  assert.ok(block.output.includes(a.branch), JSON.stringify(block));
  console.log("Verified Run code block and cross-task denial");
  git(b.wt, "switch", "-c", "unexpected");
  await assert.rejects(tabs(b), /different branch|unavailable/);
  await assert.rejects(
    page.evaluate(
      ([workspaceId, taskId]) => window.electronAPI.createTerminalTab({ workspaceId, taskId }),
      [ws.id, b.id],
    ),
    /different branch|unavailable/,
  );
  await assert.rejects(
    page.evaluate(
      ([ws, file]) => window.electronAPI.readFileForViewer(file, ws.path),
      [ws, path.relative(root, path.join(b.wt, "checkout.txt"))],
    ),
    /different branch|unavailable/,
  );
  ({ page, app } = await relaunch({
    whileClosed: async () => {
      // Only the disposable fixture's own file is restored before removing its linked checkout.
      git(a.wt, "restore", "checkout.txt");
      git(root, "worktree", "remove", a.wt);
      git(b.wt, "switch", b.branch);
    },
  }));
  await select(a);
  await collapse();
  await menu("Terminal");
  await page.locator(".terminal-dock-error").filter({ hasText: "unavailable" }).waitFor();
  assert.equal((await tabs()).length, 0, "A missing checkout created a base shell");
  await shot("terminal-unavailable");
  await select(b);
  await checkTab(b);
  await shot("terminal-restored");
  console.log(
    "Verified restart, removed worktree, wrong branch and restoration without fallback to main",
  );
}
