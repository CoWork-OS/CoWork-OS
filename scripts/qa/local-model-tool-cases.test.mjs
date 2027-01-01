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

const shell = (command, cwd) =>
  JSON.parse(createWorld().run("run_command", { command, cwd }).content);
const HOME = "/Users/sam/Projects/desk";

test("has the test and the code that npm test speaks of", () => {
  const { exitCode, stdout } = shell("npm test");
  assert.equal(exitCode, 1);
  const world = createWorld();
  const names = [...stdout.matchAll(/ok \d - (.+)/g)].map(([, name]) => name);
  assert.equal(names.length, 3);
  for (const name of names) assert.ok(world.file("test/orders.test.js").includes(`"${name}"`));
  assert.match(world.file("test/orders.test.js"), /roundToCents\(2\.345\), 2\.35/);
  assert.match(world.file("src/orders.js"), /return Math\.floor\(value \* 100\) \/ 100/);
  assert.equal(Math.floor(2.345 * 100) / 100, 2.34);
});

test("answers commands that only look", () => {
  assert.equal(shell("pwd").stdout, `${HOME}\n`);
  assert.equal(shell("pwd", `${HOME}/src`).stdout, `${HOME}/src\n`);
  assert.equal(shell("echo hello").stdout, "hello\n");
  assert.match(shell("node --version").stdout, /^v\d+/);
  assert.equal(shell("ls reports").stdout, "q1.csv\nq2.csv\nsummary.md\n");
  assert.match(
    shell(`ls -la ${HOME}`).stdout,
    /^drwx.* \.\n[^]*-rw.* package\.json\n[^]*drwx.* src\n/,
  );
  assert.match(shell("ls -R .").stdout, /\.\/docs\/plans:\npricing\.md\n/);
  assert.equal(
    shell("cat notes/design.md").stdout,
    "# Design\n\nOwner: Priya Raman\nStatus: in review\n",
  );
  assert.equal(shell("cd notes && cat design.md | head -1").stdout, "# Design\n");
  assert.equal(shell("cat reports/*.csv | tail -n 1").stdout, "Jun,150\n");
  assert.equal(shell("ls nowhere 2>/dev/null || find src -type f").stdout, "src/orders.js\n");
  const scripts = `find ${HOME} -type f -not -path '*/node_modules/*' \\( -name "*.js" -o -name "*.mjs" \\) | head -50`;
  assert.equal(shell(scripts).stdout, `${HOME}/src/orders.js\n${HOME}/test/orders.test.js\n`);
  assert.equal(
    shell("find . -path ./node_modules -prune -o -name '*.csv' -print").stdout,
    "./reports/q1.csv\n./reports/q2.csv\n",
  );
  assert.match(
    shell("cd /Users/sam/Projects/desk && node --test 2>&1 | head -2").stdout,
    /half up\n$/,
  );
  assert.match(shell("cat nowhere.txt").stderr, /No such file/);
});

test("runs no other command, and changes nothing with one", () => {
  for (const command of [
    'node -e "console.log(1)"',
    "rm package.json",
    "echo 9090 > config/app.json",
    "sed -i s/8080/9090/ config/app.json",
    "echo $(cat package.json)",
    "find . -delete",
    "git status",
  ]) {
    const world = createWorld();
    const before = shell("find . -type f").stdout;
    const result = JSON.parse(world.run("run_command", { command }).content);
    assert.equal(result.exitCode, 127, command);
    assert.equal(
      JSON.parse(world.run("run_command", { command: "find . -type f" }).content).stdout,
      before,
    );
    assert.match(world.file("config/app.json"), /8080/);
  }
});

test("still fails a model that never names the failing test, or uses another folder", async () => {
  const again = async () => [call("run_command", { command: "npm test" })];
  assert.match((await runCase(find("runs a command"), tools, again)).problem, /not done after 16/);
  const looked = [call("run_command", { command: "npm test" })];
  assert.equal(await run("runs a command", looked, say("One test fails.")), "wrong test");
  const write = (path) => [call("write_file", { path, content: "req-7f3a9c21-d04e" })];
  const name = "finds a detail in a long result";
  assert.equal(await run(name, write("logs/failed.txt"), say("Done.")), "wrong id or no file");
  assert.equal(await run(name, write("failed.txt"), say("Done.")), "");
  const sum = [call("write_file", { path: "invoices/invoices-total.txt", content: "1639.75" })];
  assert.equal(await run("works in several steps", sum, say("Done.")), "wrong sum or no file");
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
