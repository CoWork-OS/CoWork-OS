import { checkedUpdate, incidentTrigger, updateTarget } from "../incident-trigger";
import { mkdtempSync, rmSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeMcpWriteOutcome } from "../../agent/runtime/mcp-tool-outcome";
import { parseWritePreview, parseWriteReceipt, renderWritePreview } from "../write-preview";
import { validateObjectManifest } from "../object-manifest";
import type { MCPTool } from "../types";

type Fields = Record<string, unknown>;
type Scenario = {
  tool: string;
  service: string;
  target: Fields;
  id: string;
  idArg: string;
  fieldArg: string;
  fields: Fields;
  path: string;
  method: string;
  query?: string;
  body: (fields: Fields) => Fields;
  read: (id: string, fields: Fields) => Fields;
};

const cases: Scenario[] = [
  {
    tool: "jira.update_issue",
    service: "Jira",
    target: {},
    id: "OPS-42",
    idArg: "id",
    fieldArg: "fields",
    fields: { summary: "Review complete", labels: ["internal"] },
    method: "PUT",
    path: "/issue/OPS-42",
    query: "fields=summary,labels",
    body: (fields) => ({ fields }),
    read: (key, fields) => ({ id: "9001", key, fields }),
  },
  {
    tool: "hubspot.update_object",
    service: "HubSpot",
    target: { objectType: "contacts" },
    id: "42",
    idArg: "id",
    fieldArg: "properties",
    fields: { firstname: "Synthetic", lastname: "Example" },
    method: "PATCH",
    path: "/crm/v3/objects/contacts/42",
    query: "properties=firstname,lastname",
    body: (properties) => ({ properties }),
    read: (id, properties) => ({ id, properties }),
  },
  {
    tool: "servicenow.update_record",
    service: "ServiceNow",
    target: { table: "incident" },
    id: "ab42",
    idArg: "sysId",
    fieldArg: "fields",
    fields: { short_description: "Synthetic resolution", state: "3" },
    method: "PATCH",
    path: "/table/incident/ab42",
    query: "sysparm_fields=sys_id,short_description,state",
    body: (fields) => fields,
    read: (sys_id, fields) => ({ result: { sys_id, ...fields } }),
  },
  {
    tool: "zendesk.update_ticket",
    service: "Zendesk",
    target: {},
    id: "42",
    idArg: "id",
    fieldArg: "ticket",
    fields: { status: "pending", priority: "low" },
    method: "PUT",
    path: "/tickets/42.json",
    body: (ticket) => ({ ticket }),
    read: (id, fields) => ({ ticket: { id: Number(id), ...fields } }),
  },
  {
    tool: "salesforce.update_record",
    service: "Salesforce",
    target: { object: "Case" },
    id: "500000000000042",
    idArg: "id",
    fieldArg: "fields",
    fields: { Status: "Escalated", Priority: "Low" },
    method: "PATCH",
    path: "/sobjects/Case/500000000000042",
    query: "fields=Id,Status,Priority",
    body: (fields) => fields,
    read: (Id, fields) => ({ Id, ...fields }),
  },
];

const key = { "cowork.idempotencyKey": "update-test-42" };
async function fixture(c: Scenario) {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", fetchMock);
  const vendor = c.tool.split(".")[0];
  const path = `../../../../connectors/${vendor}-mcp/src/index`;
  const mod = await import(path);
  const tools: MCPTool[] = mod[`list${c.service}ToolsForTest`]();
  const invoke = mod[`call${c.service}ToolForTest`];
  const args = { ...c.target, [c.idArg]: c.id, [c.fieldArg]: c.fields };
  const call = (overrides: Fields = {}, _meta: Fields = key) =>
    invoke({ name: c.tool, arguments: { ...args, ...overrides }, _meta });
  return { fetchMock, call, tools, manifest: () => invoke({ name: vendor + ".describe_objects" }) };
}

let ledgerDir: string;
beforeEach(() => {
  ledgerDir = mkdtempSync(join(tmpdir(), "cowork-update-"));
  vi.stubEnv("COWORK_UPDATE_LEDGER_DIR", ledgerDir);
  vi.resetModules();
  for (const prefix of ["JIRA", "HUBSPOT", "SERVICENOW", "ZENDESK", "SALESFORCE"]) {
    vi.stubEnv(prefix + "_ACCESS_TOKEN", "test-token");
    vi.stubEnv(prefix + "_BASE_URL", "https://example.invalid");
    vi.stubEnv(prefix + "_INSTANCE_URL", "https://example.invalid");
  }
});
afterEach(() => {
  rmSync(ledgerDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe.each(cases)("$tool", (c) => {
  const [first, second] = Object.keys(c.fields);
  const ack = () =>
    c.service === "Jira" || c.service === "Salesforce"
      ? new Response(null, { status: 204 })
      : Response.json(c.read(c.id, c.fields));

  it("advertises preview and receipt support in the tool list and validated manifest", async () => {
    const { tools, manifest, fetchMock } = await fixture(c);
    expect(tools.find((t) => t.name === c.tool)?._meta).toMatchObject({
      "cowork.preview": true,
      "cowork.requireWriteReceipt": true,
    });
    fetchMock.mockImplementation(async () => Response.json({}));
    const checked = validateObjectManifest((await manifest()).structuredContent, tools);
    if (!checked.ok) throw new Error(checked.error);
    expect(checked.warnings).toEqual([]);
    expect(checked.manifest.tools.find((t) => t.name === c.tool)).toMatchObject({
      effect: "update",
      risk: "external_write",
      preview: true,
      receipt: true,
    });
  });

  it("previews without IO or consuming the key, then writes once and verifies the exact target", async () => {
    const { call, fetchMock } = await fixture(c);
    const prepared = parseWritePreview(await call({}, { ...key, "cowork.preview": true }));
    const preview = renderWritePreview(prepared!);
    expect(preview).toContain(c.id);
    for (const k of [first, second])
      expect(preview).toContain(k + ": " + JSON.stringify(c.fields[k]));
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock
      .mockResolvedValueOnce(ack())
      .mockResolvedValueOnce(Response.json(c.read(c.id, c.fields)));
    const sentAt = Date.now();
    const result = await call();
    const receipt = parseWriteReceipt(result);
    const target = updateTarget(c.tool, { ...c.target, [c.idArg]: c.id });
    expect(checkedUpdate(target, result, receipt, sentAt)).toEqual({
      checkedAt: receipt?.checkedAt,
    });
    expect(receipt?.status).toBe("verified");
    expect(receipt?.evidence[0].source).toContain(c.id);
    expect(JSON.stringify(receipt)).not.toContain(c.fields[first]);
    expect(normalizeMcpWriteOutcome(result).success).toBe(true);
    expect(fetchMock.mock.calls).toHaveLength(2);
    const [[url, write], [readUrl, read]] = fetchMock.mock.calls;
    expect(new URL(url).pathname.endsWith(c.path)).toBe(true);
    expect(write.method).toBe(c.method);
    expect(JSON.parse(String(write.body))).toEqual(c.body(c.fields));
    expect(decodeURIComponent(readUrl)).toBe(url + (c.query ? "?" + c.query : ""));
    expect(read.method).toBe("GET");
    expect(read.signal).toBeInstanceOf(AbortSignal);
  });

  it.each(["mismatch", "missing", "wrong target", "read failure", "no identity"])(
    "keeps %s unconfirmed even with a successful write response",
    async (reason) => {
      const { call, fetchMock } = await fixture(c);
      const fields = { ...c.fields };
      if (reason === "missing") delete fields[second];
      if (reason === "mismatch") fields[second] = "unexpected";
      const data = c.read(reason === "wrong target" ? "999" : c.id, fields);
      fetchMock
        .mockResolvedValueOnce(ack())
        .mockResolvedValueOnce(
          reason === "read failure"
            ? Response.json({}, { status: 403 })
            : Response.json(reason === "no identity" ? {} : data),
        );
      const sentAt = Date.now();
      const result = await call();
      const target = updateTarget(c.tool, { ...c.target, [c.idArg]: c.id });
      expect(incidentTrigger(target, result, parseWriteReceipt(result), sentAt)?.kind).toBe(
        ["mismatch", "wrong target"].includes(reason) ? "record_mismatch" : undefined,
      );
      expect(parseWriteReceipt(result)?.status).toBe(
        ["mismatch", "wrong target"].includes(reason) ? "contradicted" : "unavailable",
      );
      expect(normalizeMcpWriteOutcome(result)).toMatchObject({
        success: false,
        status: "unknown",
        retryable: false,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("rechecks a duplicate after drift and refuses to reuse its key for another operation", async () => {
    const { call, fetchMock } = await fixture(c);
    fetchMock
      .mockResolvedValueOnce(ack())
      .mockResolvedValueOnce(Response.json(c.read(c.id, c.fields)))
      .mockResolvedValueOnce(Response.json(c.read(c.id, { ...c.fields, [second]: "changed" })));
    expect(parseWriteReceipt(await call())?.status).toBe("verified");
    const retry = await call({
      [c.fieldArg]: { [second]: c.fields[second], [first]: c.fields[first] },
    });
    expect(retry.structuredContent.status).toBe("already_exists");
    expect(parseWriteReceipt(retry)?.status).toBe("contradicted");
    expect(normalizeMcpWriteOutcome(retry).success).toBe(false);
    expect((await call({ [c.idArg]: "999" })).isError).toBe(true);
    expect((await call({ [c.fieldArg]: { [first]: "different" } })).isError).toBe(true);
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual([c.method, "GET", "GET"]);
  });

  it("can confirm a previously unreadable record with a GET alone", async () => {
    const { call, fetchMock } = await fixture(c);
    fetchMock
      .mockResolvedValueOnce(ack())
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockResolvedValueOnce(Response.json(c.read(c.id, c.fields)));
    expect(parseWriteReceipt(await call())?.status).toBe("unavailable");
    const recheck = await call();
    expect(recheck.structuredContent.status).toBe("already_exists");
    expect(parseWriteReceipt(recheck)?.status).toBe("verified");
    expect(normalizeMcpWriteOutcome(recheck).success).toBe(true);
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual([c.method, "GET", "GET"]);
  });

  it.each(["lost", "timeout", "408", "gateway", "unreadable", "queued"])(
    "does not repeat an ambiguous update after %s",
    async (kind) => {
      const { call, fetchMock } = await fixture(c);
      if (kind === "lost") fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"));
      else if (kind === "timeout")
        fetchMock.mockRejectedValueOnce(new DOMException("Deadline reached", "TimeoutError"));
      else if (kind === "408") fetchMock.mockResolvedValueOnce(new Response(null, { status: 408 }));
      else
        fetchMock.mockResolvedValueOnce(
          new Response(kind === "queued" ? "{}" : "unreadable", {
            status: kind === "gateway" ? 504 : kind === "queued" ? 202 : 200,
          }),
        );
      for (const result of [await call(), await call()]) {
        expect(result).toMatchObject({ isError: true, structuredContent: { status: "unknown" } });
      }
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it("prevents concurrent duplicates while the write is pending", async () => {
    const { call, fetchMock } = await fixture(c);
    let release!: (response: Response) => void;
    fetchMock
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
      )
      .mockResolvedValueOnce(Response.json(c.read(c.id, c.fields)));
    const pending = call();
    const duplicate = await call();
    release(ack());
    expect(parseWriteReceipt(await pending)?.status).toBe("verified");
    expect(duplicate.structuredContent?.status).toBe("unknown");
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual([c.method, "GET"]);
  });

  it("rejects empty updates and malformed field selections before network access", async () => {
    const { call, fetchMock } = await fixture(c);
    for (const value of [{}, [], { "x,y": "a" }])
      expect((await call({ [c.fieldArg]: value })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps explicit clears visible and identifies truncated previews", async () => {
    const { call, fetchMock } = await fixture(c);
    const result = await call(
      { [c.fieldArg]: { a: "", b: null, c: "a".repeat(1200) } },
      { "cowork.preview": true },
    );
    const text = renderWritePreview(parseWritePreview(result)!);
    expect(text).toContain('a: ""');
    expect(text).toContain("b: null");
    expect(text).toContain("partial preview");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("connector-specific update shapes", () => {
  it("accepts Jira numeric IDs and expanded references only for the requested ID", async () => {
    const { call, fetchMock } = await fixture(cases[0]);
    const input = { id: "9001", fields: { priority: { id: "3" } } };
    const issue = (id: string) =>
      Response.json({ id: "9001", key: "OPS-42", fields: { priority: { id, name: "Normal" } } });
    fetchMock
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(issue("3"))
      .mockResolvedValueOnce(issue("4"));
    expect(parseWriteReceipt(await call(input))?.status).toBe("verified");
    expect(parseWriteReceipt(await call(input))?.status).toBe("contradicted");
  });

  it.each([cases[1], cases[2]])(
    "compares serialized numbers and booleans for $service",
    async (c) => {
      const { call, fetchMock } = await fixture(c);
      fetchMock
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(Response.json(c.read(c.id, { count: "0", active: "false" })));
      expect(
        parseWriteReceipt(await call({ [c.fieldArg]: { count: 0, active: false } }))?.status,
      ).toBe("verified");
    },
  );

  it("checks the stored ID of a ServiceNow reference", async () => {
    const c = cases[2];
    const { call, fetchMock } = await fixture(c);
    fetchMock
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(
        Response.json(
          c.read(c.id, { assigned_to: { value: "abc", link: "https://example.invalid/ref" } }),
        ),
      );
    expect(parseWriteReceipt(await call({ fields: { assigned_to: "abc" } }))?.status).toBe(
      "verified",
    );
  });

  it.each([
    [cases[2], "work_notes"],
    [cases[2], "comments"],
    [cases[3], "comment"],
  ] as const)(
    "never treats a record snapshot as proof of a journal append %#",
    async (c, field) => {
      const { call, fetchMock } = await fixture(c);
      const change = { [field]: "Example note" };
      if (c.service === "ServiceNow") {
        fetchMock
          .mockResolvedValueOnce(Response.json({ result: [] }))
          .mockResolvedValueOnce(Response.json(c.read(c.id, change)))
          .mockResolvedValueOnce(Response.json({ result: [] }));
      } else fetchMock.mockResolvedValueOnce(Response.json({}));
      fetchMock.mockResolvedValueOnce(Response.json(c.read(c.id, change)));
      expect(parseWriteReceipt(await call({ [c.fieldArg]: change }))?.status).toBe("unavailable");
    },
  );
});

describe.each(cases)("$tool persistent reservations", (c) => {
  it("fails closed without a key or when the ledger cannot be opened", async () => {
    const { call, fetchMock } = await fixture(c);
    expect((await call({}, {})).isError).toBe(true);
    const file = join(ledgerDir, "not-a-directory");
    writeFileSync(file, "no");
    vi.stubEnv("COWORK_UPDATE_LEDGER_DIR", file);
    expect((await call()).structuredContent.status).toBe("unknown");
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("preserves unresolved writes on reload without storing raw data or keys", async () => {
    const original = await fixture(c);
    original.fetchMock.mockRejectedValueOnce(new Error("connection interrupted"));
    expect((await original.call()).structuredContent.status).toBe("unknown");
    vi.resetModules();
    const restarted = await fixture(c);
    expect((await restarted.call()).structuredContent.status).toBe("unknown");
    expect(restarted.fetchMock).not.toHaveBeenCalled();
    const files = readdirSync(ledgerDir);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const bytes = readFileSync(join(ledgerDir, file)).toString();
      for (const token of ["test-token", "update-test-42", String(Object.values(c.fields)[0])])
        expect(bytes).not.toContain(token);
    }
  });
  it("retains a completed operation across reload, rejects changed inputs and reads fresh state", async () => {
    const { fetchMock, call } = await fixture(c);
    fetchMock
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json(c.read(c.id, c.fields)));
    expect(parseWriteReceipt(await call())?.status).toBe("verified");
    vi.resetModules();
    const restarted = await fixture(c);
    expect((await restarted.call({ [c.idArg]: "999" })).isError).toBe(true);
    restarted.fetchMock.mockResolvedValueOnce(Response.json(c.read(c.id, c.fields)));
    expect(parseWriteReceipt(await restarted.call())?.status).toBe("verified");
    expect(restarted.fetchMock.mock.calls.map(([, init]) => init.method)).toEqual(["GET"]);
  });
});

describe("independent append evidence", () => {
  const z = cases[3];
  const comment = { body: "Synthetic private body", public: false };
  const ticket = { status: "pending", comment };
  const audit = { id: 71, ticket_id: 42, events: [{ type: "Comment", id: 12, ...comment }] };
  it.each([
    "valid",
    "missing audit",
    "wrong ticket",
    "wrong audit",
    "body",
    "privacy",
    "denied",
    "ambiguous",
  ])("checks Zendesk update audit on %s", async (kind) => {
    const { fetchMock, call } = await fixture(z);
    const observed = structuredClone(audit);
    if (kind === "wrong ticket") observed.ticket_id++;
    if (kind === "wrong audit") observed.id++;
    if (kind === "body") observed.events[0].body = "unrelated";
    if (kind === "privacy") observed.events[0].public = true;
    if (kind === "ambiguous") observed.events.push(observed.events[0]);
    fetchMock
      .mockResolvedValueOnce(Response.json(kind === "missing audit" ? {} : { audit }))
      .mockResolvedValueOnce(Response.json(z.read(z.id, ticket)))
      .mockResolvedValueOnce(
        Response.json({ audit: observed }, { status: kind === "denied" ? 403 : 200 }),
      );
    const receipt = parseWriteReceipt(await call({ ticket }));
    expect(receipt?.status).toBe(
      kind === "valid"
        ? "verified"
        : ["missing audit", "denied", "ambiguous"].includes(kind)
          ? "unavailable"
          : "contradicted",
    );
    expect(JSON.stringify(receipt)).not.toContain(comment.body);
    if (kind === "valid") {
      vi.resetModules();
      const retry = await fixture(z);
      retry.fetchMock
        .mockResolvedValueOnce(Response.json(z.read(z.id, ticket)))
        .mockResolvedValueOnce(Response.json({ audit }));
      expect(parseWriteReceipt(await retry.call({ ticket }))?.status).toBe("verified");
      expect(
        retry.fetchMock.mock.calls.map(
          ([url, options]) => options.method + " " + new URL(url).pathname,
        ),
      ).toEqual(["GET /api/v2/tickets/42.json", "GET /api/v2/tickets/42/audits/71.json"]);
      expect(readFileSync(join(ledgerDir, "zendesk.sqlite")).toString()).not.toContain(
        comment.body,
      );
    }
  });
  const n = cases[2];
  const author = "integration";
  const timestamp = "2026-01-02 12:00:00";
  const snapshot = { sys_id: n.id, sys_updated_by: author, sys_updated_on: timestamp, state: "3" };
  const note = (element: string, hex: string) => ({
    sys_id: hex.repeat(32),
    name: "incident",
    element,
    element_id: n.id,
    sys_created_by: author,
    sys_created_on: timestamp,
    value: "Synthetic note",
  });
  const sn = (result: unknown) => Response.json({ result });
  it.each(["comments", "work_notes"])(
    "verifies the new ServiceNow %s ID and rechecks it after restart",
    async (field) => {
      const { fetchMock, call } = await fixture(n);
      const previous = note(field, "a"),
        next = note(field, "b");
      const fields = { state: "3", [field]: next.value };
      fetchMock
        .mockResolvedValueOnce(sn([previous]))
        .mockResolvedValueOnce(sn(snapshot))
        .mockResolvedValueOnce(sn([next, previous]))
        .mockResolvedValueOnce(sn(snapshot))
        .mockResolvedValueOnce(sn(next));
      const receipt = parseWriteReceipt(await call({ fields }));
      expect(receipt?.status).toBe("verified");
      expect(JSON.stringify(receipt)).not.toContain(next.value);
      expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get("sysparm_query")).toContain(
        "name=incident^element_id=ab42^element=" + field + "^",
      );
      expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual([
        "GET",
        "PATCH",
        "GET",
        "GET",
        "GET",
      ]);
      vi.resetModules();
      const retry = await fixture(n);
      retry.fetchMock
        .mockResolvedValueOnce(sn(snapshot))
        .mockResolvedValueOnce(sn({ ...next, value: "changed" }));
      expect(parseWriteReceipt(await retry.call({ fields }))?.status).toBe("contradicted");
      expect(
        retry.fetchMock.mock.calls.map(([url, init]) => init.method + " " + new URL(url).pathname),
      ).toEqual([
        "GET /api/now/table/incident/ab42",
        "GET /api/now/table/sys_journal_field/" + next.sys_id,
      ]);
      expect(readFileSync(join(ledgerDir, "servicenow.sqlite")).toString()).not.toContain(
        next.value,
      );
    },
  );
  it("checks a work note and a customer comment independently in the same update", async () => {
    const { fetchMock, call } = await fixture(n);
    const first = note("comments", "a"),
      second = note("work_notes", "b");
    const fields = { comments: first.value, work_notes: second.value, state: "3" };
    for (const data of [[], [], snapshot, [first], [second], snapshot, first, second])
      fetchMock.mockResolvedValueOnce(sn(data));
    expect(parseWriteReceipt(await call({ fields }))?.status).toBe("verified");
    expect(fetchMock.mock.calls.filter(([, init]) => init.method === "PATCH")).toHaveLength(1);
  });
  it.each([
    "stale",
    "wrong actor",
    "wrong time",
    "raced",
    "wrong field",
    "wrong ticket",
    "read denied",
  ])("rejects a ServiceNow journal entry on %s", async (kind) => {
    const { fetchMock, call } = await fixture(n);
    const old = note("work_notes", "a"),
      next = note("work_notes", "b");
    if (kind === "wrong actor") next.sys_created_by = "other";
    if (kind === "wrong time") next.sys_created_on = "earlier";
    const after =
      kind === "stale" ? [old] : kind === "raced" ? [next, note("work_notes", "d")] : [next, old];
    const record = { ...next };
    if (kind === "wrong field") record.element = "comments";
    if (kind === "wrong ticket") record.element_id = "different";
    for (const data of [[old], snapshot, after, snapshot])
      fetchMock.mockResolvedValueOnce(sn(data));
    fetchMock.mockResolvedValueOnce(
      kind === "read denied" ? Response.json({}, { status: 403 }) : sn(record),
    );
    const result = await call({ fields: { work_notes: next.value } });
    expect(parseWriteReceipt(result)?.status).toBe(
      ["wrong field", "wrong ticket"].includes(kind) ? "contradicted" : "unavailable",
    );
    expect(normalizeMcpWriteOutcome(result).success).toBe(false);
  });
  it("sends no PATCH if the journal baseline is denied", async () => {
    const { fetchMock, call } = await fixture(n);
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }));
    expect((await call({ fields: { comments: "synthetic" } })).isError).toBe(true);
    expect(fetchMock.mock.calls.map(([, init]) => init.method)).toEqual(["GET"]);
  });
});
