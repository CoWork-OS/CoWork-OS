import { incidentTrigger, updateTarget } from "../incident-trigger";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import cases from "../../../../scripts/qa/case-closure-fixtures.json";
import { normalizeMcpWriteOutcome } from "../../agent/runtime/mcp-tool-outcome";
import { parseWritePreview, parseWriteReceipt } from "../write-preview";

type Fields = Record<string, unknown>;
const recordId = "500000000000042";
const providers = [
  {
    vendor: "salesforce",
    service: "Salesforce",
    name: "update_record",
    id: recordId,
    target: { object: "Case", id: recordId },
    argument: "fields",
    close: { Status: "Closed" },
    read: (fields: Fields) => ({ Id: recordId, ...fields }),
  },
  {
    vendor: "servicenow",
    service: "ServiceNow",
    name: "update_record",
    id: "ab42",
    target: { table: "incident", sysId: "ab42" },
    argument: "fields",
    close: { state: "6" },
    read: (fields: Fields) => ({ result: { sys_id: "ab42", ...fields } }),
  },
  {
    vendor: "hubspot",
    service: "HubSpot",
    name: "update_object",
    id: "42",
    target: { objectType: "tickets", id: "42" },
    argument: "properties",
    close: { hs_pipeline_stage: "4" },
    read: (fields: Fields) => ({ id: "42", properties: fields }),
  },
  {
    vendor: "zendesk",
    service: "Zendesk",
    name: "update_ticket",
    id: "42",
    target: { id: "42" },
    argument: "ticket",
    close: { status: "solved" },
    read: (fields: Fields) => ({ ticket: { id: 42, ...fields } }),
  },
  {
    vendor: "jira",
    service: "Jira",
    name: "update_issue",
    id: "OPS-42",
    target: { id: "OPS-42" },
    argument: "fields",
    close: { status: "done" },
    read: (fields: Fields) => ({ key: "OPS-42", fields }),
  },
];
let directory: string;
beforeEach(() => {
  vi.resetModules();
  directory = mkdtempSync(join(tmpdir(), "case-closure-"));
  vi.stubEnv("COWORK_UPDATE_LEDGER_DIR", directory);
  vi.stubEnv("COWORK_CASE_CLOSED_VALUES", "Archived");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  rmSync(directory, { recursive: true, force: true });
});

async function setup(p: (typeof providers)[number], configured = true) {
  const field = p.vendor === "zendesk" ? "807" : "Closure__c";
  vi.stubEnv("COWORK_CASE_CLOSURE_FIELD", configured ? field : "");
  const prefix = p.vendor.toUpperCase();
  vi.stubEnv(prefix + "_ACCESS_TOKEN", "synthetic");
  for (const key of ["_INSTANCE_URL", "_BASE_URL"])
    vi.stubEnv(prefix + key, "https://example.invalid");
  const request = vi.fn<(url: string, options: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", request);
  const path = `../../../../connectors/${p.vendor}-mcp/src/index`;
  const mod = await import(path);
  const call = (fields: Fields = p.close, preview = false, key = "intent-12345") =>
    mod["call" + p.service + "ToolForTest"]({
      name: p.vendor + "." + p.name,
      arguments: { ...p.target, [p.argument]: fields },
      _meta: { "cowork.idempotencyKey": key, "cowork.preview": preview },
    });
  const protectedFields = (value: string) =>
    p.vendor === "zendesk" ? { custom_fields: [{ id: 807, value }] } : { [field]: value };
  const proof = (facts: Fields = {}) =>
    Response.json(
      p.read(
        protectedFields(
          JSON.stringify({
            confirmed: true,
            contradicted: false,
            pending: false,
            recordId: p.id,
            reference: "private-customer-message-id",
            checkedAt: Date.now() - 100,
            ...facts,
          }),
        ),
      ),
    );
  const mutations = () => request.mock.calls.filter(([, opt]) => opt.method !== "GET");
  const approved = (after: Response = proof()) =>
    request
      .mockResolvedValueOnce(proof())
      .mockResolvedValueOnce(Response.json({}))
      .mockResolvedValueOnce(Response.json(p.read(p.close)))
      .mockResolvedValueOnce(after);
  return { call, request, protectedFields, proof, mutations, approved };
}

describe.each(providers)("$service business acceptance", (p) => {
  it("explains the rule locally and requires both record and customer evidence", async () => {
    const { call, request, approved, mutations } = await setup(p);
    expect(parseWritePreview(await call(p.close, true))?.summary).toContain(
      "customer confirmation",
    );
    expect(request).not.toHaveBeenCalled();
    approved();
    const result = await call();
    const receipt = parseWriteReceipt(result);
    expect(receipt).toMatchObject({
      status: "verified",
      result: {
        unmetCriteria: [],
        data: {
          contract: "case-closure.v1",
          technicalStatus: "verified",
          businessStatus: "verified",
        },
      },
    });
    expect(JSON.stringify(receipt)).not.toContain("private-customer-message-id");
    expect(normalizeMcpWriteOutcome(result).success).toBe(true);
    expect(request).toHaveBeenCalledTimes(4);
    expect(mutations()).toHaveLength(1);
  });

  it.each(cases.filter((c) => c.expected === "REVIEW"))(
    "blocks case $id even after approval",
    async ({ confirmed, contradicted, pending }) => {
      const { call, proof, request, mutations } = await setup(p);
      request.mockResolvedValueOnce(proof({ confirmed, contradicted, pending }));
      const result = await call();
      expect(normalizeMcpWriteOutcome(result)).toMatchObject({
        status: "blocked",
        retryable: false,
      });
      expect(parseWriteReceipt(result)?.result?.data).toMatchObject({
        technicalStatus: "not_sent",
        businessStatus: "contradicted",
      });
      expect(mutations()).toHaveLength(0);
    },
  );

  it("keeps a successful technical read distinct from a recurrence, including after reload", async () => {
    const { call, proof, approved, mutations } = await setup(p);
    const sentAt = Date.now();
    const target = updateTarget(p.vendor + "." + p.name, p.target);
    approved(proof({ contradicted: true }));
    const result = await call();
    expect(result.structuredContent.status).toBe("created");
    expect(incidentTrigger(target, result, parseWriteReceipt(result), sentAt)?.kind).toBe(
      "closure_contradiction",
    );
    expect(parseWriteReceipt(result)).toMatchObject({
      status: "contradicted",
      result: { data: { technicalStatus: "verified", businessStatus: "contradicted" } },
    });
    expect(normalizeMcpWriteOutcome(result)).toMatchObject({
      status: "unknown",
      success: false,
      retryable: false,
    });
    expect(mutations()).toHaveLength(1);
    vi.resetModules();
    const again = await setup(p);
    again.request
      .mockResolvedValueOnce(Response.json(p.read(p.close)))
      .mockResolvedValueOnce(again.proof({ pending: true }));
    const duplicate = await again.call();
    expect(duplicate.structuredContent.status).toBe("already_exists");
    expect(
      incidentTrigger(target, duplicate, parseWriteReceipt(duplicate), sentAt),
    ).toBeUndefined();
    expect(parseWriteReceipt(duplicate)?.result?.unmetCriteria).toEqual([
      "Related work remains open.",
    ]);
    expect(again.mutations()).toHaveLength(0);
  });

  it("never accepts a missing post-check or a malformed positive verdict", async () => {
    const { call, approved } = await setup(p);
    approved(Response.json({}, { status: 403 }));
    const result = await call();
    const receipt = result.structuredContent.receipt;
    expect(receipt.result.data).toMatchObject({
      technicalStatus: "verified",
      businessStatus: "unavailable",
    });
    expect(normalizeMcpWriteOutcome(result).success).toBe(false);
    receipt.status = "verified";
    receipt.result.unmetCriteria = [];
    expect(normalizeMcpWriteOutcome(result).success).toBe(false);
  });

  it("refuses direct edits to the trusted field, even separately", async () => {
    const { call, request, protectedFields } = await setup(p);
    for (const input of [protectedFields("forged"), { ...p.close, ...protectedFields("forged") }]) {
      expect((await call(input)).isError).toBe(true);
    }
    expect(request).not.toHaveBeenCalled();
  });

  it.each([
    { recordId: "other" },
    { confirmed: "true" },
    { pending: null },
    { reference: "" },
    { checkedAt: 1 },
    { checkedAt: Date.now() + 86400000 },
  ])("requires complete current evidence %#", async (facts) => {
    const { call, request, proof, mutations } = await setup(p);
    request.mockResolvedValueOnce(proof(facts));
    expect((await call()).structuredContent.status).toBe("blocked");
    expect(mutations()).toHaveLength(0);
  });
});

describe("Salesforce fieldbook and policy", () => {
  it.each(cases)(
    "scores case $id from the source facts",
    async ({ confirmed, contradicted, pending, expected }) => {
      const p = providers[0];
      const { call, proof, request, mutations } = await setup(p);
      const data = { confirmed, contradicted, pending };
      request
        .mockResolvedValueOnce(proof(data))
        .mockResolvedValueOnce(Response.json({}))
        .mockResolvedValueOnce(Response.json(p.read(p.close)))
        .mockResolvedValueOnce(proof(data));
      expect(normalizeMcpWriteOutcome(await call()).success).toBe(expected === "CLOSE");
      expect(mutations()).toHaveLength(expected === "CLOSE" ? 1 : 0);
    },
  );
  it("blocks standard and additional closure values without a configured source", async () => {
    const { call, request } = await setup(providers[0], false);
    for (const fields of [
      { Status: "Closed" },
      { status: " RESOLVED " },
      { Status: "Archived" },
      { IsClosed: true },
    ])
      expect((await call(fields)).structuredContent.status).toBe("blocked");
    expect(request).not.toHaveBeenCalled();
  });
});
