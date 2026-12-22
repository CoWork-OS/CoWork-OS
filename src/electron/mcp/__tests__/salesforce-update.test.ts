import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeMcpWriteOutcome } from "../../agent/runtime/mcp-tool-outcome";
import { parseWritePreview, parseWriteReceipt, renderWritePreview } from "../write-preview";

const name = "salesforce.update_record";
const id = "500000000000042";
const args = { object: "Case", id, fields: { Status: "Escalated", Priority: "High" } };
const meta = { "cowork.idempotencyKey": "attempt-42" };
const success = () => new Response(null, { status: 204 });
const matching = () => Response.json({ Id: id + "AAA", ...args.fields });

async function setup() {
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  vi.stubGlobal("fetch", fetchMock);
  const path = "../../../../connectors/salesforce-mcp/src/index";
  const { callSalesforceToolForTest, listSalesforceToolsForTest } = await import(path);
  const call = (input: Record<string, unknown> = args, _meta: Record<string, unknown> = meta) =>
    callSalesforceToolForTest({ name, arguments: input, _meta });
  return { call, fetchMock, listSalesforceToolsForTest };
}

describe("Salesforce update evidence", () => {
  let ledgerDir: string;
  beforeEach(() => {
    ledgerDir = mkdtempSync(join(tmpdir(), "cowork-update-"));
    vi.stubEnv("COWORK_UPDATE_LEDGER_DIR", ledgerDir);
    vi.resetModules();
    vi.stubEnv("SALESFORCE_INSTANCE_URL", "https://example.my.salesforce.com");
    vi.stubEnv("SALESFORCE_ACCESS_TOKEN", "test-token");
  });
  afterEach(() => {
    rmSync(ledgerDir, { recursive: true, force: true });
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("previews the target and explicit clears without making a request or using the key", async () => {
    const { call, fetchMock, listSalesforceToolsForTest } = await setup();
    expect(listSalesforceToolsForTest()).toContainEqual(
      expect.objectContaining({
        name,
        _meta: { "cowork.preview": true, "cowork.requireWriteReceipt": true },
      }),
    );
    const input = { ...args, fields: { Status: "Escalated", Reason: null, Description: "" } };
    const preview = parseWritePreview(await call(input, { ...meta, "cowork.preview": true }));
    const text = renderWritePreview(preview!);
    expect(text).toContain("Case " + id);
    expect(text).toContain('Status: "Escalated"');
    expect(text).toContain("Reason: null");
    expect(text).toContain('Description: ""');
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(Response.json({ Id: id, ...input.fields }));
    expect(parseWriteReceipt(await call(input))?.status).toBe("verified");
  });

  it("requires a matching record and every requested field, with no field values in evidence", async () => {
    const { call, fetchMock } = await setup();
    fetchMock.mockResolvedValueOnce(success()).mockResolvedValueOnce(matching());
    const result = await call();
    const receipt = parseWriteReceipt(result);
    expect(receipt).toMatchObject({
      status: "verified",
      evidence: [{ source: "salesforce:Case:" + id }],
    });
    expect(normalizeMcpWriteOutcome(result).success).toBe(true);
    expect(JSON.stringify(receipt)).not.toContain("Escalated");
    expect(fetchMock.mock.calls.map(([, request]) => request.method)).toEqual(["PATCH", "GET"]);
    const [url, patch] = fetchMock.mock.calls[0];
    expect(url).toMatch(new RegExp("/sobjects/Case/" + id + "$"));
    expect(JSON.parse(String(patch.body))).toEqual(args.fields);
    expect(decodeURIComponent(fetchMock.mock.calls[1][0])).toBe(url + "?fields=Id,Status,Priority");
  });

  it.each([
    ["different status", { Id: id, Status: "Working", Priority: "High" }, "contradicted"],
    ["different case", { Id: "500000000000043", ...args.fields }, "contradicted"],
    ["omitted field", { Id: id, Status: "Escalated" }, "unavailable"],
    ["missing identity", { ...args.fields }, "unavailable"],
    ["read denied", null, "unavailable"],
  ])("keeps a successful PATCH unconfirmed on %s, including on retry", async (_, data, status) => {
    const { call, fetchMock } = await setup();
    fetchMock.mockImplementation(async (_url, init) =>
      init.method === "PATCH" ? success() : Response.json(data, { status: data ? 200 : 403 }),
    );
    for (const result of [await call(), await call()]) {
      expect(parseWriteReceipt(result)?.status).toBe(status);
      expect(normalizeMcpWriteOutcome(result)).toMatchObject({
        status: "unknown",
        success: false,
        retryable: false,
      });
    }
    expect(fetchMock.mock.calls.filter(([, init]) => init.method === "PATCH")).toHaveLength(1);
  });

  it("rechecks a duplicate without writing, rejecting a changed target or payload for that key", async () => {
    const { call, fetchMock } = await setup();
    fetchMock
      .mockResolvedValueOnce(success())
      .mockResolvedValueOnce(Response.json({}, { status: 403 }))
      .mockResolvedValueOnce(matching());
    expect(parseWriteReceipt(await call())?.status).toBe("unavailable");
    const retry = await call({ ...args, fields: { Priority: "High", Status: "Escalated" } });
    expect(retry.structuredContent.status).toBe("already_exists");
    expect(parseWriteReceipt(retry)?.status).toBe("verified");
    expect((await call({ ...args, id: "500000000000043" })).isError).toBe(true);
    expect((await call({ ...args, fields: { Status: "Working" } })).isError).toBe(true);
    expect(fetchMock.mock.calls.map(([, request]) => request.method)).toEqual([
      "PATCH",
      "GET",
      "GET",
    ]);
  });

  it("does not submit a second update after a lost response", async () => {
    const { call, fetchMock } = await setup();
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    for (const result of [await call(), await call()]) {
      expect(result).toMatchObject({ isError: true, structuredContent: { status: "unknown" } });
    }
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([408, 500, 504, 200])(
    "keeps an ambiguous HTTP %s response unresolved",
    async (status) => {
      const { call, fetchMock } = await setup();
      fetchMock.mockResolvedValueOnce(new Response("unreadable", { status }));
      for (const result of [await call(), await call()]) {
        expect(result).toMatchObject({ isError: true, structuredContent: { status: "unknown" } });
      }
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it("preserves definite rejections and never reads a rejected write back", async () => {
    const { call, fetchMock } = await setup();
    fetchMock.mockResolvedValueOnce(Response.json([{ message: "Invalid field" }], { status: 400 }));
    const result = await call();
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    [403, "INSUFFICIENT_ACCESS_OR_READONLY"],
    [404, "NOT_FOUND"],
  ] as const)(
    "does not retry or attest a denied record update (HTTP %i)",
    async (status, errorCode) => {
      const { call, fetchMock } = await setup();
      fetchMock.mockResolvedValueOnce(
        Response.json([{ message: "Unavailable", errorCode }], { status }),
      );
      const result = await call();
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(errorCode);
      expect(normalizeMcpWriteOutcome(result).success).toBe(false);
      expect(parseWriteReceipt(result)).toBeFalsy();
      expect(fetchMock.mock.calls.map(([, request]) => request.method)).toEqual(["PATCH"]);
    },
  );

  it("warns when the approval cannot display the entire change", async () => {
    const { call, fetchMock } = await setup();
    const result = await call(
      { ...args, fields: { Description: "x".repeat(1100) } },
      { "cowork.preview": true },
    );
    expect(parseWritePreview(result)?.summary).toContain("partial preview");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns unknown for an overlapping duplicate until the first request settles", async () => {
    const { call, fetchMock } = await setup();
    let finish!: (response: Response) => void;
    fetchMock
      .mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
      )
      .mockResolvedValueOnce(matching());
    const first = call();
    expect((await call()).structuredContent.status).toBe("unknown");
    finish(success());
    expect(parseWriteReceipt(await first)?.status).toBe("verified");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects an empty change before contacting Salesforce", async () => {
    const { call, fetchMock } = await setup();
    expect((await call({ ...args, fields: {} })).isError).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
