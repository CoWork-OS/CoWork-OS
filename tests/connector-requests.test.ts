import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { afterEach, describe, expect, it } from "vitest";

interface Sent {
  method: string;
  url: string;
  body?: unknown;
}

let folder: string | undefined;

afterEach(() => {
  if (folder) fs.rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

/** Runs the real connector and returns what it sent and answered. Nothing reaches the network. */
function run(
  connector: string,
  calls: Array<[tool: string, args: Record<string, unknown>]>,
  options: { env?: Record<string, string>; args?: string[]; reply?: unknown } = {},
) {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), "cowork-connector-"));
  const source = fs.readFileSync(`connectors/${connector}-mcp/src/index.ts`, "utf8");
  const server = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const fetch = `globalThis.fetch = async (url, init = {}) => {
    const sent = { method: init.method ?? "GET", url: String(url), body: init.body && JSON.parse(init.body) };
    require("node:fs").appendFileSync(__dirname + "/sent", JSON.stringify(sent) + "\\n");
    return Response.json(${JSON.stringify(options.reply ?? {})});
  };\n`;
  const file = path.join(folder, "server.cjs");
  fs.writeFileSync(file, fetch + server);
  fs.writeFileSync(path.join(folder, "sent"), "");

  const messages = [
    { method: "notifications/initialized" },
    ...calls.map(([name, args], id) => ({
      id: id + 1,
      method: "tools/call",
      params: { name, arguments: args },
    })),
  ];
  const { stdout } = spawnSync(
    process.execPath,
    // Leave time for the answers: the connector exits as soon as its input ends.
    ["-e", FEED, file, ...(options.args ?? [])],
    {
      input: messages.map((message) => JSON.stringify({ jsonrpc: "2.0", ...message })).join("\n"),
      env: { PATH: process.env.PATH, HOME: folder, COWORK_USER_DATA_DIR: folder, ...options.env },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  const lines = (text: string) => text.split("\n").filter(Boolean);
  return {
    sent: lines(fs.readFileSync(path.join(folder, "sent"), "utf8"))
      .map((line) => JSON.parse(line) as Sent)
      .sort((a, b) => (a.url < b.url ? -1 : 1)),
    answers: lines(stdout).map((line) => JSON.parse(line).result),
  };
}

/** Starts the connector, passes the messages on and stops it once each request has an answer. */
const FEED = `
  const [file, ...args] = process.argv.slice(1);
  const input = require("node:fs").readFileSync(0, "utf8");
  const child = require("node:child_process").spawn(process.execPath, [file, ...args], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  let output = "";
  child.stdout.on("data", (data) => {
    output += data;
    if (output.split("\\n").length > input.split("\\n").length - 1) child.kill();
  });
  child.on("close", () => process.stdout.write(output));
  child.stdin.write(input + "\\n");
`;

describe("what the connectors send", () => {
  it("Figma: every tool calls the v1 API", () => {
    const { sent } = run(
      "figma",
      [
        ["figma.health", {}],
        ["figma.get_file", { fileKey: "KEY", ids: "1:2", depth: 2 }],
        ["figma.get_file_nodes", { fileKey: "KEY", ids: "1:2" }],
        ["figma.get_file_components", { fileKey: "KEY" }],
        ["figma.get_file_styles", { fileKey: "KEY" }],
      ],
      { env: { FIGMA_ACCESS_TOKEN: "synthetic" } },
    );
    expect(sent.map(({ url }) => url)).toEqual([
      "https://api.figma.com/v1/files/KEY/components",
      "https://api.figma.com/v1/files/KEY/styles",
      "https://api.figma.com/v1/files/KEY?ids=1%3A2",
      "https://api.figma.com/v1/files/KEY?ids=1%3A2&depth=2",
      "https://api.figma.com/v1/me",
    ]);
  });

  it("Zendesk: creating a ticket sends it and returns it", () => {
    const ticket = { subject: "Printer", comment: { body: "It is on fire" } };
    const { sent, answers } = run("zendesk", [["zendesk.create_ticket", { ticket }]], {
      env: { ZENDESK_BASE_URL: "https://qa.zendesk.com", ZENDESK_ACCESS_TOKEN: "synthetic" },
      reply: { ticket: { id: 42 } },
    });
    expect(sent).toEqual([
      { method: "POST", url: "https://qa.zendesk.com/api/v2/tickets.json", body: { ticket } },
    ]);
    expect(JSON.parse(answers[0].content[0].text).data).toEqual({ ticket: { id: 42 } });
  });

  it("ServiceNow: creating a record sends it and returns it", () => {
    const fields = { short_description: "Printer" };
    const { sent, answers } = run(
      "servicenow",
      [["servicenow.create_record", { table: "incident", fields }]],
      {
        env: {
          SERVICENOW_INSTANCE_URL: "https://qa.service-now.com",
          SERVICENOW_ACCESS_TOKEN: "synthetic",
        },
        reply: { result: { sys_id: "42" } },
      },
    );
    expect(sent).toEqual([
      {
        method: "POST",
        url: "https://qa.service-now.com/api/now/table/incident",
        body: fields,
      },
    ]);
    expect(JSON.parse(answers[0].content[0].text).data).toEqual({ result: { sys_id: "42" } });
  });

  it("Asana: a task search is a GET with its filters in the address", () => {
    const { sent } = run(
      "asana",
      [
        [
          "asana.search_tasks",
          {
            workspaceGid: "1",
            text: "launch plan",
            assigneeGid: "2",
            projectGid: "3",
            completed: false,
            limit: 5,
            fields: ["name", "due_on"],
          },
        ],
      ],
      { env: { ASANA_ACCESS_TOKEN: "synthetic" } },
    );
    expect(sent).toHaveLength(1);
    const url = new URL(sent[0].url);
    expect([sent[0].method, sent[0].body, url.pathname]).toEqual([
      "GET",
      undefined,
      "/api/1.0/workspaces/1/tasks/search",
    ]);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      opt_fields: "name,due_on",
      text: "launch plan",
      "assignee.any": "2",
      "projects.any": "3",
      completed: "false",
      limit: "5",
    });
  });

  it("finance data: a path in the base address is kept", () => {
    const { sent } = run("finance-data", [["factset.search", { query: "ACME" }]], {
      env: {
        FACTSET_BASE_URL: "https://gateway.example/finance/v1/",
        FACTSET_API_KEY: "synthetic",
      },
      args: ["--provider", "factset"],
    });
    expect(sent.map(({ url }) => url)).toEqual([
      "https://gateway.example/finance/v1/cowork/search?query=ACME",
    ]);
  });

  describe("Jira issue search", () => {
    const search = (env: Record<string, string>, args: Record<string, unknown>, reply: unknown) => {
      const { sent, answers } = run("jira", [["jira.search_issues", { jql: "x = 1", ...args }]], {
        env: { JIRA_ACCESS_TOKEN: "synthetic", ...env },
        reply,
      });
      return { sent, next: JSON.parse(answers[0].content[0].text).nextCursor };
    };
    const cloud = { JIRA_BASE_URL: "https://qa.atlassian.net" };

    it("uses the current address on Jira Cloud and keeps the usual fields", () => {
      const { sent, next } = search(cloud, { limit: 5 }, { issues: [], nextPageToken: "TOKEN" });
      expect(sent).toEqual([
        {
          method: "POST",
          url: "https://qa.atlassian.net/rest/api/3/search/jql",
          body: { jql: "x = 1", maxResults: 5, fields: ["*navigable"] },
        },
      ]);
      expect(next).toBe("TOKEN");
    });

    it("asks for the next page with the cursor, and stops at the last one", () => {
      const { sent, next } = search(
        { ...cloud, JIRA_API_VERSION: "2" },
        { cursor: "TOKEN", fields: ["summary"] },
        { issues: [], isLast: true },
      );
      expect(sent[0]).toMatchObject({
        url: "https://qa.atlassian.net/rest/api/2/search/jql",
        body: { jql: "x = 1", fields: ["summary"], nextPageToken: "TOKEN" },
      });
      expect(next).toBeUndefined();
    });

    it("keeps the old address and page numbers on self-hosted Jira", () => {
      const { sent, next } = search(
        { JIRA_BASE_URL: "https://jira.example", JIRA_API_VERSION: "2" },
        { cursor: "50" },
        { issues: [], startAt: 50, maxResults: 50, total: 120 },
      );
      expect(sent).toEqual([
        {
          method: "POST",
          url: "https://jira.example/rest/api/2/search",
          body: { jql: "x = 1", startAt: 50 },
        },
      ]);
      expect(next).toBe("100");
    });
  });
});
