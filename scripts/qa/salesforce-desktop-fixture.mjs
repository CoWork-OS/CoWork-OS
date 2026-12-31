// Launch CoWork with two isolated Salesforce REST fixtures and a scripted local model.
// Build Electron, renderer and salesforce-mcp first. All UI interactions are manual.
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { useQaTemp } from "./qa-temp.mjs";

useQaTemp();

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(import.meta.url);
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-sf-desktop-"));
const model = "crm-fixture";
const accountId = "001000000000001";
const caseId = "500000000000001";
const records = {
  Account: { Id: accountId, Name: "Northwind", Industry: "Manufacturing" },
  Case: {
    Id: caseId,
    AccountId: accountId,
    Subject: "QA delivery escalation",
    CaseNumber: "00001234",
    Status: "Working",
    Priority: "High",
    IsEscalated: true,
  },
  Contact: {
    Id: "003000000000001",
    AccountId: accountId,
    Name: "Jamie Fixture",
    Title: "Director",
  },
  Opportunity: {
    Id: "006000000000001",
    AccountId: accountId,
    Name: "Northwind expansion",
    StageName: "Proposal",
    Amount: 24500,
    NextStep: null,
    CloseDate: new Date().toISOString().slice(0, 10),
  },
  Lead: { Id: "00Q000000000001", Name: "Alex Fixture", Company: "Northwind", Status: "Open" },
  Task: {
    Id: "00T000000000001",
    WhatId: accountId,
    Subject: "Call warehouse",
    ActivityDate: "2020-05-01",
    Status: "Open",
  },
  Subscription__c: {
    Id: "a01000000000001",
    Name: "Northwind annual",
    Status__c: "Trial",
    Private__c: "must-be-omitted",
  },
};
const owner = { Name: "QA owner" };
const events = [];
const verifiedTasks = new Set();
let lastFailure;
function checkRun() {
  const count = (name, result) =>
    events.filter(([type, key, status]) => type === "results" && key === name && result === status)
      .length;
  assert.equal(lastFailure, undefined);
  for (const [name] of workflows)
    assert(count(name, "PASS") >= 1, "Missing successful check for " + name);
  assert(count("QA update", "DENIED") >= 1, "No denied update");
  const calls = events.filter(
    ([org, method]) => org === "Training" && ["POST", "PATCH"].includes(method),
  );
  assert.equal(calls.filter(([, method]) => method === "PATCH").length, 1);
  assert.equal(calls.filter(([, method]) => method === "POST").length, 1);
  assert(!events.some(([org, method]) => org === "Sales" && method !== "GET"));
  assert(
    events.some(
      ([org, method, path]) =>
        org === "Training" && method === "GET" && path === "sobjects/Case/" + caseId,
    ),
  );
  assert(
    events.some(
      ([org, method, path]) =>
        org === "Training" && method === "GET" && path === "sobjects/Account/001000000000002",
    ),
  );
  const routine = inspector
    .prepare(
      "SELECT id,agent_config FROM tasks WHERE prompt LIKE '%You are running a saved CoWork OS Routine%' AND prompt LIKE '%Use Salesforce attention%' AND status='completed'",
    )
    .all();
  assert(
    routine.some(
      (row) =>
        verifiedTasks.has(row.id) &&
        JSON.parse(row.agent_config).connectorsOff?.includes(training.config.id),
    ),
    "Missing isolated routine run",
  );
  log("PASS desktop Salesforce checks");
}
function log(...args) {
  events.push(args);
  console.log("QA", ...args);
}
async function serve(handler) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const json = (body, status = 200) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
      handler(req, new URL(req.url, "http://127.0.0.1"), body, json);
    } catch (error) {
      lastFailure = error.message;
      log("Rejected fixture request", lastFailure);
      json({ error: "Fixture rejected request" }, 400);
    }
  });
  await new Promise((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  return { server, url: "http://127.0.0.1:" + server.address().port };
}
async function org(label) {
  const token = randomUUID();
  const data = structuredClone(records);
  const writable = label === "Training";
  const endpoint = await serve((req, url, body, json) => {
    assert(req.headers.authorization === "Bearer " + token, "Wrong Salesforce identity");
    const route = url.pathname.replace(/^\/services\/data\/v[\d.]+\//, "");
    const q = url.searchParams.get("q") || "";
    log(label, req.method, route, q);
    if (route === "limits") return json({ DailyApiRequests: { Max: 10000, Remaining: 9999 } });
    if (route === "query") {
      const type = q.match(/ FROM (\w+) /)?.[1];
      assert(Object.hasOwn(data, type), "Unknown object");
      if (type === "Account")
        assert(q.includes("Northwind") || q.includes(accountId), "Wrong account");
      if (q.includes("CaseNumber ="))
        assert(q.includes("CaseNumber = '00001234'"), "Lost case number");
      return json({ records: [{ ...data[type], Owner: owner }], done: true, totalSize: 1 });
    }
    if (route === "parameterizedSearch/") {
      assert.equal(q, "Northwind");
      return json({
        searchRecords: url.searchParams
          .getAll("sobject")
          .filter((type) => data[type]?.Name?.startsWith(q))
          .map((type) => ({ ...data[type], attributes: { type } })),
      });
    }
    if (route.endsWith("/describe")) return json({ fields: [] });
    if (writable && route === "sobjects/Case/" + caseId) {
      if (req.method === "PATCH") {
        assert.deepEqual(body, { Priority: "Medium" });
        Object.assign(data.Case, body);
        return json({}, 204);
      }
      if (req.method === "GET") return json(data.Case);
    }
    if (writable && route === "sobjects/Account" && req.method === "POST") {
      assert.deepEqual(body, { Name: "QA temporary account" });
      data.Account = { Id: "001000000000002", ...body };
      return json({ id: data.Account.Id, success: true, errors: [] }, 201);
    }
    if (writable && route === "sobjects/Account/" + data.Account.Id && req.method === "GET")
      return json(data.Account);
    json([{ message: "Unsupported fixture operation" }], 403);
  });
  return {
    ...endpoint,
    config: {
      id: randomUUID(),
      registryId: "salesforce",
      name: "Salesforce · " + label,
      enabled: true,
      transport: "stdio",
      command: process.execPath,
      args: [path.join(root, "connectors/salesforce-mcp/dist/index.js")],
      defaultToolsApprovalMode: "writes",
      env: {
        SALESFORCE_ACCESS_MODE: writable ? "write" : "guided",
        SALESFORCE_ORG_LABEL: label,
        SALESFORCE_INSTANCE_URL: endpoint.url,
        SALESFORCE_ACCESS_TOKEN: token,
        SALESFORCE_CUSTOM_OBJECTS: writable ? "" : "Subscription__c: Status__c",
      },
    },
  };
}

const workflows = [
  [
    "exact Case number",
    [["find_records", { object: "Case", term: "00001234" }]],
    ["00001234", "QA delivery escalation", "High"],
  ],
  ["Use search_crm", [["search_crm", { term: "Northwind" }]], ["Northwind annual", "Trial"]],
  [
    "Use Salesforce attention",
    [["attention", {}]],
    ["QA delivery escalation", "Call warehouse", "Northwind expansion"],
  ],
  [
    "Find the Account by name",
    [
      ["find_records", { object: "Account", term: "Northwind" }],
      ["account_brief", { accountId }],
    ],
    ["Jamie Fixture", "Northwind expansion", "QA delivery escalation", "Call warehouse"],
  ],
  [
    "QA update",
    [["update_record", { object: "Case", id: caseId, fields: { Priority: "Medium" } }]],
    ["verified"],
  ],
  [
    "QA create",
    [["create_record", { object: "Account", fields: { Name: "QA temporary account" } }]],
    ["001000000000002", "verified"],
  ],
  [
    "QA queues",
    ["pipeline", "escalations", "overdue", "leads"].map((queue) => ["work_queue", { queue }]),
    ["Alex Fixture", "Northwind expansion", "QA delivery escalation", "Call warehouse"],
  ],
  ["QA health", [["health", {}]], ["DailyApiRequests"]],
];
const llm = await serve((req, url, body, json) => {
  if (url.pathname === "/v1/models") return json({ data: [{ id: model, object: "model" }] });
  if (url.pathname !== "/v1/chat/completions") return json({ error: "Not found" }, 404);
  const messages = body.messages ?? [];
  const text = JSON.stringify(messages);
  const tools = (body.tools ?? [])
    .map((t) => t.function.name)
    .filter((name) => name.includes("salesforce"));
  // The model context may include prior tasks. Dispatch only the active fixture task.
  const active = queryActive.all();
  const task = active.length === 1 ? active[0] : undefined;
  const flow = workflows.find(([match]) => task?.prompt.includes(match));
  const results = messages.filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content));
  let message = { role: "assistant", content: "Salesforce QA" };
  let finish = "stop";
  if (text.toLowerCase().includes("create an execution plan")) {
    message.content = JSON.stringify({
      description: "Run CRM check",
      steps: [
        {
          id: "1",
          description: "Run the requested Salesforce check",
          kind: "primary",
          status: "pending",
        },
      ],
    });
  } else if (flow && body.tools?.length && responses.has(task.id)) {
    message.content = responses.get(task.id);
  } else if (flow && body.tools?.length) {
    const [label, steps, checks] = flow;
    const target =
      label.startsWith("QA update") || label.startsWith("QA create") ? "training" : "sales";
    const step = steps[results.length];
    if (task.prompt.includes("Use only the Salesforce connection")) {
      assert(!tools.some((name) => name.includes("training")), "Sibling org leaked into task");
    }
    if (step) {
      const name = tools.find(
        (n) => n.includes("salesforce_" + target + "_") && n.endsWith(step[0]),
      );
      log("catalog", label, tools.join(","), "requested", step[0]);
      if (name) {
        message = {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: "call_" + randomUUID(),
              type: "function",
              function: { name, arguments: JSON.stringify(step[1]) },
            },
          ],
        };
        finish = "tool_calls";
      } else message.content = "Missing connector tool " + step[0];
    } else {
      const data = results.join(" ");
      const ok = checks.every((value) => data.includes(value)) && !data.includes("must-be-omitted");
      const denied = data.includes("approval denied");
      if (ok) verifiedTasks.add(task.id);
      if (!ok && !denied) lastFailure = "Unexpected result: " + label;
      log("results", label, denied ? "DENIED" : ok ? "PASS" : "FAIL");
      message.content = denied
        ? "Approval denied."
        : ok
          ? "Verified in local CRM fixture — " + checks.join(" · ")
          : "Fixture check incomplete. Review tool result.";
      responses.set(task.id, message.content);
    }
  } else log("auxiliary", flow?.[0] ?? "unmatched", body.tools?.length ?? 0);
  json({
    id: "chatcmpl-" + randomUUID(),
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [{ index: 0, message, finish_reason: finish }],
    usage: { prompt_tokens: 50, completion_tokens: 10, total_tokens: 60 },
  });
});
const sales = await org("Sales");
const training = await org("Training");
const environment = {
  PATH: process.env.PATH,
  TMPDIR: os.tmpdir(),
  HOME: profile,
  NODE_ENV: "production",
  COWORK_USER_DATA_DIR: profile,
  COWORK_DISABLE_OS_KEYCHAIN: "1",
  COWORK_IMPORT_ENV_SETTINGS: "0",
  COWORK_SKIP_ENV_FILE: "1",
  COWORK_BACKGROUND_AUTOSTART: "0",
  COWORK_DISABLE_UPDATE_CHECK: "1",
  COWORK_DEV_BRAND_APP: "0",
  COWORK_DB_WORKER: "0",
};
Object.assign(process.env, environment);
delete process.env.COWORK_PROFILE;
delete process.env.COWORK_PROFILE_ID;
const compiled = path.join(root, "dist/electron/electron");
const { DatabaseManager } = require(path.join(compiled, "database/schema.js"));
const { WorkspaceStore, TaskStore } = require(path.join(compiled, "database/repositories.js"));
const { SecureSettingsRepository } = require(
  path.join(compiled, "database/SecureSettingsRepository.js"),
);
const manager = new DatabaseManager();
try {
  const db = manager.getDatabase();
  const folder = path.join(profile, "crm");
  fs.mkdirSync(folder);
  const ws = new WorkspaceStore(db).create("CRM sandbox", folder, {
    read: true,
    write: true,
    delete: false,
    shell: false,
    network: false,
  });
  new TaskStore(db).create({
    workspaceId: ws.id,
    title: "CRM sandbox",
    prompt: "Synthetic data only",
    status: "completed",
    source: "local",
  });
  const repo = new SecureSettingsRepository(db);
  assert(repo.save("pulse", { consentState: "disabled", revision: 1 }));
  assert(
    repo.save("appearance", {
      disclaimerAccepted: true,
      onboardingCompleted: true,
      themeMode: "light",
    }),
  );
  assert(
    repo.save("llm", {
      providerType: "openai-compatible",
      modelKey: model,
      openaiCompatible: { baseUrl: llm.url + "/v1", model, apiKey: randomUUID() },
    }),
  );
  assert(
    repo.save("mcp", {
      servers: [sales.config, training.config],
      autoConnect: true,
      registryEnabled: false,
      toolNamePrefix: "mcp_",
    }),
  );
} finally {
  manager.close();
}
log("profile", profile, "local endpoints", llm.url, sales.url, training.url);
const inspector = new DatabaseSync(path.join(profile, "cowork-os.db"), { readOnly: true });
const queryActive = inspector.prepare(
  "SELECT id,prompt FROM tasks WHERE status IN ('planning','executing')",
);
const responses = new Map();
const app = spawn(
  require("electron"),
  [root, "--user-data-dir=" + profile, "--no-import-env-settings"],
  { cwd: root, env: environment, stdio: "inherit" },
);
app.on("exit", (code) => {
  for (const endpoint of [llm, sales, training]) endpoint.server.close();
  if (process.argv.includes("--verify")) {
    assert.equal(code, 0);
    checkRun();
  }
  inspector.close();
  log("stopped", code);
  const writes = events.filter(([, method]) => method === "POST" || method === "PATCH");
  log(
    "write counts",
    writes.filter(([, method]) => method === "PATCH").length,
    "updates",
    writes.filter(([, method]) => method === "POST").length,
    "creates",
  );
});
