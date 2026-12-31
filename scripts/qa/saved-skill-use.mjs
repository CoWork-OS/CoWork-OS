// node scripts/qa/drive-desktop.mjs scripts/qa/saved-skill-use.mjs --sessions=1 --theme=calm --size=1200x900 --shots=/tmp/cowork-saved-skill-use
//
// A project has a skill the person saved. A new session with a request of that kind offers it to
// the planner, although a bundled skill scores the same, and the step can call it although the
// plan doesn't name it. The model gets the skill's rules before it writes the file. A follow-up
// can call it too, and a session about something else hears nothing of it.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const RULE = "Write dates as DD.MM.YYYY and put the total first.";
const SKILL = {
  id: "report-formatting-conventions",
  name: "Report Formatting Conventions",
  description:
    "When writing a short report or summary file (sales, figures, itemised records) that the person wants saved to disk.",
  icon: "📝",
  category: "Custom",
  enabled: true,
  prompt: `## Steps\n\n1. ${RULE}`,
};
const OFFER = `- Skill "${SKILL.id}" (${SKILL.name})`;
const REPORTS = {
  december: "Total: 300\n\n- 04.12.2026: 100\n- 18.12.2026: 200\n",
  january: "Total: 50\n\n- 11.01.2027: 50\n",
};

async function until(read, explain) {
  for (let i = 0; i < 200; i += 1) {
    const result = await read();
    if (result) return result;
    await delay(150);
  }
  throw new Error(`Timed out waiting for ${explain}`);
}

const text = (value) => JSON.stringify(value ?? "").replaceAll('\\"', '"');
const toolNames = (request) => (request.tools ?? []).map((tool) => tool.function.name);
const isPlanning = ({ messages }) => text(messages).includes("Create an execution plan.");

export default async function savedSkillUse({ page, model, seeded, shot }) {
  const folder = seeded.workspace.path;
  fs.mkdirSync(path.join(folder, "skills"));
  fs.writeFileSync(path.join(folder, "skills", `${SKILL.id}.json`), JSON.stringify(SKILL));
  fs.writeFileSync(
    path.join(folder, "sales-december.csv"),
    "date,amount\n2026-12-04,100\n2026-12-18,200\n",
  );
  fs.writeFileSync(path.join(folder, "sales-january.csv"), "date,amount\n2027-01-11,50\n");

  const call = (name, args) => ({
    role: "assistant",
    content: "",
    tool_calls: [
      {
        id: `call-${model.requests.length}`,
        type: "function",
        function: { name, arguments: JSON.stringify(args) },
      },
    ],
  });
  // Calls the skill only when it is offered by ID, then writes the report, as a model would.
  let month = "december";
  model.reply = ({ messages, tools }) => {
    if (!tools.includes("write_file")) return "Sales reports";
    const asked = messages.findLastIndex(({ role }) => role === "user");
    const results = messages.slice(asked).filter(({ role }) => role === "tool").length;
    const offered = text(messages).includes(OFFER) && tools.includes("Skill");
    if (offered && results === 0) return call("Skill", { skill: SKILL.id });
    if (results === (offered ? 1 : 0))
      return call("write_file", { path: `report-${month}.md`, content: REPORTS[month] });
    return `I wrote the report for ${month}, with the total first.`;
  };

  const tasks = () => page.evaluate(() => window.electronAPI.listTasks());
  const send = async (message) => {
    const box = page.getByRole("textbox", { name: "Message", exact: true });
    await box.fill(message);
    await box.press("Enter");
  };
  const finished = (id) =>
    until(
      () =>
        page.evaluate(
          async (taskId) => (await window.electronAPI.getTask(taskId)).status === "completed",
          id,
        ),
      "the session to finish",
    );
  const start = async (message) => {
    const known = new Set((await tasks()).map((task) => task.id));
    await page.getByRole("button", { name: "New session", exact: true }).first().click();
    await send(message);
    const task = await until(
      async () => (await tasks()).find((one) => !known.has(one.id)),
      "a new session",
    );
    assert.equal(task.workspaceId, seeded.workspace.id, "The session works in the test folder");
    await finished(task.id);
    return task.id;
  };
  const report = (name) => path.join(folder, `report-${name}.md`);
  /** The request the model answered by writing this month's report. */
  const beforeWriting = (from) => {
    const since = model.requests.slice(from);
    const wrote = since.findIndex(({ messages }) =>
      messages.some(({ tool_calls: calls }) => text(calls).includes(`report-${month}.md`)),
    );
    assert(wrote > 0, "The model wrote a report");
    return since[wrote - 1];
  };

  await page.locator(`[data-task-id="${seeded.task.id}"]`).first().click();

  // The plan's only step says nothing of a skill, in words that aren't the skill's.
  model.plan = "Create report-december.md with every sale and its date and amount";
  await start(
    "Write a short report of the sales in sales-december.csv: every sale with its date and amount, and the total. Save it as report-december.md",
  );
  const planning = model.requests.find(isPlanning);
  assert(planning, "The request was planned");
  const planned = text(planning.messages);
  assert(planned.includes(OFFER), "The planner is told about the saved skill");
  assert(planned.includes("usually by the person from their own work"));
  assert(!planned.includes(RULE), "The planner gets the name and the description only");
  const step = model.requests.find((request) => toolNames(request).includes("write_file"));
  assert(toolNames(step).includes("Skill"), "The step can call the skill");
  assert(text(step.messages).includes(OFFER), "The step has the skill's ID");
  assert(text(beforeWriting(0).messages).includes(RULE), "The rules arrive before the writing");
  assert.equal(fs.readFileSync(report("december"), "utf8"), REPORTS.december);
  await page.getByText("I wrote the report for december").first().waitFor();
  await shot("1-report");

  month = "january";
  let from = model.requests.length;
  await send("Write the same short report for sales-january.csv as report-january.md");
  await page.getByText("I wrote the report for january").first().waitFor();
  assert.equal(fs.readFileSync(report("january"), "utf8"), REPORTS.january);
  const followUp = model.requests
    .slice(from)
    .find((request) => toolNames(request).includes("write_file"));
  assert(toolNames(followUp).includes("Skill"), "A follow-up can call the skill");
  assert(text(followUp.messages).includes(OFFER), "A follow-up has the skill's ID");
  const result = beforeWriting(from).messages.findLast(({ role }) => role === "tool");
  assert(text(result).includes(RULE), "The skill's result carries its rules");
  await shot("2-follow-up");

  from = model.requests.length;
  model.plan = "Answer the question.";
  model.reply = () => "It usually comes back after a restart.";
  await start("Why does the login page forget me after a refresh?");
  assert(model.requests.length > from);
  assert(!text(model.requests.slice(from)).includes(SKILL.id), "Other work hears nothing of it");
}
