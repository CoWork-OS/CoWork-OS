import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import type { ApplicationOperation } from "../../../shared/application-execution";
import type {
  OrchestrationGraphRun,
  OrchestrationGraphNode,
  Task,
  TaskEvent,
} from "../../../shared/types";
import { hasProjectEvidence } from "../../../shared/project-delivery";
import {
  applicationReceipt,
  assertProjectFileContents,
  checkProjectDelivery,
  connectorReceipt,
} from "../project-delivery";

const run = {
  id: "run",
  workspaceId: "workspace",
  metadata: { projectId: "project" },
} as OrchestrationGraphRun;
const task = {
  id: "child",
  workspaceId: "workspace",
  createdAt: 100,
  completedAt: 200,
  status: "completed",
  terminalStatus: "ok",
  agentConfig: { workspaceProjectTask: { projectId: "project", runId: run.id, key: "brief" } },
} as Task;
const node = (source: string) =>
  ({
    key: "brief",
    taskId: task.id,
    status: "completed",
    metadata: { delivery: { kind: "external_receipt", version: 1, source } },
  }) as OrchestrationGraphNode;
const source = "mcp:Linear:create_issue";
const receipt = {
  id: "event",
  taskId: task.id,
  type: "tool_receipt_recorded",
  timestamp: 160,
  payload: { taskRunId: task.id, source, status: "verified", observed: true, checkedAt: 155 },
} as TaskEvent;
const check = (events: TaskEvent[], owner: Task = task) =>
  checkProjectDelivery(run, node(source), owner, {
    getProjectReceipt: async (owner, source) => connectorReceipt(owner, source, events),
  });
const altered = (fields: Record<string, unknown>) => ({
  ...receipt,
  payload: { ...receipt.payload, ...fields },
});

describe("project receipt evidence", () => {
  it("binds a confirmed tool receipt to the exact task execution, run and source", async () => {
    const result = await check([receipt]);
    expect(result).toEqual({
      version: 1,
      kind: "external_receipt",
      runId: run.id,
      taskId: task.id,
      taskRunId: task.id,
      taskKey: "brief",
      source,
      receiptId: "event",
      checkedAt: 155,
    });
    const step = node(source);
    step.metadata!.projectEvidence = result;
    expect(hasProjectEvidence(step, run.id, task)).toBe(true);
    expect(hasProjectEvidence(step, "other", task)).toBe(false);
    expect(hasProjectEvidence(step, run.id, { ...task, runId: "follow-up" })).toBe(false);
    const later = { ...task, runId: "follow-up" };
    const newerReceipt = altered({ taskRunId: later.runId });
    await expect(check([newerReceipt], later)).rejects.toThrow("different project task");
    step.metadata!.projectEvidence = { ...result, taskRunId: later.runId };
    expect(hasProjectEvidence(step, run.id, later)).toBe(false);
    step.metadata!.projectEvidence = result;
    expect(
      hasProjectEvidence(step, run.id, task, {
        version: 1,
        kind: "external_receipt",
        source: "application:other",
      }),
    ).toBe(false);
  });

  it.each(
    [
      [],
      [{ ...receipt, taskId: "unrelated" }],
      [altered({ taskRunId: "previous" })],
      [altered({ source: "mcp:Other:create_issue" })],
      [altered({ observed: false })],
      [altered({ observed: "yes" })],
      [altered({ checkedAt: 99 })],
      [altered({ checkedAt: 201 })],
      [altered({ checkedAt: NaN })],
      [altered({ expiresAt: 170 })],
      [receipt, altered({ status: "contradicted" })],
      [receipt, altered({ status: "unavailable" })],
      [{ ...receipt, timestamp: 201 }],
      [{ ...receipt, type: "tool_result" as const }],
    ].map((events) => ({ events })),
  )("rejects missing, stale or contradicted receipts %#", async ({ events }) => {
    await expect(check(events as TaskEvent[])).rejects.toThrow("No current verified receipt");
  });

  it("does not accept an unrelated child, parent project or workspace", async () => {
    for (const patch of [{ id: "other" }, { workspaceId: "other" }, { agentConfig: undefined }]) {
      await expect(check([receipt], { ...task, ...patch })).rejects.toThrow(
        "different project task",
      );
    }
  });

  it("requires a complete application operation and a current observed verification", async () => {
    const source = "application:calendar.create";
    const op = {
      id: "operation",
      createdAt: 150,
      request: { workspaceId: task.workspaceId, taskId: task.id, capability: "calendar.create" },
      execution: "completed",
      verification: "verified",
      route: { id: "calendar" },
      result: {
        kind: "record",
        summary: "Created the calendar event.",
        resources: [{ kind: "remote_entity", system: "calendar", identity: "event" }],
        unmetCriteria: [],
      },
      verificationResult: {
        status: "verified",
        summary: "Read back the saved event.",
        checkedAt: 151,
        evidence: [{ source: "calendar", claim: "Saved event" }],
      },
    } as ApplicationOperation;
    expect(applicationReceipt(task, source, [op])).toEqual({
      source,
      receiptId: op.id,
      checkedAt: 151,
    });
    const proof = op.verificationResult!;
    for (const operation of [
      { ...op, execution: "failed" },
      { ...op, taskRunId: "unrelated" },
      { ...op, verification: "pending" },
      { ...op, supersededBy: "new-operation" },
      { ...op, createdAt: 99 },
      { ...op, createdAt: 170 },
      { ...op, verificationResult: undefined },
      { ...op, verificationResult: { ...proof, expiresAt: 154 } },
      { ...op, verificationResult: { ...proof, evidence: [] } },
      { ...op, result: { ...op.result, unmetCriteria: ["Pending"] } },
      { ...op, result: { unmetCriteria: [] } },
      { ...op, request: { ...op.request, workspaceId: "other" } },
      { ...op, request: { ...op.request, taskId: "other" } },
    ])
      expect(applicationReceipt(task, source, [operation as ApplicationOperation])).toBeUndefined();
    expect(applicationReceipt({ ...task, runId: "new-run" }, source, [op])).toBeUndefined();
    const followUp = { ...task, runId: "new-run" };
    const matching = { ...op, taskRunId: followUp.runId };
    expect(applicationReceipt(followUp, source, [matching])?.receiptId).toBe(op.id);
    await expect(
      checkProjectDelivery(run, node(source), followUp, {
        getProjectReceipt: async () => applicationReceipt(followUp, source, [matching]),
      }),
    ).rejects.toThrow("different project task");
    expect(
      applicationReceipt(task, source, [op, { ...op, id: "another", execution: "failed" }]),
    ).toBeUndefined();
    expect(applicationReceipt(task, "application:other", [op])).toBeUndefined();
  });
});

describe("file format checks", () => {
  it.each([
    ["docx", "word/document.xml"],
    ["xlsx", "xl/workbook.xml"],
    ["pptx", "ppt/presentation.xml"],
  ])("checks the saved %s package rather than accepting a renamed ZIP", async (extension, part) => {
    const archive = new JSZip();
    const spec = { kind: "file", version: 1, path: "out." + extension } as const;
    archive.file("[Content_Types].xml", "<Types/>");
    archive.file("other.txt", "Unrelated file");
    const wrong = await archive.generateAsync({ type: "nodebuffer" });
    expect(() => assertProjectFileContents(wrong, spec)).toThrow("format");
    archive.file(part, "<content/>");
    const good = await archive.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    expect(() => assertProjectFileContents(good, spec)).not.toThrow();
    good.writeUInt16LE(0, good.length - 12);
    expect(() => assertProjectFileContents(good, spec)).toThrow("format");
  });
  it.each(["docx", "xlsx", "zip", "pptx", "pdf", "png", "jpg", "json", "md"])(
    "rejects a malformed %s file",
    (extension) => {
      const bytes = Buffer.from(extension === "md" ? "\x00" : "This is a placeholder");
      expect(() =>
        assertProjectFileContents(bytes, { kind: "file", version: 1, path: "out." + extension }),
      ).toThrow();
    },
  );
  it("checks required text literally and allows Unicode", () => {
    const spec = {
      kind: "file" as const,
      version: 1 as const,
      path: "dados.json",
      contains: "Lisboa",
    };
    const content = Buffer.from(JSON.stringify({ cidade: "Lisboa" }));
    expect(() => assertProjectFileContents(content, spec)).not.toThrow();
    expect(() => assertProjectFileContents(content, { ...spec, contains: "Şehir" })).toThrow(
      "required text",
    );
  });
});
