import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { answer, readOptions, startModel } from "./drive-desktop.mjs";

test("reads the steps file and options, and explains a wrong one", () => {
  const options = readOptions(["steps.mjs", "--shots=out", "--mode=dark", "--size=800x600"]);
  assert.equal(options.steps, path.resolve("steps.mjs"));
  assert.equal(options.shots, path.resolve("out"));
  assert.equal(options.mode, "dark");
  assert.equal(options.theme, "warm");
  assert.equal(options.sessions, 1);
  assert.equal(readOptions(["steps.mjs", "--sessions=0"]).sessions, 0);
  assert.deepEqual(options.size, { width: 800, height: 600 });
  assert.equal(readOptions(["steps.mjs"]).shots, null);
  assert.equal(options.notifications, false);
  assert.equal(readOptions(["steps.mjs", "--notifications"]).notifications, true);

  assert.throws(() => readOptions([]), /Give one steps file/);
  assert.throws(() => readOptions(["steps.mjs", "--theme=blue"]), /warm or calm/);
  assert.throws(() => readOptions(["steps.mjs", "--mode=blue"]), /light or dark/);
  assert.throws(() => readOptions(["steps.mjs", "--sessions=many"]), /is a number/);
  assert.throws(() => readOptions(["steps.mjs", "--size=big"]), /looks like/);
});

test("answers a planning request and scripts every other reply", () => {
  const planning = { messages: [{ role: "user", content: "Create an execution plan." }] };
  const plan = JSON.parse(answer(planning, () => assert.fail("not a scripted reply")).content);
  assert.equal(plan.steps.length, 1);
  const named = JSON.parse(answer(planning, () => "", "Edit a.js").content);
  assert.equal(named.steps[0].description, "Edit a.js");
  const { steps } = JSON.parse(answer(planning, () => "", ["Read", "Write"]).content);
  assert.deepEqual(
    steps.map(({ id, description }) => [id, description]),
    [
      ["1", "Read"],
      ["2", "Write"],
    ],
  );

  const work = {
    messages: [{ role: "user", content: "Hello" }],
    tools: [{ function: { name: "read_file" } }],
  };
  assert.deepEqual(
    answer(work, ({ tools }) => `Offered ${tools.join()}`),
    { role: "assistant", content: "Offered read_file" },
  );
  const call = { role: "assistant", content: null, tool_calls: [] };
  assert.equal(
    answer(work, () => call),
    call,
  );
});

test("serves the scripted model on loopback and records requests", async () => {
  const model = await startModel();
  try {
    assert.match(model.baseUrl, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    model.reply = () => "Hi there";
    const response = await fetch(`${model.baseUrl}/chat/completions`, {
      method: "POST",
      body: JSON.stringify({ messages: [{ role: "user", content: "Hello" }] }),
    });
    const { choices } = await response.json();
    assert.equal(choices[0].message.content, "Hi there");
    assert.equal(choices[0].finish_reason, "stop");
    assert.equal(model.requests.length, 1);

    model.reply = () => {
      throw new Error("steps file mistake");
    };
    const failed = await fetch(`${model.baseUrl}/chat/completions`, { method: "POST", body: "{}" });
    assert.equal(failed.status, 500);
  } finally {
    await model.close();
  }
});
