import test from "node:test";
import assert from "node:assert/strict";
import { makePacket, reviewerForm, summarize, tasks } from "./finished-work-review.mjs";

test("covers every format once per group with balanced, hidden pair assignments", () => {
  const { key, review } = makePacket();
  assert.equal(new Set(tasks.map((task) => task.id)).size, 20);
  assert.equal(tasks.length, 20);
  assert.deepEqual(Object.keys(review), ["run", "cases"]);
  assert.notEqual(makePacket().key.run, key.run);
  const formats = tasks
    .filter((task) => task.group === "reference")
    .map((task) => task.id)
    .sort();
  assert.equal(formats.length, 8);
  for (const [group, size] of [
    ["reference", 8],
    ["variation", 8],
    ["combined", 4],
  ]) {
    const rows = tasks.filter((task) => task.group === group);
    assert.equal(rows.length, size);
    assert.deepEqual(rows.flatMap((task) => task.formats).sort(), formats);
    assert.equal(rows.filter(({ id }) => key.cases[id].candidate === "A").length, size / 2);
    for (const { id, assignment, check } of rows) {
      assert.ok(assignment && check);
      const empty = { acceptedFirstTry: null, correctionMinutes: null };
      assert.deepEqual(review.cases[id], {
        assignment,
        check,
        A: empty,
        B: empty,
        preferred: null,
        reason: "",
      });
    }
  }
});

test("decodes both display orders and keeps missing measurements distinct from zero", () => {
  const { key, review } = makePacket();
  const ids = tasks.filter((task) => task.group === "variation").map((task) => task.id);
  const chosen = ["A", "B"].map((side) => ids.find((id) => key.cases[id].candidate === side));
  for (const [i, id] of chosen.entries()) {
    const pair = key.cases[id];
    const candidate = pair.candidate;
    const baseline = candidate === "A" ? "B" : "A";
    pair[baseline] = { seconds: 21 + i * 2, costUSD: i ? 3 : 1 };
    pair[candidate] = { seconds: 10 + i, costUSD: i ? null : 0 };
    Object.assign(review.cases[id], {
      [candidate]: { acceptedFirstTry: true, correctionMinutes: 0 },
      [baseline]: { acceptedFirstTry: false, correctionMinutes: 3 + i },
      preferred: candidate,
      reason: "The totals agree with the source.",
    });
  }
  const summary = summarize(key, review);
  assert.equal(summary.variation.reviewed, 2);
  assert.equal(summary.variation.preferred.candidate, 2);
  assert.deepEqual(summary.variation.acceptedFirstTry, { baseline: 0, candidate: 2 });
  assert.deepEqual(summary.variation.medians, {
    seconds: { pairs: 2, baseline: 22, candidate: 10.5 },
    correctionMinutes: { pairs: 2, baseline: 3.5, candidate: 0 },
    costUSD: { pairs: 1, baseline: 1, candidate: 0 },
  });
  assert.equal(summary.reference.reviewed, 0);
  assert.equal(summary.combined.medians.costUSD.candidate, null);
});

test("rejects mixed runs, changed briefs, incomplete judgments and invalid measurements", () => {
  const { key, review } = makePacket();
  assert.throws(() => summarize(key, makePacket().review), /different runs/);
  const row = review.cases.presentation;
  row.preferred = "neither";
  assert.throws(() => summarize(key, review), /both acceptance decisions/);
  row.reason = "Both decks exceed the budget.";
  row.A.acceptedFirstTry = row.B.acceptedFirstTry = false;
  assert.equal(summarize(key, review).reference.preferred.neither, 1);
  row.A.correctionMinutes = -1;
  assert.throws(() => summarize(key, review), /Invalid correctionMinutes/);
  row.A.correctionMinutes = null;
  row.assignment += " changed";
  assert.throws(() => summarize(key, review), /criteria changed/);
});

test("exports an offline, blind form with inert brief text and no model or timing fields", async () => {
  const { review } = makePacket();
  review.cases.research.assignment += "</script><h1>Test</h1>";
  const html = await reviewerForm(review);
  assert.doesNotMatch(html, /<h1>Test|__BLIND_SHEET__|candidate|baseline:|costUSD|private\.json/);
  const json = html.match(/<script type="application\/json" id="packet">([\s\S]*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(json), review);
});
