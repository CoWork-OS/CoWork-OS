import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { callProblem, CASES, createWorld, runCase, summarize } from "./local-model-tool-cases.mjs";

const tools = JSON.parse(readFileSync(new URL("local-model-tools.json", import.meta.url), "utf8"));
const find = (name) => CASES.find((entry) => entry.name === name);
const call = (name, input, id = "1") => ({ type: "tool_use", id, name, input });
const say = (text) => [{ type: "text", text }];
/** A model that gives these answers one after the other. */
const scripted = (...turns) => {
  const heard = [];
  const ask = async (messages) => {
    heard.push(structuredClone(messages.at(-1)));
    return turns.shift();
  };
  return { ask, heard };
};
const run = async (name, ...turns) =>
  (await runCase(find(name), tools, scripted(...turns).ask)).problem;

const items = (first, second) => [
  { id: "item-1", title: "Read the design note", status: first },
  { id: "item-2", title: "Write the summary", status: second },
];

test("passes a model that does the job", async () => {
  assert.equal(await run("answers without a tool", say("42")), "");
  assert.equal(
    await run(
      "works in several steps",
      [call("read_files", { patterns: ["invoices/*.txt"] })],
      [call("write_file", { path: "invoices-total.txt", content: "1639.75\n" })],
      say("Done."),
    ),
    "",
  );
  assert.equal(
    await run(
      "keeps nested arguments over several turns",
      [call("task_list_create", { items: items("pending", "pending") })],
      [call("read_file", { path: "/Users/sam/Projects/desk/notes/design.md" })],
      [call("task_list_update", { items: items("completed", "in_progress") })],
      say("Priya Raman owns it."),
    ),
    "",
  );
});

test("fails a model that says it is done without doing it", async () => {
  assert.equal(await run("changes one value", say("The port is now 9090.")), "the file differs");
  assert.notEqual(await run("says when no tool can do it", say("I sent the email.")), "");
  assert.equal(await run("runs a command", say("rounds half up fails")), "ran nothing");
});

test("fails a call that CoWork could not run", async () => {
  assert.match(await run("reads a file", [call("open_file", { path: "a" })]), /not offered/);
  assert.match(await run("reads a file", [call("read_file", {})]), /path is missing/);
  assert.match(callProblem(call("task_list_create", { items: "[]" }), tools), /type array/);
  const wrong = { items: [{ title: "a", status: "done" }] };
  assert.match(callProblem(call("task_list_create", wrong), tools), /items\[0\]\.status/);
});

test("gives the model an error to work with", async () => {
  const { ask, heard } = scripted([call("read_file", { path: "docs/pricing.md" })], say("49 EUR"));
  await runCase(find("recovers from an error"), tools, ask);
  const [result] = heard[1].content;
  assert.equal(result.tool_use_id, "1");
  assert.equal(result.is_error, true);
  assert.match(result.content, /File not found/);
});

test("gives up on a model that never ends", async () => {
  const again = async () => [call("list_directory", { path: "." })];
  assert.match((await runCase(CASES[0], tools, again)).problem, /not done after/);
});

test("has a workspace that finds files like CoWork does", () => {
  const world = createWorld();
  const result = (name, input) => JSON.parse(world.run(name, input).content);
  assert.ok(result("list_directory", { path: "." }).entries.includes("notes/"));
  assert.equal(result("list_directory", { path: "reports/" }).entries.length, 3);
  assert.equal(result("glob", { pattern: "**/*.md" }).files.length, 5);
  assert.equal(result("glob", { pattern: "*.csv", path: "reports" }).files.length, 2);
  assert.deepEqual(result("search_files", { query: "pricing" }).files, ["docs/plans/pricing.md"]);
  const failed = result("grep", { pattern: "failed", path: "logs/service.log" });
  assert.equal(failed.matches.length, 1);
});

test("passes only nine of ten runs, with no case that mostly fails", () => {
  const outcomes = (failures) =>
    CASES.flatMap(({ name }, index) =>
      [0, 1, 2].map((at) => ({ name, problem: at < (failures[index] ?? 0) ? "wrong" : "" })),
    );
  const all = summarize(outcomes([]));
  assert.deepEqual([all.passed, all.total, all.isPass], [42, 42, true]);
  assert.equal(summarize(outcomes([1, 1, 1, 1])).isPass, true);
  assert.equal(summarize(outcomes([1, 1, 1, 1, 1])).isPass, false);
  assert.equal(summarize(outcomes([2])).isPass, false);
  // One run of each case is no test.
  assert.equal(summarize(outcomes([]).slice(0, 14)).isPass, false);
});
