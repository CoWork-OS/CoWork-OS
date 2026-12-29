// Settings screens that differ by platform, then one real shell command.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

export default async ({ page, app, shot, seeded, model }) => {
  const linux = process.platform === "linux";
  // The window itself, with the frame the desktop draws. Page pictures leave the frame out.
  const screen = async (name) => {
    if (!linux || !process.env.LX_SCREEN) return;
    await page.waitForTimeout(400);
    execFileSync("import", ["-window", "root", path.join(process.env.LX_SCREEN, `${name}.png`)]);
  };
  if (linux && process.env.LX_SCREEN) {
    await app.evaluate(({ BrowserWindow }) => {
      const main = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/renderer/index.html"));
      main.show();
      main.focus();
    });
    await page.waitForTimeout(1500);
  }
  await shot("home");
  await screen("home");
  if (linux) {
    console.log("tray", JSON.stringify(await page.evaluate(() => window.electronAPI.saveTraySettings({ enabled: true }).catch((e) => String(e)))));
    await page.waitForTimeout(2500);
    await screen("tray");
    const visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/renderer/index.html"))?.isVisible() ?? "gone");
    if (process.env.LX_TRAY === "1") {
      try {
        execFileSync("wmctrl", ["-c", "CoWork OS"]);
        await page.waitForTimeout(1500);
        console.log("visible after its close button:", await visible());
        await screen("tray-closed");
        execFileSync("xdotool", ["mousemove", "1299", "13", "click", "1"]);
        await page.waitForTimeout(1500);
        console.log("visible after a click on the tray icon:", await visible());
        await screen("tray-reopened");
        execFileSync("xdotool", ["mousemove", "1299", "13", "click", "3"]);
        await page.waitForTimeout(1200);
        await screen("tray-menu");
        execFileSync("xdotool", ["key", "Escape"]);
        await page.waitForTimeout(400);
      } catch (error) { console.log("tray check failed:", String(error)); }
    }
  }
  console.log("menu bar visible:", await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isMenuBarVisible()));
  console.log("sandbox:", await page.evaluate(() => window.electronAPI.getCommandSandboxStatus?.({ recheck: true }).catch((e) => String(e))));
  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();
  await page.locator(".main-header").first().waitFor();
  await page.waitForTimeout(800);
  const inBar = async (name) => {
    const [bar, header] = await Promise.all([".title-bar", ".main-header"].map((s) => page.locator(s).first().boundingBox()));
    console.log(name, "title bar", JSON.stringify(bar), "header", JSON.stringify(header));
    await shot(name);
    await screen(name);
    return header.y >= bar.y - 1 && header.y + header.height <= bar.y + bar.height + 1;
  };
  const okOpen = await inBar("session");
  await page.getByRole("button", { name: /(hide|collapse|toggle|close) sidebar/i }).first().click();
  await page.waitForTimeout(600);
  const okCollapsed = await inBar("session-sidebar-hidden");
  await page.getByRole("button", { name: /(show|expand|toggle|open) sidebar/i }).first().click();
  await page.waitForTimeout(600);
  if (process.env.LX_BEFORE !== "1") assert(okOpen && okCollapsed, "the session header is outside the title bar");
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await page.locator(".settings-nav-item").first().waitFor();
  for (const id of ["general", "appearance", "notifications", "shortcuts", "security", "tools"]) {
    const item = page.locator(`.settings-nav-item[data-tab="${id}"]`);
    if (!(await item.count())) { console.log("no page", id); continue; }
    await item.first().click();
    await page.waitForTimeout(700);
    if (id === "tools") {
      await page.getByRole("button", { name: "Built-in Tools", exact: true }).or(page.getByRole("tab", { name: "Built-in Tools", exact: true })).first().click();
      await page.waitForTimeout(1500);
    }
    await shot(`settings-${id}`);
    if (id === "general") {
      const tray = page.getByText(/Show (menu bar|system tray) icon|aren't available on this system yet/).first();
      await tray.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => console.log("no tray setting"));
      await shot("settings-tray");
    }
    const notice = page.getByText(/No sandbox for shell commands|run in a Docker container/);
    if (await notice.count()) {
      await notice.first().scrollIntoViewIfNeeded();
      console.log("notice on", id, "|", await notice.first().evaluate((el) => el.closest("p").innerText));
      await shot(`settings-${id}-sandbox`);
    }
    const computerUse = page.getByText(/Computer use (runs|is off) on this computer/);
    if (await computerUse.count()) {
      await computerUse.first().scrollIntoViewIfNeeded();
      await shot("settings-computer-use");
    }
    const text = await page.locator(".settings-content, .settings-page, main").first().innerText().catch(() => "");
    for (const line of text.split("\n").filter((l) => /tray|menu bar|this Mac|Finder|macOS|Wayland/.test(l))) console.log(id, "|", line);
  }
  await page.getByRole("button", { name: "Home", exact: true }).first().click();
  await page.waitForTimeout(500);

  let asked = false;
  model.reply = ({ messages, tools }) => {
    if (!asked && tools.includes("run_command")) {
      asked = true;
      return { role: "assistant", content: "", tool_calls: [{ id: "c1", type: "function", function: { name: "run_command", arguments: JSON.stringify({ command: "uname -s > made-by-command.txt" }) } }] };
    }
    return "The file is ready.";
  };
  const id = await page.evaluate(
    (workspaceId) => window.electronAPI.createTask({ title: "Write the system name", prompt: "Run the shell command `uname -s > made-by-command.txt` in this folder with run_command.", workspaceId }).then((t) => t.id),
    seeded.workspace.id,
  );
  const row = page.locator(`[data-task-id="${id}"]`).first();
  await row.waitFor({ timeout: 10_000 }).catch(async () => {
    await page.getByRole("button", { name: /show sidebar|open sidebar|expand sidebar/i }).first().click();
  });
  await row.click();
  let approvals = 0;
  const end = Date.now() + 70_000;
  let task;
  while (Date.now() < end) {
    task = await page.evaluate((taskId) => window.electronAPI.getTask(taskId), id);
    if (["completed", "failed", "cancelled"].includes(task.status)) break;
    const allow = page.getByRole("button", { name: /^(Allow once|Approve once|Approve|Allow)$/i }).first();
    if (await allow.isVisible().catch(() => false)) {
      approvals += 1;
      console.log("approval |", (await allow.evaluate((el) => (el.closest(".input-request-card") ?? el.closest("[role=dialog]") ?? el.parentElement).innerText)).slice(0, 700));
      await shot("command-approval");
      await screen("command-approval");
      await allow.click();
    }
    await page.waitForTimeout(400);
  }
  await shot("command-finished");
  console.log("last model messages:", JSON.stringify(model.requests.at(-1)?.messages?.slice(-2)).slice(0, 1200));
  const made = path.join(seeded.workspace.path, "made-by-command.txt");
  console.log("task", task?.status, "approvals", approvals, "asked", asked, "file", fs.existsSync(made) && fs.readFileSync(made, "utf8").trim());
  assert(asked, "the model was never offered run_command");
  assert(fs.existsSync(made), "the command did not run");
  if (linux) {
    const docker = process.env.LX_DOCKER === "1";
    assert(docker ? true : approvals >= 1, "a command ran without a sandbox and without asking");
  }
};
