/** Run from the repository root after compiling the five connectors. No vendor accounts needed. */
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const scenarios = [
  {
    name: "salesforce.update_record",
    method: "PATCH",
    path: "/sobjects/Case/500000000000042",
    args: { object: "Case", id: "500000000000042", fields: { Status: "Escalated" } },
    body: { Status: "Escalated" },
    record: (changed) => ({ Id: "500000000000042", Status: changed ? "Working" : "Escalated" }),
  },
  {
    name: "jira.update_issue",
    method: "PUT",
    path: "/issue/OPS-42",
    args: { id: "OPS-42", fields: { summary: "Done" } },
    body: { fields: { summary: "Done" } },
    record: (changed) => ({
      id: "9001",
      key: "OPS-42",
      fields: { summary: changed ? "Review" : "Done" },
    }),
  },
  {
    name: "hubspot.update_object",
    method: "PATCH",
    path: "/crm/v3/objects/contacts/42",
    args: { objectType: "contacts", id: "42", properties: { firstname: "Alex" } },
    body: { properties: { firstname: "Alex" } },
    record: (changed) => ({ id: "42", properties: { firstname: changed ? "Jordan" : "Alex" } }),
  },
  {
    name: "servicenow.update_record",
    method: "PATCH",
    path: "/table/incident/ab42",
    args: { table: "incident", sysId: "ab42", fields: { state: "3" } },
    body: { state: "3" },
    record: (changed) => ({ result: { sys_id: "ab42", state: changed ? "2" : "3" } }),
  },
  {
    name: "zendesk.update_ticket",
    method: "PUT",
    path: "/tickets/42.json",
    args: { id: "42", ticket: { status: "pending" } },
    body: { ticket: { status: "pending" } },
    record: (changed) => ({ ticket: { id: 42, status: changed ? "open" : "pending" } }),
  },
];

async function withConnector({ name, args }, url, directory, check) {
  const vendor = name.split(".")[0];
  const prefix = vendor.toUpperCase();
  const child = spawn(process.execPath, [`connectors/${vendor}-mcp/dist/index.js`], {
    env: {
      COWORK_UPDATE_LEDGER_DIR: directory,
      [prefix + "_INSTANCE_URL"]: url,
      [prefix + "_BASE_URL"]: url,
      [prefix + "_ACCESS_TOKEN"]: "synthetic",
    },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const closed = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let seq = 0;
  async function request(method, params = {}) {
    const id = ++seq;
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    const { value, done } = await lines.next();
    assert.equal(done, false, name + " exited before replying");
    const reply = JSON.parse(value);
    assert.equal(reply.id, id);
    assert.equal(reply.error, undefined);
    return reply.result;
  }
  const timeout = setTimeout(() => child.kill(), 10000);
  try {
    await request("initialize");
    child.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n",
    );
    const tool = (await request("tools/list")).tools.find((t) => t.name === name);
    assert.equal(tool._meta["cowork.preview"], true);
    assert.equal(tool._meta["cowork.requireWriteReceipt"], true);
    const call = (key, preview = false) =>
      request("tools/call", {
        name,
        arguments: args,
        _meta: { "cowork.preview": preview, "cowork.idempotencyKey": key },
      });
    await check(call, child);
  } finally {
    child.stdin.end();
    await closed;
    clearTimeout(timeout);
  }
}

async function exercise(scenario) {
  const { name, method, path, body, record } = scenario;
  const directory = mkdtempSync(join(tmpdir(), "cowork-ledger-"));
  const requests = [];
  let changed = false;
  let interrupt;
  const server = createServer(async (req, res) => {
    let data = "";
    for await (const chunk of req) data += chunk;
    requests.push({ method: req.method, url: req.url, data });
    if (!req.url.split("?")[0].endsWith(path)) return res.writeHead(404).end();
    if (req.method === method && interrupt) {
      interrupt.kill("SIGKILL");
      res.destroy();
      return;
    }
    if (req.method === method && ["salesforce.update_record", "jira.update_issue"].includes(name))
      return res.writeHead(204).end();
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(record(changed)));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const launch = (check) => withConnector(scenario, url, directory, check);
  const completed = "same-request-42",
    pending = "interrupted-43";
  try {
    await launch(async (call) => {
      assert.equal((await call(completed, true)).structuredContent.status, "preview");
      assert.deepEqual(requests, []);
      assert.deepEqual(readdirSync(directory), []);
      assert.equal((await call(completed)).structuredContent.receipt.status, "verified");
      assert.deepEqual(JSON.parse(requests[0].data), body);
    });
    changed = true;
    await launch(async (call, child) => {
      const retry = (await call(completed)).structuredContent;
      assert.equal(retry.status, "already_exists");
      assert.equal(retry.receipt.status, "contradicted");
      assert.deepEqual(
        requests.map((r) => r.method),
        [method, "GET", "GET"],
      );
      // Terminate only this test child after the server receives the second
      // intent, before an acknowledgement can reach the ledger.
      interrupt = child;
      await assert.rejects(call(pending), /exited before replying/);
      interrupt = undefined;
      assert.equal(requests.length, 4);
      assert.equal(requests[3].method, method);
    });
    await launch(async (call) => {
      const unresolved = await call(pending);
      assert.equal(unresolved.isError, true);
      assert.equal(unresolved.structuredContent.status, "unknown");
      assert.equal(requests.length, 4);
    });
    console.log(
      `PASS ${name} ${url} · preview no IO · ${method} GET · restart GET detects drift · interrupted ${method} with a new key · restart no IO`,
    );
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(directory, { recursive: true, force: true });
  }
}

for (const scenario of scenarios) await exercise(scenario);

// Exercise the actual append paths with two independent processes contending
// for the same key, followed by a cold read of the pinned evidence.
async function exerciseAppend(serviceNow) {
  const name = serviceNow ? "servicenow.update_record" : "zendesk.update_ticket";
  const comment = { body: "Synthetic internal reply", public: false };
  const fields = { comments: "Synthetic customer reply", work_notes: "Synthetic work note" };
  const args = serviceNow
    ? { table: "incident", sysId: "ab42", fields }
    : { id: "42", ticket: { comment } };
  const audit = { id: 71, ticket_id: 42, events: [{ type: "Comment", id: 12, ...comment }] };
  const ticket = { id: 42 };
  const incident = { sys_id: "ab42", sys_updated_by: "qa", sys_updated_on: "2026-01-02 12:00:00" };
  const journals = Object.entries(fields).map(([element, value], index) => ({
    sys_id: String(index + 1).repeat(32),
    name: "incident",
    element,
    element_id: incident.sys_id,
    sys_created_by: incident.sys_updated_by,
    sys_created_on: incident.sys_updated_on,
    value,
  }));
  const directory = mkdtempSync(join(tmpdir(), "cowork-journal-"));
  let writes = 0,
    headReads = 0,
    auditReads = 0,
    pinnedReads = 0;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const part of req) body += part;
    const url = new URL(req.url, "http://127.0.0.1");
    const send = (data) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(data));
    if (req.method !== "GET") {
      writes++;
      assert.equal(req.method, serviceNow ? "PATCH" : "PUT");
      assert.deepEqual(JSON.parse(body), serviceNow ? fields : { ticket: { comment } });
      return send(serviceNow ? { result: incident } : { ticket, audit });
    }
    if (url.pathname === "/api/v2/tickets/42/audits/71.json") {
      auditReads++;
      return send({ audit });
    }
    if (url.pathname === "/api/v2/tickets/42.json") return send({ ticket });
    if (url.pathname === "/api/now/table/incident/ab42") return send({ result: incident });
    if (url.pathname === "/api/now/table/sys_journal_field") {
      headReads++;
      const journal = journals.find((row) =>
        url.searchParams.get("sysparm_query").includes("^element=" + row.element + "^"),
      );
      assert.ok(journal);
      return send({ result: writes ? [journal] : [] });
    }
    const match = journals.find(
      (row) => url.pathname === "/api/now/table/sys_journal_field/" + row.sys_id,
    );
    if (match) {
      pinnedReads++;
      return send({ result: match });
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port;
  const launch = (check) => withConnector({ name, args }, url, directory, check);
  const key = "same-append-42";
  try {
    await launch(async (left) =>
      launch(async (right) => {
        const results = (await Promise.all([left(key), right(key)])).map(
          (r) => r.structuredContent,
        );
        assert.equal(results.filter((r) => r.status === "created").length, 1);
        for (const row of results) {
          if (row.status !== "unknown") assert.equal(row.receipt.status, "verified");
        }
      }),
    );
    assert.equal(writes, 1);
    const initial = serviceNow ? pinnedReads : auditReads;
    assert.ok(initial > 0);
    await launch(async (call) => {
      const retry = (await call(key)).structuredContent;
      assert.equal(retry.status, "already_exists");
      assert.equal(retry.receipt.status, "verified");
    });
    assert.equal(writes, 1);
    if (serviceNow) {
      assert.equal(headReads, 4);
      assert.equal(pinnedReads, initial + 2);
    } else assert.equal(auditReads, initial + 1);
    console.log(
      `PASS ${name} ${url} · two processes, one write · verified ${serviceNow ? "comments and work_notes by journal ID" : "private comment by audit ID"} after cold restart`,
    );
  } finally {
    server.close();
    server.closeAllConnections();
    rmSync(directory, { recursive: true, force: true });
  }
}
await exerciseAppend(true);
await exerciseAppend(false);
