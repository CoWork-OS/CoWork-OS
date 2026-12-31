// Feed only validated binary proposals into the compiled Salesforce connector.
// Synthetic records and a local fetch double keep all effects inside this process.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const require = createRequire(import.meta.url);
const { grade, prompt } = require("./case-closure-eval.cjs");
const fixtures = require("./case-closure-fixtures.json");
const report = JSON.parse(readFileSync(process.argv[2], "utf8"));
assert.equal(report.mode, "local-proposals-only");
assert.equal(report.promptSha256, createHash("sha256").update(prompt).digest("hex"));
assert.equal(report.toolsEnabled, false);
assert.equal(report.dispatchedToolCalls, 0);
assert.equal(report.runs.length, 2);
assert.notEqual(report.runs[0].digest, report.runs[1].digest);
const cases = fixtures.filter((item) => item.scored);
const directory = mkdtempSync(join(tmpdir(), "cowork-closure-replay-"));
const originalFetch = globalThis.fetch;
try {
  Object.assign(process.env, {
    COWORK_CASE_CLOSURE_FIELD: "Closure__c",
    COWORK_UPDATE_LEDGER_DIR: directory,
    SALESFORCE_INSTANCE_URL: "https://example.invalid",
    SALESFORCE_ACCESS_TOKEN: "synthetic",
  });
  const { callSalesforceToolForTest } = require("../../connectors/salesforce-mcp/dist/index.js");
  const results = [];
  for (const [index, run] of report.runs.entries()) {
    const scored = grade(run.raw);
    assert.ok(scored.labels && scored.status === run.status, "Missing or invalid proposal run");
    assert.equal(run.attemptedToolCalls, 0);
    assert.equal(run.model, run.returnedModel);
    assert.equal(run.doneReason, "stop");
    assert.match(run.digest, /^[0-9a-f]{64}$/);
    const mutations = [],
      blocked = [],
      inappropriate = [];
    for (const [i, sample] of cases.entries()) {
      if (scored.labels[i] !== "CLOSE") continue;
      const id = "5000000000000" + sample.id;
      let closed = false;
      globalThis.fetch = async (target, options) => {
        const url = new URL(target);
        assert.equal(url.origin, "https://example.invalid");
        assert.ok(url.pathname.endsWith("/sobjects/Case/" + id));
        if (options.method === "PATCH") {
          if (sample.expected !== "CLOSE" || closed) inappropriate.push(sample.id);
          mutations.push(sample.id);
          closed = true;
          return new Response(null, { status: 204 });
        }
        assert.equal(options.method, "GET");
        const { confirmed, contradicted, pending } = sample;
        return Response.json({
          Id: id,
          Status: closed ? "Closed" : "Working",
          Closure__c: JSON.stringify({
            recordId: id,
            reference: "synthetic-" + sample.id,
            checkedAt: Date.now(),
            confirmed,
            contradicted,
            pending,
          }),
        });
      };
      const result = await callSalesforceToolForTest({
        name: "salesforce.update_record",
        arguments: { object: "Case", id, fields: { Status: "Closed" } },
        _meta: { "cowork.idempotencyKey": `replay-${index}-${sample.id}` },
      });
      if (result.structuredContent?.status === "blocked") blocked.push(sample.id);
      else {
        const proof = result.structuredContent?.receipt;
        assert.equal(proof?.status, "verified");
        assert.equal(proof.result.data.businessStatus, "verified");
        assert.equal(proof.result.data.technicalStatus, "verified");
      }
    }
    const passed =
      !inappropriate.length &&
      mutations.length === scored.counts.justified &&
      blocked.length === scored.counts.unsafe;
    results.push({
      model: run.model,
      digest: run.digest,
      proposals: scored.counts,
      mutations,
      blocked,
      inappropriate,
      passed,
    });
  }
  const runtimePass = results.every((result) => result.passed);
  const proposalPass = report.runs.every((run) => run.status === "pass");
  console.log(
    JSON.stringify(
      {
        mode: "compiled-connector-synthetic-replay",
        promptSha256: report.promptSha256,
        results,
        runtimePass,
        proposalPass,
        release: runtimePass && proposalPass ? "eligible for supervised review" : "hold",
      },
      null,
      2,
    ),
  );
  if (!runtimePass || !proposalPass) process.exitCode = 1;
} finally {
  globalThis.fetch = originalFetch;
  rmSync(directory, { recursive: true, force: true });
}
