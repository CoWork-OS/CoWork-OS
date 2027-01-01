// node scripts/qa/drive-desktop.mjs scripts/qa/skill-drafts.mjs --sessions=1 --theme=calm --size=1200x900 --shots=/tmp/cowork-skill-drafts
//
// A person corrects the agent, and the session offers what it learned as a skill. The model that
// writes it sees the tool calls of every plan step, not what they returned. Nothing is saved before
// Save, which writes one skill with the words the person typed on the card. The card
// stays under the turn it came from, after its files line, when the conversation goes on. Not now
// takes a card away. Both answers are still there after a restart. The switch in Settings stops
// the offers and the extra model call.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const WRITER = "You write skills for CoWork OS";
const ONE_DAY = "Keep it to one day";
const READ_SALES = "Read sales.csv";
const SLOW_DRAFT_MS = 6_000;
const REPORT = {
  save: true,
  name: "Outline the weekly sales report",
  when_to_use: "Use when the person asks for the weekly sales report.",
  steps: [
    "Read the sales sheet the person names and check that every region has a row.",
    "Sum the sales of each region, and keep the totals in the currency of the sheet.",
    "Compare each total with the week before and note every change of more than ten percent.",
    "Plan one table of totals and one short paragraph for each large change.",
    "End with the three things the person should look at first.",
  ],
  watch_out: ["Write dates as day.month.year, for example 05.01.2027.", "Don't round the totals."],
  check: ["The totals in the table match the sheet."],
};
const AGENDA = {
  ...REPORT,
  name: "Plan a workshop agenda",
  when_to_use: "Use when the person asks for the agenda of a workshop.",
  steps: ["List the topics.", "Give each topic half an hour.", "Add a break after two topics."],
  watch_out: ["Keep a workshop to one day."],
  check: [],
};

/** A local model sometimes stops here. The app then asks once more. */
const STOPPED_EARLY = { save: true, reason: "One day holds for every workshop." };

async function until(read, explain) {
  for (let i = 0; i < 160; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

export default async function skillDrafts(context) {
  const { model, relaunch, seeded, shot } = context;
  let { app, page } = context;
  const skillsFolder = path.join(seeded.workspace.path, "skills");
  const skills = () => (fs.existsSync(skillsFolder) ? fs.readdirSync(skillsFolder) : []);

  fs.writeFileSync(path.join(seeded.workspace.path, "sales.csv"), "region,sales\nNorth,120\n");
  const call = (tool, input) => ({
    role: "assistant",
    content: "",
    tool_calls: [
      {
        id: `call-${model.requests.length}`,
        type: "function",
        function: { name: tool, arguments: JSON.stringify(input) },
      },
    ],
  });

  const written = [];
  model.reply = ({ messages }) => {
    const all = JSON.stringify(messages);
    if (all.includes(WRITER)) {
      written.push(all);
      if (all.includes("agenda"))
        return JSON.stringify(all.includes("You answered this before") ? AGENDA : STOPPED_EARLY);
      // As slow as a real model: the chat is done drawing the finished turn by then.
      return delay(SLOW_DRAFT_MS).then(() => ({
        role: "assistant",
        content: JSON.stringify(REPORT),
      }));
    }
    const asked = messages.findLastIndex((message) => message.role === "user");
    const request = JSON.stringify(messages[asked]?.content ?? "");
    const answers = messages.slice(asked).filter(({ role }) => role === "tool").length;
    // The first file is not there, so the record has a failed call too.
    if (request.includes(READ_SALES) && answers < 2)
      return call("read_file", { path: answers === 0 ? "old-sales.csv" : "sales.csv" });
    if (answers === 0) {
      if (request.includes(ONE_DAY))
        return call("write_file", { path: "agenda.md", content: "# Workshop\n\nOne day.\n" });
    }
    return all.includes("agenda")
      ? "Two topics before lunch, one after it, and a break between them."
      : "The outline has three parts: totals by region, large changes, and what to look at first.";
  };

  const tasks = () => page.evaluate(() => window.electronAPI.listTasks());
  const settled = (id, count) =>
    until(
      () =>
        page.evaluate(
          async ([taskId, answers]) => {
            const task = await window.electronAPI.getTask(taskId);
            const shown = document.querySelectorAll(".chat-message.user-message").length;
            return task.status === "completed" && shown >= answers;
          },
          [id, count],
        ),
      "the answer",
    );
  const send = async (text) => {
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    await box.fill(text);
    await box.press("Enter");
  };
  const open = async (id) => {
    const show = page.getByRole("button", { name: "Show sidebar" });
    if (await show.isVisible()) await show.click();
    await page.locator(`[data-task-id="${id}"]`).first().click();
  };
  const start = async (text) => {
    const known = new Set((await tasks()).map((task) => task.id));
    await page.getByRole("button", { name: "New session", exact: true }).first().click();
    await send(text);
    const task = await until(
      async () => (await tasks()).find((one) => !known.has(one.id)),
      "a new session",
    );
    assert.equal(task.workspaceId, seeded.workspace.id, "The session works in the test folder");
    await settled(task.id, 1);
    return task.id;
  };
  const card = () => page.getByRole("region", { name: "Save this as a skill?" });
  const button = (name) => card().getByRole("button", { name, exact: true });
  const sent = (text) => page.locator(".chat-message.user-message", { hasText: text }).last();
  const files = () => page.getByRole("group", { name: "Files from this turn" }).last();
  /** Waits until these are on the page from top to bottom, in this order. */
  const inOrder = (explain, ...parts) =>
    until(async () => {
      const boxes = await Promise.all(
        parts.map(async (part) => ((await part.count()) > 0 ? part.boundingBox() : null)),
      );
      return boxes.every((box, i) => box && (i === 0 || box.y > boxes[i - 1].y));
    }, explain);
  const resize = (width, height) =>
    app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size),
      [width, height],
    );

  await open(seeded.task.id);
  model.plan = [READ_SALES, "Suggest the outline"];
  const report = await start("Suggest an outline for the weekly sales report");
  model.plan = undefined;
  assert.equal(written.length, 0, "A first request is no reason for a draft");
  await send("No, please use day.month.year dates in the report");
  await card().waitFor();
  assert.equal(written.length, 1);
  assert(written[0].includes("No, please use day.month.year dates in the report"));
  const [before, after] = JSON.parse(written[0]).at(-1).content.split(">>> The person typed");
  assert(after, "The record says where the correction came");
  assert(before.includes(`Step: ${READ_SALES}\n- read_file: old-sales.csv (failed: `), "Why it failed");
  assert(before.includes("\n- read_file: sales.csv\n"), "The first step's other call");
  assert(!written[0].includes("North,120"), "What a tool returned stays out");
  await card()
    .getByText("From your correction: “No, please use day.month.year dates in the report”")
    .waitFor();
  assert.deepEqual(skills(), [], "Nothing is saved before Save");
  const status = () => page.evaluate((id) => window.electronAPI.getTask(id), report);
  assert.equal((await status()).status, "completed", "The session stays finished");
  await card().scrollIntoViewIfNeeded();
  await shot("1-card");

  await button("Show all").click();
  await button("Show less").waitFor();
  await card().getByText("The totals in the table match the sheet.").scrollIntoViewIfNeeded();
  await shot("2-expanded");

  // Keyboard only: Edit moves to the first field, and what was typed stays there.
  await button("Edit").focus();
  await page.keyboard.press("Enter");
  const name = card().getByRole("textbox", { name: "Name", exact: true });
  await until(() => name.evaluate((field) => field === document.activeElement), "the first field");
  await name.fill("Weekly sales report, my way");
  await open(seeded.task.id);
  await page.getByText("Here is a draft").first().waitFor();
  await open(report);
  await card().waitFor();
  assert.equal(await name.inputValue(), "Weekly sales report, my way");
  await card().scrollIntoViewIfNeeded();
  await shot("3-edit");
  await resize(680, 900);
  await delay(400);
  await card().scrollIntoViewIfNeeded();
  const fits = () =>
    card().evaluate((element) => {
      const box = element.getBoundingClientRect();
      return (
        box.left >= 0 && box.right <= window.innerWidth && element.scrollWidth <= box.width + 1
      );
    });
  assert(await fits(), "The card fits a 680 px window");
  await shot("4-narrow");
  await resize(1200, 900);
  assert.deepEqual(skills(), []);

  const sharedSkills = () =>
    page.evaluate(async () => (await window.electronAPI.listCustomSkills()).length);
  const shared = await sharedSkills();
  await button("Save").dblclick();
  const saved = () =>
    page.getByText("Saved “Weekly sales report, my way”. Tasks in this project can use it.");
  await saved().waitFor();
  await card().waitFor({ state: "detached" });
  assert.deepEqual(skills(), ["weekly-sales-report-my-way.json"], "One skill, once");
  assert((await sharedSkills()) >= shared, "Bundled and feature pack skills are still there");
  const skill = JSON.parse(fs.readFileSync(path.join(skillsFolder, skills()[0]), "utf8"));
  assert.equal(skill.description, REPORT.when_to_use);
  assert(skill.prompt.startsWith("## Steps\n\n1. Read the sales sheet"));
  assert(skill.prompt.includes("## Watch out for\n\n- Write dates as day.month.year"));
  await shot("5-saved");

  const agenda = await start("Plan the agenda for our spring workshop");
  await send(`Not what I asked. ${ONE_DAY}`);
  await card().waitFor();
  assert.equal(written.length, 3, "An answer that stopped early is asked for once more");
  assert(fs.existsSync(path.join(seeded.workspace.path, "agenda.md")), "The turn changed a file");
  await inOrder("the card after its files line", sent(ONE_DAY), files(), card());
  await card().scrollIntoViewIfNeeded();
  await shot("6-files-line");
  await send("Add a lunch break");
  await settled(agenda, 3);
  await inOrder(
    "the card above the next message",
    sent(ONE_DAY),
    files(),
    card(),
    sent("Add a lunch break"),
  );
  assert.equal(await card().count(), 1);
  assert.equal(written.length, 3, "An ordinary message brings no second draft");
  await shot("7-next-turn");
  await button("Not now").click();
  await card().waitFor({ state: "detached" });
  await shot("8-not-now");

  ({ app, page } = await relaunch());
  await open(agenda);
  await page.getByText("Not what I asked").first().waitFor();
  await delay(1_000);
  assert.equal(await card().count(), 0, "A declined draft stays away");
  await open(report);
  await saved().waitFor();
  assert.equal(skills().length, 1);

  // With the switch off, a correction is just a correction.
  await page.evaluate(() => window.electronAPI.setSkillSuggestions(false));
  const calls = written.length;
  const quiet = await start("Suggest a greeting for the welcome letter");
  await send("No, use a formal greeting");
  await settled(quiet, 2);
  await delay(1_500);
  assert.equal(await card().count(), 0);
  assert.equal(written.length, calls, "No extra model call");

  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByPlaceholder(/Search settings/i).fill("Suggest skills from my work");
  await page.getByText("Suggest skills from my work").first().click();
  const toggle = page.getByRole("checkbox", { name: "Suggest skills from my work" });
  await toggle.waitFor({ state: "attached" });
  assert.equal(await toggle.isChecked(), false);
  await shot("9-settings");
}
