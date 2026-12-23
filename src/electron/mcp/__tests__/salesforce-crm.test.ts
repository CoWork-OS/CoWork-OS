import { afterEach, describe, expect, it, vi } from "vitest";
import { validateObjectManifest } from "../object-manifest";
import { parseSalesforceMappings, salesforceOrigin } from "../../../shared/salesforce";

const account = "001000000000001";
const instance = "https://example.my.salesforce.com";
const record = { Id: account, Name: "Northwind", Private__c: "omitted" };

async function setup(mode = "guided", objects?: string) {
  vi.resetModules();
  vi.stubEnv("SALESFORCE_ACCESS_MODE", mode);
  vi.stubEnv("SALESFORCE_GUIDED_OBJECTS", objects);
  vi.stubEnv("SALESFORCE_INSTANCE_URL", instance);
  const accessToken = crypto.randomUUID();
  vi.stubEnv("SALESFORCE_ACCESS_TOKEN", accessToken);
  const queries: string[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    expect(init.method).toBe("GET");
    const q = new URL(url).searchParams.get("q")!;
    queries.push(q);
    if (q.includes(" FROM Case ")) return Response.json([], { status: 403 });
    return Response.json({
      records: q.includes(" FROM Account ") ? [record, record] : [],
      done: true,
    });
  });
  vi.stubGlobal("fetch", fetchMock);
  const connector = await import("../../../../connectors/salesforce-mcp/src/index");
  const call = (name: string, args = {}) =>
    connector.callSalesforceToolForTest({
      name: "salesforce." + name,
      arguments: args,
    });
  const read = async (name: string, args = {}) => {
    const result = await call(name, args);
    expect(result.isError).toBeFalsy();
    return JSON.parse(result.content[0].text).data;
  };
  const usedOwnToken = () =>
    new Headers(fetchMock.mock.calls[0][1].headers).get("Authorization") ===
    "Bearer " + accessToken;
  return {
    queries,
    fetchMock,
    call,
    read,
    usedOwnToken,
    tools: connector.listSalesforceToolsForTest(),
  };
}

describe("Salesforce CRM", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it.each([true, false])(
    "refreshes expired tokens with client secret configured = %s",
    async (confidential) => {
      const secret = confidential ? crypto.randomUUID() : undefined;
      const refresh = crypto.randomUUID();
      const updated = crypto.randomUUID();
      vi.stubEnv("SALESFORCE_LOGIN_URL", instance);
      vi.stubEnv("SALESFORCE_CLIENT_ID", "desktop");
      vi.stubEnv("SALESFORCE_CLIENT_SECRET", secret);
      vi.stubEnv("SALESFORCE_REFRESH_TOKEN", refresh);
      const { read, fetchMock } = await setup();
      fetchMock
        .mockResolvedValueOnce(new Response(null, { status: 401 }))
        .mockImplementationOnce(async (url, init) => {
          expect(url).toBe(instance + "/services/oauth2/token");
          expect(init.redirect).toBe("error");
          const form = new URLSearchParams(String(init.body));
          expect(form.get("grant_type")).toBe("refresh_token");
          expect(form.get("client_secret") === (secret ?? null)).toBe(true);
          expect(form.get("refresh_token") === refresh).toBe(true);
          expect(form.has("code_verifier")).toBe(false);
          return Response.json({ access_token: updated, instance_url: instance });
        });
      const result = await read("find_records", { object: "Account", term: "Northwind" });
      expect(result.records[0].Id).toBe(account);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(
        new Headers(fetchMock.mock.calls[2][1].headers).get("Authorization") ===
          "Bearer " + updated,
      ).toBe(true);
    },
  );

  it("searches only selected names and projects mapped fields without extra record data", async () => {
    vi.stubEnv("SALESFORCE_CUSTOM_OBJECTS", "Subscription__c: Status__c, RenewalDate__c");
    const { call, tools, fetchMock } = await setup("guided", "Account,Case");
    const manifest = (await call("describe_objects")).structuredContent;
    expect(validateObjectManifest(manifest, tools)).toMatchObject({ ok: true, warnings: [] });
    expect(manifest.objects[0].fields.at(-1)).toMatchObject({ name: "RenewalDate__c", pii: true });
    const term = "North & South";
    const wrongTool = await call("find_records", { object: "Subscription__c", term });
    expect(wrongTool.isError).toBe(true);
    expect(wrongTool.content[0].text).toContain("search_crm");
    for (const objects of [[], ["Contact"], ["Account", "Account"], ["Account&fields=Private__c"]])
      expect((await call("search_crm", { term, objects })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    const item = { ...record, attributes: { type: "Subscription__c" }, Status__c: "Trial" };
    fetchMock.mockResolvedValueOnce(
      Response.json({
        searchRecords: [item, item, { ...record, attributes: { type: "Contact" } }],
      }),
    );
    const search = await call("search_crm", {
      term,
      objects: ["Account", "Subscription__c"],
      limit: 1,
    });
    const { data: result, warnings } = JSON.parse(search.content[0].text);
    expect(warnings).toEqual(["Subscription__c has more matches than the requested limit."]);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toMatch(/parameterizedSearch\/$/);
    expect(url.searchParams.get("q")).toBe(term);
    expect(url.searchParams.getAll("sobject")).toEqual(["Account", "Subscription__c"]);
    expect(url.searchParams.get("in")).toBe("NAME");
    expect(url.searchParams.get("Subscription__c.fields")).toBe("Id,Name,Status__c,RenewalDate__c");
    expect(result.sections).toEqual([
      { object: "Account", records: [], hasMore: false },
      {
        object: "Subscription__c",
        records: [
          {
            Id: account,
            Name: "Northwind",
            Status__c: "Trial",
            url: instance + "/lightning/r/Subscription__c/" + account + "/view",
          },
        ],
        hasMore: true,
      },
    ]);
  });

  it("keeps visible matches when a mapped field becomes unreadable, then recovers", async () => {
    vi.stubEnv("SALESFORCE_CUSTOM_OBJECTS", "Subscription__c: Status__c\nOther__c: Code__c");
    const { call, fetchMock } = await setup("guided", "Account,Case");
    const args = { term: "Northwind", objects: ["Account", "Subscription__c"], limit: 2 };
    const matches = () =>
      Response.json({
        searchRecords: [
          { ...record, attributes: { type: "Account" } },
          { ...record, attributes: { type: "Subscription__c" }, Status__c: "Trial" },
        ],
      });
    fetchMock
      .mockResolvedValueOnce(Response.json([{ errorCode: "INVALID_FIELD" }], { status: 400 }))
      .mockResolvedValueOnce(matches())
      .mockResolvedValueOnce(matches());
    const first = JSON.parse((await call("search_crm", args)).content[0].text);
    expect(first.warnings).toEqual(["Subscription__c omitted fields: Status__c."]);
    const partial = first.data;
    const [original, retry] = fetchMock.mock.calls.map(([url]) => new URL(url).searchParams);
    expect(original.getAll("sobject")).toEqual(args.objects);
    expect(original.get("Subscription__c.fields")).toBe("Id,Name,Status__c");
    original.set("Subscription__c.fields", "Id,Name");
    expect(retry.toString()).toBe(original.toString());
    expect(partial.sections[0].records[0].Id).toBe(account);
    expect(partial.sections[1]).toMatchObject({
      status: "partial",
      omittedFields: ["Status__c"],
      records: [{ Name: record.Name }],
    });
    expect(JSON.stringify(partial)).not.toContain("Trial");
    const recovered = JSON.parse((await call("search_crm", args)).content[0].text);
    expect(recovered.warnings).toEqual([]);
    const restored = recovered.data;
    expect(restored.sections[1]).not.toHaveProperty("omittedFields");
    expect(restored.sections[1].records[0].Status__c).toBe("Trial");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    [403, "INVALID_FIELD", 1],
    [400, "INVALID_TYPE", 1],
    [429, "REQUEST_LIMIT_EXCEEDED", 1],
    [400, "INVALID_FIELD", 2],
  ] as const)("bounds field retries on HTTP %i with %s", async (status, errorCode, requests) => {
    vi.stubEnv("SALESFORCE_CUSTOM_OBJECTS", "Subscription__c: Status__c");
    const { call, fetchMock } = await setup();
    fetchMock.mockImplementation(async () => Response.json([{ errorCode }], { status }));
    expect((await call("search_crm", { term: "Northwind" })).isError).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(requests);
  });

  it("never retries a search with no optional custom fields in scope", async () => {
    vi.stubEnv("SALESFORCE_CUSTOM_OBJECTS", "Subscription__c: Status__c");
    const { call, fetchMock } = await setup();
    fetchMock.mockResolvedValueOnce(
      Response.json([{ errorCode: "INVALID_FIELD" }], { status: 400 }),
    );
    expect((await call("search_crm", { term: "Northwind", objects: ["Account"] })).isError).toBe(
      true,
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed or duplicate custom mappings in setup and in the server", async () => {
    for (const input of [
      "Case: Status__c",
      "Thing__c: Owner.Email",
      "Thing__c: A__c,A__c",
      "A__c\na__c",
      "Thing__c: Id FROM Contact",
      "One__c\nTwo__c\nThree__c\nFour__c\nFive__c",
    ]) {
      expect(() => parseSalesforceMappings(input)).toThrow();
      vi.stubEnv("SALESFORCE_CUSTOM_OBJECTS", input);
      await expect(setup()).rejects.toThrow("unique");
    }
  });

  it("keeps excluded, unavailable and empty sections distinct during a morning review", async () => {
    const { read, queries, call, fetchMock } = await setup("guided", "Case,Opportunity");
    expect((await call("attention", { ownerId: "bad" })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    const result = await read("attention", { ownerId: "005000000000001" });
    expect(queries).toHaveLength(2);
    expect(queries.every((q) => q.includes("OwnerId = '005000000000001'"))).toBe(true);
    expect(queries[1]).toContain(
      "NextStep = null AND (CloseDate <= TODAY OR CloseDate = NEXT_N_DAYS:14)",
    );
    expect(result.sections).toMatchObject([
      { reason: "escalations", status: "unavailable" },
      { reason: "overdue", status: "excluded" },
      { reason: "missing_next_step", status: "ok", records: [] },
    ]);
  });

  it("identifies a named org before a write without sending any data", async () => {
    vi.stubEnv("SALESFORCE_ORG_LABEL", "Sandbox");
    const { tools, fetchMock } = await setup("write");
    expect(tools.find((tool) => tool.name === "salesforce.attention")?.description).toContain(
      "Sandbox",
    );
    const connector = await import("../../../../connectors/salesforce-mcp/src/index");
    for (const action of ["create_record", "update_record"]) {
      const result = await connector.callSalesforceToolForTest({
        name: "salesforce." + action,
        arguments: { object: "Account", id: account, fields: { Name: "Example" } },
        _meta: { "cowork.preview": true },
      });
      expect(JSON.stringify(result.structuredContent)).toContain("Sandbox");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("limits results, escapes literal names and projects only linked CRM fields", async () => {
    const { read, queries } = await setup();
    const result = await read("find_records", {
      object: "Account",
      term: "O'Brien_100%\\",
      limit: 1,
    });
    expect(queries[0]).toContain("Name LIKE 'O\\'Brien\\_100\\%\\\\%'");
    expect(queries[0]).toMatch(/LIMIT 2$/);
    expect(result.hasMore).toBe(true);
    expect(result.records).toEqual([
      {
        Id: account,
        Name: "Northwind",
        url: instance + "/lightning/r/Account/" + account + "/view",
      },
    ]);
  });

  it("preserves exact case numbers and bounds owner-filtered queues", async () => {
    const { call, read, queries } = await setup();
    await call("find_records", { object: "Case", term: "00001234" });
    expect(queries[0]).toContain("CaseNumber = '00001234'");
    for (const queue of ["pipeline", "escalations", "overdue", "leads"])
      await call("work_queue", { queue, ownerId: "005000000000001" });
    expect(queries.slice(1).every((q) => q.includes("OwnerId = '005000000000001'"))).toBe(true);
    expect(queries[1]).toContain("IsClosed = false AND CloseDate = THIS_QUARTER");
    expect(queries[2]).toContain("IsEscalated = true");
    expect(queries[3]).toContain("ActivityDate < TODAY");
    expect(queries[4]).toContain("IsConverted = false");
    expect((await read("work_queue", { queue: "pipeline" })).scope).toBe("all visible records");
  });

  it("distinguishes empty, excluded and unavailable related records", async () => {
    const { read, queries } = await setup("guided", "Account,Case,Task");
    const result = await read("account_brief", { accountId: account });
    expect(queries).toHaveLength(3);
    expect(
      queries
        .slice(1)
        .every((q) => q.includes("AccountId = '" + account + "' AND IsClosed = false")),
    ).toBe(true);
    expect(result.sections).toMatchObject([
      { object: "Contact", status: "excluded" },
      { object: "Opportunity", status: "excluded" },
      { object: "Case", status: "unavailable" },
      { object: "Task", status: "ok", records: [] },
    ]);
  });

  it("enforces object and tool scope even for direct calls and metadata", async () => {
    const { call, tools, fetchMock } = await setup("guided", "Case");
    const manifest = (await call("describe_objects")).structuredContent;
    expect(validateObjectManifest(manifest, tools)).toMatchObject({ ok: true, warnings: [] });
    expect(manifest.objects.map((item: { type: string }) => item.type)).toEqual(["Case"]);
    expect(tools.every((tool) => tool.annotations?.readOnlyHint)).toBe(true);
    for (const name of [
      "account_brief",
      "get_record",
      "search_records",
      "create_record",
      "update_record",
      "list_objects",
      "describe_object",
    ]) {
      expect(tools.some((tool) => tool.name === "salesforce." + name)).toBe(false);
      expect((await call(name, { accountId: account })).isError).toBe(true);
    }
    expect((await call("find_records", { object: "Account", term: "N" })).isError).toBe(true);
    expect((await call("work_queue", { queue: "pipeline" })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("filters metadata locally and reports unavailable requested fields", async () => {
    const { call, fetchMock, read } = await setup("read");
    const object = "Company_Plan__c";
    const entry = { name: object, label: "Plan" };
    const catalog = { sobjects: [entry, { name: "Account" }] };
    const field = { name: "Status__c", type: "string" };
    const schema = { ...entry, fields: [field, { name: "Id" }], childRelationships: [] };
    expect((await call("list_objects", { namePrefix: "" })).isError).toBe(true);
    for (const fields of [[], ["*"], "Name", Array(26).fill("Name")]) {
      expect((await call("describe_object", { object, fields })).isError).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    for (const response of [catalog, catalog, schema, schema, schema]) {
      fetchMock.mockResolvedValueOnce(Response.json(response));
    }
    expect(await read("list_objects")).toEqual(catalog);
    expect(await read("list_objects", { namePrefix: "company_" })).toEqual({
      namePrefix: "company_",
      sobjects: [entry],
    });
    expect(await read("describe_object", { object })).toEqual(schema);
    expect(await read("describe_object", { object, fields: ["status__c"] })).toEqual({
      ...entry,
      fields: [field],
    });
    const missing = await call("describe_object", { object, fields: ["Hidden__c"] });
    expect(JSON.parse(missing.content[0].text).warnings).toEqual([
      "Fields not returned: Hidden__c",
    ]);
  });

  it("rejects malformed inputs before any network calls", async () => {
    const { call, fetchMock } = await setup();
    expect((await call("account_brief", { accountId: "001' OR" })).isError).toBe(true);
    for (const args of [
      { limit: 100 },
      { limit: 1.2 },
      { ownerId: "invalid" },
      { queue: "constructor" },
    ])
      expect((await call("work_queue", { queue: "pipeline", ...args })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("permits custom queries without enabling writes and fails closed on unknown modes", async () => {
    const { tools, call } = await setup("read");
    expect(tools.some((tool) => tool.name === "salesforce.search_records")).toBe(true);
    expect((await call("create_record")).isError).toBe(true);
    const invalid = await setup("unknown");
    expect((await invalid.call("search_records")).isError).toBe(true);
    const writable = await setup("write");
    expect(
      writable.tools.find((tool) => tool.name === "salesforce.update_record")?.annotations
        ?.readOnlyHint,
    ).toBe(false);
  });

  it("keeps raw reads on query locators and rejects view tracking", async () => {
    const { call, fetchMock } = await setup("read");
    for (const args of [
      { soql: "SELECT Id FROM Account FOR VIEW" },
      { soql: "SELECT Id FROM Account FOR REFERENCE" },
      { cursor: "/services/data/v60.0/sobjects/Case" },
      { cursor: "https://example.org/services/data/v60.0/query/abc-25" },
    ])
      expect((await call("search_records", args)).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
    await call("search_records", { cursor: "/services/data/v60.0/query/abc-25" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([403, 404])(
    "never reuses a previous user's successful read after HTTP %i",
    async (status) => {
      const input = { object: "Account", id: account, fields: ["Id", "Name"] };
      const owner = await setup("write");
      owner.fetchMock.mockResolvedValueOnce(Response.json(record));
      expect(await owner.read("get_record", input)).toMatchObject({ Name: record.Name });

      const restricted = await setup("write");
      restricted.fetchMock.mockResolvedValueOnce(
        Response.json(
          [
            {
              message: "Unavailable",
              errorCode: status === 404 ? "NOT_FOUND" : "INSUFFICIENT_ACCESS",
            },
          ],
          { status },
        ),
      );
      const result = await restricted.call("get_record", input);
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).not.toContain(record.Name);
      expect(restricted.fetchMock).toHaveBeenCalledOnce();
      expect(owner.usedOwnToken()).toBe(true);
      expect(restricted.usedOwnToken()).toBe(true);
    },
  );

  it("allows sandbox and production HTTPS origins only", () => {
    expect(salesforceOrigin(instance + "/")).toBe(instance);
    expect(salesforceOrigin("https://test.salesforce.com")).toBe("https://test.salesforce.com");
    for (const url of [
      "https://salesforce.com.example.org",
      "http://login.salesforce.com",
      instance + "/redirect",
      "https://user@login.salesforce.com",
    ])
      expect(() => salesforceOrigin(url)).toThrow();
  });
});
