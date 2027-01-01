// Run with drive-desktop.mjs in an isolated profile. The model is scripted; the app, its project
// store, the folder it makes and the agent's session are real.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const GOAL = "Write a guide to night trains in Europe. Two pages, for first-time travellers.";
const NAME = "Write a guide to night trains in Europe";

let nextId = 0;
const call = (name, args) => ({
  role: "assistant",
  content: null,
  tool_calls: [
    { id: "call_" + ++nextId, type: "function", function: { name, arguments: JSON.stringify(args) } },
  ],
});

export default async function run({ model, shot, app, page }) {
  await app.evaluate(({ Notification }) => {
    Notification.isSupported = () => false;
  });
  let release;
  const held = new Promise((resolve) => (release = resolve));
  const turns = [
    call("studio_item_update", { code: "outline", title: "Outline the guide", status: "working" }),
    call("studio_item_update", { code: "draft", title: "Write the two pages" }),
    call("studio_send", {
      to: ["director"],
      body: "Which route matters most to your readers: **Paris to Vienna** or **Stockholm to Berlin**?",
    }),
  ];
  const seen = [];
  model.reply = async ({ messages, tools }) => {
    const text = JSON.stringify(messages);
    if (!text.includes("You are @lead on the writing project") || !tools.includes("studio_send"))
      return "Done.";
    seen.push(text);
    if (seen.length === 1) await held;
    return turns.shift() ?? "The outline is under way.";
  };
  const button = (name, scope = page) => scope.getByRole("button", { name, exact: true }).first();
  const dialog = () => page.getByRole("dialog").last();
  const ask = (method, input) =>
    page.evaluate(([name, data]) => window.electronAPI.studio.request(name, data), [method, input]);
  const capture = async (name) => {
    await page.waitForTimeout(400);
    await shot(name);
  };

  await button("Studio").click();
  await page.getByRole("heading", { name: "Studio", exact: true }).waitFor();
  await capture("01-home");
  await button("New project").click();
  const goal = dialog().getByLabel("What do you want to get done?");
  await button("Start", dialog()).waitFor();
  assert(await goal.evaluate((field) => field === document.activeElement), "Typing starts at once");
  await capture("02-empty");
  assert(await button("Start", dialog()).isDisabled(), "Nothing starts without a request");
  assert.equal(await dialog().getByRole("combobox").count(), 0, "The choices are out of sight");
  await goal.fill(GOAL);
  await page.waitForFunction(() => !document.querySelector(".fs-dialog button[type=submit]").disabled);
  await capture("03-filled");
  await button("Options", dialog()).click();
  await dialog().getByLabel("Type").selectOption({ label: "Writing" });
  await dialog().getByText("New folder", { exact: true }).waitFor();
  await capture("03-options");
  await button("Start", dialog()).click();
  await page.getByRole("dialog").first().waitFor({ state: "detached", timeout: 30_000 });
  await page.getByText("@lead is at work", { exact: true }).waitFor({ timeout: 30_000 });
  await capture("04-planning");
  release();
  await page.getByText("Outline the guide", { exact: true }).first().waitFor({ timeout: 60_000 });
  await page.getByText("Write the two pages", { exact: true }).first().waitFor();
  await page.getByText(/Which route matters most/).first().waitFor({ timeout: 60_000 });
  await capture("05-plan");

  const [project] = await ask("projects.list", { archived: false });
  assert.equal(project.name, NAME);
  assert.equal(project.kind, "writing");
  assert.equal(project.brief, GOAL);
  const board = await ask("projects.get", { projectId: project.id });
  assert.deepEqual(
    board.items.map((item) => [item.code, item.status]).sort(),
    [
      ["draft", "todo"],
      ["outline", "working"],
    ],
    "Planned work is not shown as begun",
  );
  const folder = path.join(os.homedir(), "CoWork Projects", NAME);
  assert.equal(path.resolve(board.workspacePath, project.folder), folder);
  assert(fs.statSync(folder).isDirectory());
  assert.deepEqual(board.seats.map((seat) => seat.handle), ["lead"]);
  assert(seen[0].includes(GOAL), "The agent reads the person's own words");
  console.log("One sentence made the folder, the project, its agent and its plan.");

  // A name without a verb. The agent's first message must still be taken as work to do.
  const FILM = "A short film about a paper snow leopard.";
  let given;
  model.reply = async ({ messages, tools }) => {
    const text = JSON.stringify(messages);
    if (!text.includes("You are @lead on the") || !text.includes(FILM)) return "Done.";
    given ??= tools;
    if (!tools.includes("studio_item_update")) return "I would plan the shots first.";
    return text.includes("Plan the shots") ? "The plan is ready." : call("studio_item_update", { code: "plan", title: "Plan the shots" });
  };
  await button("All projects").click();
  await button("New project").click();
  await goal.fill(FILM);
  await button("Start", dialog()).click();
  await page.getByText("Plan the shots", { exact: true }).first().waitFor({ timeout: 60_000 }).catch(() => {});
  assert(given?.includes("studio_item_update"), "The first turn has the tools to plan with");
  assert(given.includes("run_command"), "And those to do the work");
  await page.getByText("Plan the shots", { exact: true }).first().waitFor();
  await capture("05-film-plan");

  // What was typed goes along to the full form, which starts nothing.
  await button("All projects").click();
  await button("New project").click();
  await goal.fill("Compare three batteries.");
  await button("Options", dialog()).click();
  await dialog().getByLabel("Type").selectOption({ label: "Research" });
  await button("Set it up myself", dialog()).click();
  assert.equal(await dialog().getByLabel("Brief").inputValue(), "Compare three batteries.");
  assert.equal(await dialog().getByLabel("Name", { exact: true }).inputValue(), "Compare three batteries");
  assert(await dialog().getByRole("radio", { name: "Research", exact: true }).isChecked());
  await capture("06-myself");
  await button("Cancel", dialog()).click();
  assert.equal((await ask("projects.list", { archived: false })).length, 2);

  await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().includes("/renderer/index.html"),
    );
    win?.setSize(1000, 680);
  });
  await button("New project").click();
  await button("Options", dialog()).click();
  const fits = await dialog().evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight);
  assert(fits, "The dialog fits a small window");
  await capture("07-small-window");
}
