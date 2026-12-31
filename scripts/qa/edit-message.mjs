// node scripts/qa/drive-desktop.mjs scripts/qa/edit-message.mjs --sessions=1 --theme=calm --shots=/tmp/cowork-edit-message
//
// A sent message is changed and run again. The new session has the conversation up to it and
// nothing after, and the first session stays as it was, stopped if it was working. Files go back
// only when asked. A session with its own branch gets a new one from the commit before the
// message. The versions are still linked after a restart.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chooseLaunch } from "./launch-line-steps.mjs";

async function until(read, explain) {
  for (let i = 0; i < 120; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

function git(folder, ...args) {
  return execFileSync("git", ["-C", folder, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

/** Deletes for real inside the throwaway folder: the person's own Trash is not for test files. */
const install = (app, root) =>
  app.evaluate(({ shell }, folder) => {
    shell.trashItem = async (file) => {
      if (!file.startsWith(folder)) throw new Error(`Outside the test folder: ${file}`);
      process.getBuiltinModule("node:fs").rmSync(file);
    };
  }, root);

export default async function editMessage(context) {
  const { model, relaunch, seeded, shot } = context;
  let { app, page } = context;
  const folder = fs.realpathSync(seeded.workspace.path);
  const totals = path.join(folder, "totals.txt");
  await install(app, folder);

  const written = { "Write the totals": "42\n", "Write the totals in euros": "42 EUR\n" };
  let hold = null;
  model.reply = ({ messages }) => {
    const text = (message) =>
      typeof message.content === "string" ? message.content : JSON.stringify(message.content);
    const at = messages.findLastIndex(
      (message) => message.role === "user" && /Write the totals|chart|Plan the totals|autumn/.test(text(message)),
    );
    const asked = at >= 0 ? text(messages[at]) : "";
    const content = Object.entries(written).findLast(([words]) => asked.includes(words))?.[1];
    if (content && !messages.slice(at).some((message) => message.role === "tool"))
      return {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            id: `write-${model.requests.length}`,
            type: "function",
            function: {
              name: "write_file",
              arguments: JSON.stringify({ path: "totals.txt", content }),
            },
          },
        ],
      };
    if (content) return `The totals are in totals.txt: ${content.trim()}.`;
    if (asked.includes("autumn")) return "Here is the autumn plan.";
    const answer = { role: "assistant", content: "A bar chart fits these totals." };
    if (hold) return hold.then(() => answer);
    if (asked.includes("chart")) return answer;
    return "Here is the plan again, with two steps.";
  };

  const tasks = () => page.evaluate(() => window.electronAPI.listTasks());
  const statusOf = async (id) =>
    (await page.evaluate((taskId) => window.electronAPI.getTask(taskId), id)).status;
  const settled = (id) => until(async () => (await statusOf(id)) === "completed", "the answer");
  const open = async (id) => {
    const show = page.getByRole("button", { name: "Show sidebar" });
    if (await show.isVisible()) await show.click();
    await page.locator(`[data-task-id="${id}"]`).first().click();
  };
  const send = async (text) => {
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    await box.fill(text);
    await box.press("Enter");
  };
  const bubble = (text) => page.locator(".chat-message.user-message", { hasText: text }).last();
  // Looked up each time: the restart below opens a new window.
  const editor = () => page.getByRole("form", { name: "Edit message" });
  const edit = async (text) => {
    await bubble(text).hover();
    await bubble(text).getByRole("button", { name: "Edit and run again" }).click();
    await page.getByText(/in a new session/).waitFor();
    // The text and the buttons are both on screen, also in a small window.
    await until(
      () =>
        editor().evaluate((form) => {
          const page = form.closest(".main-body").getBoundingClientRect();
          const box = form.getBoundingClientRect();
          return box.top >= page.top - 1 && box.bottom <= page.bottom + 1;
        }),
      "the whole editor on screen",
    );
  };
  const change = (text) => page.getByRole("textbox", { name: "Message", exact: true }).first().fill(text);
  const versionText = () => page.locator(".message-versions-count").first().innerText();
  /** Runs the edited message and returns the session it started. */
  const run = async () => {
    const known = new Set((await tasks()).map((task) => task.id));
    await page.getByRole("button", { name: "Run again", exact: true }).click();
    return until(
      async () => (await tasks()).find((task) => !known.has(task.id)),
      "a new session",
    );
  };
  const source = seeded.task.id;

  await open(source);
  await send("Write the totals");
  await until(() => fs.existsSync(totals), "totals.txt");
  await settled(source);
  await send("Suggest a chart");
  await page.getByText("A bar chart fits").first().waitFor();
  await settled(source);
  await bubble("Write the totals").hover();
  await shot("1-sent");

  // Cancel changes nothing.
  await edit("Write the totals");
  await change("Something else");
  await page.keyboard.press("Escape");
  await editor().waitFor({ state: "detached" });
  assert.equal((await tasks()).length, 1);

  // Files stay unless the person asks, and the model is told so.
  await edit("Write the totals");
  await page.getByText("Put back 1 file changed since this message").waitFor();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await shot("2-editor");
  await change("Plan the totals first");
  const before = model.requests.length;
  const second = await run();
  assert.equal(second.title.startsWith("Edit 2 · "), true, second.title);
  await settled(second.id);
  assert.equal(fs.readFileSync(totals, "utf8"), "42\n");
  const sent = JSON.stringify(model.requests.slice(before).map((request) => request.messages));
  assert(sent.includes("Plan the totals first"), "The edited message reaches the model");
  assert(sent.includes("Here is a draft"), "So does the conversation before it");
  assert(!sent.includes("Suggest a chart"), "Later messages must not");
  assert(sent.includes("totals.txt"), "The model is told which files the first run left");
  await until(async () => (await versionText()) === "2 / 2", "the version switch");
  assert.equal(await page.getByText("Note from CoWork OS").count(), 0, "The note isn't shown");
  await shot("3-second-version");

  // The first session is complete, and one click away.
  await page.getByRole("button", { name: "Previous version" }).click();
  await page.getByText("A bar chart fits").first().waitFor();
  assert.equal(await versionText(), "1 / 2");
  await shot("4-first-version");

  // This time the file goes back before the new run writes its own.
  await edit("Write the totals");
  await page.getByRole("checkbox", { name: /Put back 1 file/ }).check();
  await change("Suggest another chart");
  const third = await run();
  await settled(third.id);
  assert.equal(fs.existsSync(totals), false, "totals.txt went back to not being there");
  await until(async () => (await versionText()) === "3 / 3", "the third version");

  // A session that is still at work stops first.
  await open(source);
  let release;
  hold = new Promise((resolve) => (release = resolve));
  await send("Check the chart");
  await until(async () => (await statusOf(source)) === "executing", "the session to work");
  await edit("Suggest a chart");
  await page.getByText("Stops this session, then runs in a new session.").waitFor();
  await shot("5-working");
  await change("Suggest a pie chart");
  const fourth = await run();
  assert.equal(await statusOf(source), "cancelled");
  release();
  hold = null;
  await settled(fourth.id);
  await open(source);

  // The message that began the session runs as a new one, without the conversation after it.
  const opening = page.locator(".chat-message.user-message").first();
  await opening.hover();
  await opening.getByRole("button", { name: "Edit and run again" }).click();
  await page.getByText(/in a new session/).waitFor();
  await change("Plan the autumn workshop");
  const from = model.requests.length;
  const fresh = await run();
  await settled(fresh.id);
  const opened = JSON.stringify(model.requests.slice(from).map((request) => request.messages));
  assert(opened.includes("Plan the autumn workshop"));
  assert(!opened.includes("Write the totals"), "The first message starts from nothing");
  await until(async () => (await versionText()) === "2 / 2", "the opening's versions");
  await shot("6-opening");

  // It is told about the files that the version before it left, and the page doesn't show that.
  await send("Write the totals");
  await until(() => fs.existsSync(totals), "the file");
  await settled(fresh.id);
  await opening.hover();
  await opening.getByRole("button", { name: "Edit and run again" }).click();
  await page.getByText("Put back 1 file changed since this message").waitFor();
  await change("Plan the autumn workshop in two steps");
  const asked = model.requests.length;
  const again = await run();
  await settled(again.id);
  await until(async () => (await versionText()) === "3 / 3", "the opening's third version");
  assert(
    JSON.stringify(model.requests.slice(asked)).includes("which are still as it left them"),
    "The new session knows about the kept file",
  );
  assert(!(await page.locator("body").innerText()).includes("still as it left them"));

  const root = seeded.workspace.path;
  ({ app, page } = await relaunch({
    whileClosed: () => {
      git(root, "init", "-b", "main");
      git(root, "config", "user.name", "Edit fixture");
      git(root, "config", "user.email", "fixture@example.invalid");
      git(root, "config", "commit.gpgsign", "false");
      fs.writeFileSync(path.join(root, ".gitignore"), ".cowork-worktrees/\n.cowork/\n");
      git(root, "add", ".gitignore");
      git(root, "commit", "-m", "Start");
    },
  }));
  await install(app, folder);
  await open(third.id);
  await until(async () => (await versionText()) === "3 / 3", "the versions after a restart");

  // A session with its own branch: the new branch has the first message's work, not the second's.
  await page.getByRole("button", { name: "New session", exact: true }).first().click();
  await chooseLaunch(page, "Where to work", "worktree");
  await page.getByText(/^Starts at /).waitFor();
  const seen = new Set((await tasks()).map((task) => task.id));
  await send("Suggest a chart");
  const branched = await until(async () => (await tasks()).find((task) => !seen.has(task.id)), "the branch session");
  await settled(branched.id);
  const checkoutOf = async (id) =>
    (await page.evaluate((taskId) => window.electronAPI.getTask(taskId), id)).worktreePath;
  const first = await until(() => checkoutOf(branched.id), "the first branch");
  await send("Write the totals");
  await until(() => git(first, "log", "--oneline").split("\n").length === 2, "its first commit");
  await settled(branched.id);
  await send("Write the totals in euros");
  await until(() => git(first, "log", "--oneline").split("\n").length === 3, "its second commit");
  await settled(branched.id);
  await edit("Write the totals in euros");
  await page.getByText(/on a new branch, from the last commit before this message/).waitFor();
  await shot("7-branch");
  await change("Suggest a chart");
  const other = await run();
  await settled(other.id);
  const secondCheckout = await checkoutOf(other.id);
  assert.notEqual(secondCheckout, first);
  assert.equal(fs.readFileSync(path.join(secondCheckout, "totals.txt"), "utf8"), "42\n");
  assert.equal(fs.readFileSync(path.join(first, "totals.txt"), "utf8"), "42 EUR\n");
}
