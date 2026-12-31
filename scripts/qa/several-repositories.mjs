/** One project folder with several repositories: start, edit, one check, a merge in each.
 * node scripts/qa/drive-desktop.mjs scripts/qa/several-repositories.mjs --sessions=1 --theme=calm --shots=/private/tmp/several-repositories
 * The model is scripted on 127.0.0.1. The repositories, branches, check and merges are real.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import fs from "node:fs";
import path from "node:path";
import { fits } from "./branch-review-input.mjs";
import {
  chooseLaunch,
  closeLaunchMenu,
  launchOffers,
  openLaunchMenu,
} from "./launch-line-steps.mjs";

const git = (cwd, ...args) =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const read = (...parts) => fs.readFileSync(path.join(...parts), "utf8");
const check = "node check.mjs";
const request = "Rename total to amount in shop-api/orders.js, shop-web/cart.js and compose.yml";
const orders = (field) => `export const order = { id: 1, ${field}: 36 };\n`;
const cart = (field) => `export const label = (order) => \`\${order.${field}} EUR\`;\n`;

const compose = (field) => `services: { api: { environment: [FIELD=${field}] } }\n`;
const beside =
  /^compose\.yml is in no repository, so merging leaves it in \.cowork-worktrees\/\w+\. Copy it to the project if you need it\.$/;

function project(root) {
  const repository = (name, branch, files) => {
    const folder = path.join(root, name);
    fs.mkdirSync(folder);
    git(folder, "init", "-q", "-b", branch);
    git(folder, "config", "user.name", "QA");
    git(folder, "config", "user.email", "fixture@example.invalid");
    git(folder, "config", "commit.gpgsign", "false");
    for (const [file, text] of Object.entries(files))
      fs.writeFileSync(path.join(folder, file), text);
    if (!Object.keys(files).length) return;
    git(folder, "add", "-A");
    git(folder, "commit", "-q", "-m", "Start");
  };
  repository("shop-api", "develop", { "orders.js": orders("total") });
  repository("shop-web", "main", { "cart.js": cart("total") });
  repository("shop-docs", "main", {});
  // Not in a repository: the check that reads both.
  fs.writeFileSync(
    path.join(root, "check.mjs"),
    `import assert from "node:assert/strict";
import { order } from "./shop-api/orders.js";
import { label } from "./shop-web/cart.js";
assert.equal(label(order), "36 EUR");\n`,
  );
  fs.writeFileSync(path.join(root, "compose.yml"), compose("total"));
  fs.writeFileSync(path.join(root, "shop-web", "notes.md"), "The owner's own note.\n");
}

function editor(model) {
  const calls = [];
  const systems = [];
  model.plan = request;
  model.reply = ({ messages, tools }) => {
    if (!tools.length) return "Rename total to amount";
    systems.push(JSON.stringify(messages));
    const call = (name, args) => {
      calls.push(name);
      return {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: "shop_" + calls.length,
            type: "function",
            function: { name, arguments: JSON.stringify(args) },
          },
        ],
      };
    };
    if (!calls.length && tools.includes("read_file"))
      return call("read_file", { path: "shop-api/orders.js" });
    const writes = calls.filter((name) => name === "write_file").length;
    if (tools.includes("write_file") && writes === 0)
      return call("write_file", { path: "shop-api/orders.js", content: orders("amount") });
    if (tools.includes("write_file") && writes === 1)
      return call("write_file", { path: "shop-web/cart.js", content: cart("amount") });
    if (tools.includes("write_file") && writes === 2)
      return call("write_file", { path: "compose.yml", content: compose("amount") });
    return "The API and the shop both use `amount` now.";
  };
  return { calls, systems };
}

export default async function run({ relaunch, seeded, shot, model }) {
  const root = seeded.workspace.path;
  const { page } = await relaunch({ whileClosed: () => project(root) });
  const { calls, systems } = editor(model);
  const until = async (test, label, timeout = 30_000) => {
    for (const start = Date.now(); Date.now() - start < timeout; await delay(250)) {
      const result = await test();
      if (result) return result;
    }
    throw new Error("Timed out waiting for " + label);
  };
  const show = page.getByRole("button", { name: "Show sidebar" });
  const narrow = await show.isVisible();
  if (narrow) await show.click();
  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  const hide = page.getByRole("button", { name: "Hide sidebar" });
  if (narrow && (await hide.isVisible())) await hide.click();

  // Before: the folder's edits, and what a new branch would start from.
  await page.getByRole("button", { name: "Inspect 1 existing edit" }).click();
  const edits = page.getByRole("dialog", { name: "Existing edits" });
  await edits.getByText("shop-web/notes.md", { exact: true }).click();
  await edits
    .getByText(/owner's own note/)
    .first()
    .waitFor();
  await shot("01-existing-edits");
  await page.keyboard.press("Escape");
  await edits.waitFor({ state: "hidden" });
  assert.equal(await launchOffers(page, "Where to work", "compare"), false);
  await openLaunchMenu(page, "Where to work");
  assert.deepEqual(
    await page
      .locator(".launch-menu *")
      .evaluateAll((all) =>
        all
          .filter((el) => el.scrollWidth > el.clientWidth + 1 && el.clientWidth)
          .map((el) => el.textContent),
      ),
    [],
    "text cut off in the menu",
  );
  await shot("02-where-to-work");
  await closeLaunchMenu(page);
  await chooseLaunch(page, "Where to work", "worktree");
  const note = page.locator(".repository-note").filter({ hasText: "Starts a branch in" });
  await note.waitFor();
  assert.equal(
    (await note.innerText()).replace(/\s+/g, " "),
    "Starts a branch in shop-api (from develop) and shop-web (from main). Left out: shop-docs (no commit yet). Your existing edits stay in the folder.",
  );
  await page.getByLabel("Check command for this branch").fill(check);
  const composer = page.locator(".welcome-input").first();
  await composer.fill(request);
  await shot("03-start");
  await composer.press("Enter");

  const task = () => page.evaluate((t) => window.electronAPI.getTask(t), id);
  const id = await until(
    async () =>
      (await page.evaluate(() => window.electronAPI.listTasks({ limit: 10 }))).find(
        (item) => item.id !== seeded.task.id,
      )?.id,
    "the new session",
  );
  const done = await until(async () => {
    const allow = page.getByRole("button", { name: /^Allow once$/i }).first();
    if (await allow.isVisible()) await allow.click();
    const current = await task();
    return ["completed", "failed", "cancelled"].includes(current.status) &&
      current.worktreeStatus === "active"
      ? current
      : null;
  }, "the finished session");
  assert.equal(done.status, "completed", done.error);
  assert.deepEqual(calls, ["read_file", "write_file", "write_file", "write_file"]);
  assert.match(systems[0], /checked out in each repository of this folder: shop-api, shop-web/);

  const session = done.worktreePath;
  const branch = done.worktreeBranch;
  for (const [name, target, file] of [
    ["shop-api", "develop", "orders.js"],
    ["shop-web", "main", "cart.js"],
  ]) {
    assert.equal(git(path.join(session, name), "branch", "--show-current"), branch);
    assert.equal(git(path.join(root, name), "branch", "--show-current"), target);
    await until(
      () => git(path.join(session, name), "diff", "--name-only", target, "HEAD") === file,
      `the commit in ${name}`,
    );
    assert.match(read(session, name, file), /amount/);
    assert.match(read(root, name, file), /total/);
  }
  assert.ok(!fs.existsSync(path.join(session, "shop-web", "notes.md")));
  assert.ok(!fs.existsSync(path.join(session, "shop-docs")));
  console.log("One branch in both repositories; the project folder is untouched.");
  await shot("04-finished");

  // Beside the conversation: a tab for each changed repository.
  await page.getByRole("button", { name: "Show changes beside conversation" }).click();
  const pane = page.locator(".br-pane");
  const tab = (name) => pane.getByRole("button", { name: new RegExp("^" + name) }).first();
  await pane.getByRole("region", { name: "Difference in orders.js" }).waitFor();
  assert.match(await pane.locator(".br-pane-beside").innerText(), beside);
  await fits(pane);
  await shot("05-diff-api");
  await tab("shop-web").click();
  await pane.getByRole("region", { name: "Difference in cart.js" }).waitFor();
  await pane.getByRole("button", { name: "Reference cart.js in your draft" }).click();
  const draft = page.locator(".input-textarea").last();
  await until(
    async () =>
      (await draft.evaluate((el) => el.value ?? el.innerText)).includes("shop-web/cart.js"),
    "the repository in the reference",
  );
  await draft.fill("");
  await shot("06-diff-web");

  // One check answers for both; the owner's edit holds back only its own repository.
  await pane.getByRole("button", { name: "Branch review", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Review branches" });
  const main = dialog.locator(".br-main");
  await main.locator(".br-file").filter({ hasText: "cart.js" }).waitFor();
  await main.getByRole("button", { name: "Run checks", exact: true }).click();
  await main
    .locator(".br-permission")
    .getByRole("button", { name: /^Allow once$/i })
    .click();
  await main.getByText("Check passed", { exact: true }).waitFor();
  await main
    .getByText(/shop-web in the project folder has 1 pending edit/)
    .first()
    .waitFor();
  assert.ok(await main.getByRole("button", { name: "Merge", exact: true }).isDisabled());
  await shot("07-web-held-back");
  await dialog.locator(".br-sidebar button").filter({ hasText: "shop-api" }).first().click();
  await main.locator(".br-file").filter({ hasText: "orders.js" }).waitFor();
  await main.getByText("Check passed", { exact: true }).waitFor();
  await fits(main);
  await shot("08-api-ready");
  const merge = async () => {
    await main.getByRole("button", { name: "Merge", exact: true }).click();
    const confirm = main.getByRole("group", { name: "Confirm branch action" });
    const question = await confirm.innerText();
    await shot("09-confirm");
    await confirm.locator(".br-primary").click();
    return question;
  };
  assert.match(await merge(), /develop branch of shop-api/);
  await until(() => /amount/.test(read(root, "shop-api", "orders.js")), "the merge in shop-api");
  assert.match(read(root, "shop-web", "cart.js"), /total/);
  assert.equal((await task()).worktreeStatus, "active");
  await dialog.getByText(/Still to merge: shop-web\. compose\.yml is in no repository/).waitFor();
  await delay(1500);
  await shot("10-api-merged");
  console.log("shop-api merged; the session stays open for shop-web.");

  fs.unlinkSync(path.join(root, "shop-web", "notes.md"));
  await dialog.getByRole("button", { name: "Refresh branches" }).click();
  await main.locator(".br-file").filter({ hasText: "cart.js" }).waitFor();
  await until(
    () => main.getByRole("button", { name: "Merge", exact: true }).isEnabled(),
    "shop-web to be ready",
  );
  assert.match(await merge(), /main branch of shop-web/);
  await until(async () => (await task()).worktreeStatus === "merged", "the closed session");
  assert.match(read(root, "shop-web", "cart.js"), /amount/);
  assert.equal(git(path.join(root, "shop-web"), "status", "--porcelain"), "");
  // Nothing brings the file beside the repositories over, so the last merge says where it is.
  await dialog.getByText(/in shop-web locally\. compose\.yml is in no repository/).waitFor();
  assert.match(read(root, "compose.yml"), /total/);
  assert.match(read(session, "compose.yml"), /amount/);
  await delay(1500);
  await shot("11-merged");
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await delay(500);
  await shot("12-closed");
  console.log(
    "Both repositories merged into their own branches; the session closed with the last.",
  );

  // The closed session goes on in a new one, again with one branch in each repository.
  await page.getByRole("button", { name: "Start a new branch", exact: true }).click();
  const next = await until(
    () =>
      page.evaluate(
        async (source) =>
          (await window.electronAPI.listTasks({ limit: 30 })).find(
            (entry) => entry.branchFromTaskId === source && entry.worktreeStatus === "active",
          ),
        id,
      ),
    "the new branch",
  );
  for (const name of ["shop-api", "shop-web"]) {
    const checkout = path.join(next.worktreePath, name);
    assert.equal(git(checkout, "branch", "--show-current"), next.worktreeBranch);
    assert.equal(
      git(checkout, "rev-parse", "HEAD"),
      git(path.join(root, name), "rev-parse", "HEAD"),
    );
  }
  await delay(1500);
  await shot("13-new-branch");
  console.log("A new branch starts at the merged work in both repositories.");
}
